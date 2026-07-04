import test from 'node:test';
import assert from 'node:assert/strict';
import { createContentDatabase, migrateContentDatabase } from '../db/client.ts';
import { createJobQueue } from './job-queue.ts';

async function createQueueFixture(initialNow = '2026-07-04T10:00:00.000Z') {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let id = 0;
  let currentNow = initialNow;
  const queue = createJobQueue(database, {
    now: () => new Date(currentNow),
    createId: () => {
      id += 1;
      return `job-${id}`;
    },
  });

  return {
    database,
    queue,
    setNow(value: string) {
      currentNow = value;
    },
  };
}

test('job queue enqueues pending jobs with default scheduling fields', async () => {
  const { queue } = await createQueueFixture();

  const job = await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/one/',
    payload: { path: '/blog/one/', cacheTags: ['content:1'] },
  });

  assert.deepEqual(job, {
    id: 'job-1',
    type: 'cache_purge',
    status: 'pending',
    priority: 0,
    dedupeKey: 'cache-purge:path:/blog/one/',
    payload: { path: '/blog/one/', cacheTags: ['content:1'] },
    attempts: 0,
    maxAttempts: 3,
    runAt: '2026-07-04T10:00:00.000Z',
    leaseOwner: undefined,
    leaseExpiresAt: undefined,
    createdAt: '2026-07-04T10:00:00.000Z',
    updatedAt: '2026-07-04T10:00:00.000Z',
    completedAt: undefined,
    failedAt: undefined,
    lastError: undefined,
  });
});

test('job queue dedupes active jobs but allows a fresh job after completion', async () => {
  const { queue, setNow } = await createQueueFixture();

  const first = await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/one/',
    payload: { path: '/blog/one/' },
  });
  const duplicate = await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/one/',
    payload: { path: '/blog/one/', later: true },
  });
  const claimed = await queue.claimNextJob({ workerId: 'worker-a', leaseSeconds: 30 });
  assert.ok(claimed);
  await queue.completeJob(claimed.id, { workerId: 'worker-a' });

  setNow('2026-07-04T10:01:00.000Z');
  const fresh = await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/one/',
    payload: { path: '/blog/one/', later: true },
  });

  assert.equal(duplicate.id, first.id);
  assert.equal(fresh.id, 'job-2');
  assert.equal(fresh.status, 'pending');
});

test('job queue atomically claims the highest-priority eligible job once', async () => {
  const { queue } = await createQueueFixture();

  await queue.enqueueJob({
    type: 'cache_purge',
    priority: 0,
    dedupeKey: 'cache-purge:path:/blog/low/',
    payload: { path: '/blog/low/' },
  });
  await queue.enqueueJob({
    type: 'cache_purge',
    priority: 10,
    dedupeKey: 'cache-purge:path:/blog/high/',
    payload: { path: '/blog/high/' },
  });

  const firstClaim = await queue.claimNextJob({ workerId: 'worker-a', leaseSeconds: 30 });
  const secondWorkerClaim = await queue.claimNextJob({ workerId: 'worker-b', leaseSeconds: 30 });

  assert.equal(firstClaim?.id, 'job-2');
  assert.equal(firstClaim?.status, 'leased');
  assert.equal(firstClaim?.attempts, 1);
  assert.equal(firstClaim?.leaseOwner, 'worker-a');
  assert.equal(firstClaim?.leaseExpiresAt, '2026-07-04T10:00:30.000Z');
  assert.equal(secondWorkerClaim?.id, 'job-1');
});

test('job queue lets expired leases be claimed again', async () => {
  const { queue, setNow } = await createQueueFixture();

  await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/lease/',
    payload: { path: '/blog/lease/' },
  });
  await queue.claimNextJob({ workerId: 'worker-a', leaseSeconds: 30 });
  assert.equal(await queue.claimNextJob({ workerId: 'worker-b', leaseSeconds: 30 }), undefined);

  setNow('2026-07-04T10:00:31.000Z');
  const reclaimed = await queue.claimNextJob({ workerId: 'worker-b', leaseSeconds: 30 });

  assert.equal(reclaimed?.id, 'job-1');
  assert.equal(reclaimed?.attempts, 2);
  assert.equal(reclaimed?.leaseOwner, 'worker-b');
  assert.equal(reclaimed?.leaseExpiresAt, '2026-07-04T10:01:01.000Z');
});

test('job queue only completes jobs for the lease owner', async () => {
  const { queue } = await createQueueFixture();

  await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/complete/',
    payload: { path: '/blog/complete/' },
  });
  const claimed = await queue.claimNextJob({ workerId: 'worker-a', leaseSeconds: 30 });
  assert.ok(claimed);

  const staleComplete = await queue.completeJob(claimed.id, { workerId: 'worker-b' });
  const completed = await queue.completeJob(claimed.id, { workerId: 'worker-a' });

  assert.equal(staleComplete, undefined);
  assert.equal(completed?.status, 'succeeded');
  assert.equal(completed?.leaseOwner, undefined);
  assert.equal(completed?.leaseExpiresAt, undefined);
  assert.equal(completed?.completedAt, '2026-07-04T10:00:00.000Z');
});

test('job queue retries failed jobs before max attempts and fails terminally at max attempts', async () => {
  const { queue, setNow } = await createQueueFixture();

  await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/retry/',
    payload: { path: '/blog/retry/' },
    maxAttempts: 2,
  });
  const firstClaim = await queue.claimNextJob({ workerId: 'worker-a', leaseSeconds: 30 });
  assert.ok(firstClaim);

  const retry = await queue.failJob(firstClaim.id, {
    workerId: 'worker-a',
    error: 'temporary failure',
    retryDelaySeconds: 60,
  });
  assert.equal(retry?.status, 'pending');
  assert.equal(retry?.attempts, 1);
  assert.equal(retry?.runAt, '2026-07-04T10:01:00.000Z');
  assert.equal(retry?.lastError, 'temporary failure');

  setNow('2026-07-04T10:01:00.000Z');
  const secondClaim = await queue.claimNextJob({ workerId: 'worker-b', leaseSeconds: 30 });
  assert.ok(secondClaim);
  const terminal = await queue.failJob(secondClaim.id, {
    workerId: 'worker-b',
    error: 'permanent failure',
    retryDelaySeconds: 60,
  });

  assert.equal(terminal?.status, 'failed');
  assert.equal(terminal?.attempts, 2);
  assert.equal(terminal?.failedAt, '2026-07-04T10:01:00.000Z');
  assert.equal(terminal?.lastError, 'permanent failure');
});
