import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { createCacheInvalidationEventService } from '../cache/cache-invalidation-events.ts';
import { createCachePurgeWorker } from '../cache/cache-purge-worker.ts';
import { MemoryCacheInvalidator } from '../cache/cache-invalidator.ts';
import { createContentDatabase, migrateContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createJobQueue } from './job-queue.ts';
import { createJobWorkerRuntime } from './worker-runtime.ts';

async function createRuntimeFixture(initialNow = '2026-07-05T10:00:00.000Z') {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let currentNow = initialNow;
  let jobId = 0;
  let eventId = 0;
  const now = () => new Date(currentNow);
  const jobQueue = createJobQueue(database, {
    now,
    createId: () => {
      jobId += 1;
      return `job-${jobId}`;
    },
  });
  const events = createCacheInvalidationEventService(database, {
    now,
    createId: () => {
      eventId += 1;
      return `cache-event-${eventId}`;
    },
    jobQueue,
  });

  return {
    database,
    events,
    jobQueue,
    now,
    setNow(value: string) {
      currentNow = value;
    },
  };
}

test('job worker runtime single-run executes an eligible cache purge job', async () => {
  const { database, events, jobQueue, now } = await createRuntimeFixture();
  const invalidator = new MemoryCacheInvalidator();
  await events.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
    path: '/notes/runtime/',
    cacheTags: ['content:content-1'],
  });
  const cacheWorker = createCachePurgeWorker(database, {
    workerId: 'runtime-worker-a',
    invalidator,
    jobQueue,
    cacheInvalidationEvents: events,
    now,
  });
  const runtime = createJobWorkerRuntime({
    workers: [{ name: 'cache-purge', runOnce: () => cacheWorker.runOnce() }],
  });

  const result = await runtime.runOnce();
  const [job] = await jobQueue.listJobs({ type: 'cache_purge' });

  assert.equal(result.status, 'worked');
  assert.equal(result.results[0]?.status, 'succeeded');
  assert.equal(job?.status, 'succeeded');
  assert.deepEqual(invalidator.purgedPaths, ['/notes/runtime/']);
});

test('job worker runtime can take over an expired lease', async () => {
  const { database, events, jobQueue, now, setNow } = await createRuntimeFixture();
  const invalidator = new MemoryCacheInvalidator();
  await events.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
    path: '/notes/expired-lease/',
  });
  const claimed = await jobQueue.claimNextJob({
    type: 'cache_purge',
    workerId: 'stale-worker',
    leaseSeconds: 10,
  });
  assert.ok(claimed);
  setNow('2026-07-05T10:00:11.000Z');
  const cacheWorker = createCachePurgeWorker(database, {
    workerId: 'runtime-worker-b',
    invalidator,
    jobQueue,
    cacheInvalidationEvents: events,
    now,
  });
  const runtime = createJobWorkerRuntime({
    workers: [{ name: 'cache-purge', runOnce: () => cacheWorker.runOnce() }],
  });

  const result = await runtime.runOnce();
  const [job] = await jobQueue.listJobs({ type: 'cache_purge' });

  assert.equal(result.status, 'worked');
  assert.equal(job?.status, 'succeeded');
  assert.equal(job?.attempts, 2);
  assert.equal(job?.leaseOwner, undefined);
});

test('job worker runtime leaves failed jobs retryable through worker backoff', async () => {
  const { database, events, jobQueue, now } = await createRuntimeFixture();
  const event = await events.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
    path: '/notes/retry/',
  });
  const cacheWorker = createCachePurgeWorker(database, {
    workerId: 'runtime-worker-a',
    retryDelaySeconds: 30,
    invalidator: {
      async purgeByPath() {
        throw new Error('cdn offline');
      },
      async purgeByTags() {},
    },
    jobQueue,
    cacheInvalidationEvents: events,
    now,
  });
  const runtime = createJobWorkerRuntime({
    workers: [{ name: 'cache-purge', runOnce: () => cacheWorker.runOnce() }],
  });

  const result = await runtime.runOnce();
  const [job] = await jobQueue.listJobs({ type: 'cache_purge' });
  const row = await database.db.query.cacheInvalidationEvents.findFirst({
    where: eq(schema.cacheInvalidationEvents.id, event.id),
  });

  assert.equal(result.status, 'worked');
  assert.equal(result.results[0]?.status, 'failed_retryable');
  assert.equal(job?.status, 'pending');
  assert.equal(job?.runAt, '2026-07-05T10:00:30.000Z');
  assert.equal(row?.status, 'pending');
  assert.equal(row?.error, 'cdn offline');
});

test('job worker runtime daemon stops cleanly when aborted', async () => {
  let calls = 0;
  const controller = new AbortController();
  const runtime = createJobWorkerRuntime({
    workers: [{
      name: 'idle-worker',
      async runOnce() {
        calls += 1;
        controller.abort();
        return { status: 'idle' };
      },
    }],
    idleDelayMs: 1,
    sleep: async () => {},
  });

  const result = await runtime.runDaemon({ signal: controller.signal });

  assert.deepEqual(result, {
    status: 'stopped',
    iterations: 1,
    worked: 0,
  });
  assert.equal(calls, 1);
});
