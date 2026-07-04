import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createJobQueue } from '../jobs/job-queue.ts';
import { createCacheInvalidationEventService } from './cache-invalidation-events.ts';
import { MemoryCacheInvalidator } from './cache-invalidator.ts';
import { createCachePurgeWorker } from './cache-purge-worker.ts';

async function createWorkerFixture(initialNow = '2026-07-04T11:00:00.000Z') {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let currentNow = initialNow;
  let eventId = 0;
  let jobId = 0;
  const jobQueue = createJobQueue(database, {
    now: () => new Date(currentNow),
    createId: () => {
      jobId += 1;
      return `job-${jobId}`;
    },
  });
  const events = createCacheInvalidationEventService(database, {
    now: () => new Date(currentNow),
    createId: () => {
      eventId += 1;
      return `cache-event-${eventId}`;
    },
    jobQueue,
  });

  return {
    database,
    events,
    invalidator: new MemoryCacheInvalidator(),
    jobQueue,
    setNow(value: string) {
      currentNow = value;
    },
  };
}

async function getEventStatus(database: ReturnType<typeof createContentDatabase>, id: string) {
  const row = await database.db.query.cacheInvalidationEvents.findFirst({
    where: eq(schema.cacheInvalidationEvents.id, id),
  });

  return {
    status: row?.status,
    processedAt: row?.processedAt ?? undefined,
    error: row?.error ?? undefined,
  };
}

test('cache purge worker purges event path and tags before marking job and event done', async () => {
  const { database, events, invalidator, jobQueue } = await createWorkerFixture();
  const event = await events.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
    path: '/blog/cache-worker/',
    cacheTags: ['content:content-1', 'rss', 'sitemap'],
    payload: { operation: 'publish' },
  });
  const worker = createCachePurgeWorker(database, {
    workerId: 'cache-worker-a',
    invalidator,
    jobQueue,
    cacheInvalidationEvents: events,
  });

  const result = await worker.runOnce();

  assert.deepEqual(result, {
    status: 'succeeded',
    jobId: 'job-1',
    cacheInvalidationEventId: event.id,
  });
  assert.deepEqual(invalidator.purgedPaths, ['/blog/cache-worker/']);
  assert.deepEqual(invalidator.purgedTagBatches, [['content:content-1', 'rss', 'sitemap']]);
  assert.deepEqual(await jobQueue.listJobs({ type: 'cache_purge' }), [
    {
      id: 'job-1',
      type: 'cache_purge',
      status: 'succeeded',
      priority: 0,
      dedupeKey: 'cache-purge:path:/blog/cache-worker/',
      payload: {
        cacheInvalidationEventId: event.id,
        eventType: 'content_update',
        contentId: 'content-1',
        path: '/blog/cache-worker/',
        cacheTags: ['content:content-1', 'rss', 'sitemap'],
        eventPayload: { operation: 'publish' },
      },
      attempts: 1,
      maxAttempts: 3,
      runAt: '2026-07-04T11:00:00.000Z',
      leaseOwner: undefined,
      leaseExpiresAt: undefined,
      createdAt: '2026-07-04T11:00:00.000Z',
      updatedAt: '2026-07-04T11:00:00.000Z',
      completedAt: '2026-07-04T11:00:00.000Z',
      failedAt: undefined,
      lastError: undefined,
    },
  ]);
  assert.deepEqual(await getEventStatus(database, event.id), {
    status: 'done',
    processedAt: '2026-07-04T11:00:00.000Z',
    error: undefined,
  });
});

test('cache purge worker retries the job when purge fails before max attempts', async () => {
  const { database, events, jobQueue } = await createWorkerFixture();
  const event = await events.recordEvent({
    type: 'share_update',
    shareCode: 'share-1',
    path: '/p/share-1/',
    cacheTags: ['share:share-1'],
  });
  const worker = createCachePurgeWorker(database, {
    workerId: 'cache-worker-a',
    retryDelaySeconds: 30,
    invalidator: {
      async purgeByPath() {
        throw new Error('cdn unavailable');
      },
      async purgeByTags() {},
    },
    jobQueue,
    cacheInvalidationEvents: events,
  });

  const result = await worker.runOnce();
  const [job] = await jobQueue.listJobs({ type: 'cache_purge' });

  assert.deepEqual(result, {
    status: 'failed_retryable',
    jobId: 'job-1',
    cacheInvalidationEventId: event.id,
    error: 'cdn unavailable',
  });
  assert.equal(job?.status, 'pending');
  assert.equal(job?.attempts, 1);
  assert.equal(job?.runAt, '2026-07-04T11:00:30.000Z');
  assert.equal(job?.lastError, 'cdn unavailable');
  assert.deepEqual(await getEventStatus(database, event.id), {
    status: 'pending',
    processedAt: undefined,
    error: 'cdn unavailable',
  });
});

test('cache purge worker marks event failed after the job exceeds max attempts', async () => {
  const { database, events, jobQueue, setNow } = await createWorkerFixture();
  const event = await events.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
    cacheTags: ['content:content-1'],
  });
  const [job] = await jobQueue.listJobs({ type: 'cache_purge' });
  assert.ok(job);
  await database.db
    .update(schema.jobs)
    .set({ maxAttempts: 1 })
    .where(eq(schema.jobs.id, job.id));
  setNow('2026-07-04T11:01:00.000Z');
  const worker = createCachePurgeWorker(database, {
    workerId: 'cache-worker-a',
    invalidator: {
      async purgeByPath() {},
      async purgeByTags() {
        throw new Error('surrogate key purge rejected');
      },
    },
    jobQueue,
    cacheInvalidationEvents: events,
  });

  const result = await worker.runOnce();
  const [failedJob] = await jobQueue.listJobs({ type: 'cache_purge' });

  assert.deepEqual(result, {
    status: 'failed_terminal',
    jobId: 'job-1',
    cacheInvalidationEventId: event.id,
    error: 'surrogate key purge rejected',
  });
  assert.equal(failedJob?.status, 'failed');
  assert.equal(failedJob?.attempts, 1);
  assert.equal(failedJob?.failedAt, '2026-07-04T11:01:00.000Z');
  assert.deepEqual(await getEventStatus(database, event.id), {
    status: 'failed',
    processedAt: '2026-07-04T11:01:00.000Z',
    error: 'surrogate key purge rejected',
  });
});
