import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import { createJobQueue } from '../jobs/job-queue.ts';
import { createCacheInvalidationEventService } from './cache-invalidation-events.ts';

async function createEventFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let eventId = 0;
  let jobId = 0;
  const jobQueue = createJobQueue(database, {
    now: () => new Date('2026-07-04T09:00:00.000Z'),
    createId: () => {
      jobId += 1;
      return `job-${jobId}`;
    },
  });

  return {
    jobQueue,
    service: createCacheInvalidationEventService(database, {
      now: () => new Date('2026-07-04T09:00:00.000Z'),
      createId: () => {
        eventId += 1;
        return `cache-event-${eventId}`;
      },
      jobQueue,
    }),
  };
}

test('cache invalidation event service records pending events with cache tags', async () => {
  const { service } = await createEventFixture();

  const event = await service.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
    path: '/blog/cache-events/',
    cacheTags: [
      'content:content-1',
      'content-type:post',
      'slug:post:cache-events',
      'search',
      'rss',
      'sitemap',
    ],
    payload: {
      operation: 'publish',
      type: 'post',
      slug: 'cache-events',
    },
  });
  const pending = await service.listPendingEvents();

  assert.deepEqual(event, {
    id: 'cache-event-1',
    type: 'content_update',
    status: 'pending',
    contentId: 'content-1',
    shareCode: undefined,
    path: '/blog/cache-events/',
    cacheTags: [
      'content:content-1',
      'content-type:post',
      'slug:post:cache-events',
      'search',
      'rss',
      'sitemap',
    ],
    payload: {
      operation: 'publish',
      type: 'post',
      slug: 'cache-events',
    },
    createdAt: '2026-07-04T09:00:00.000Z',
    processedAt: undefined,
    error: undefined,
  });
  assert.deepEqual(pending, [event]);
});

test('cache invalidation event service enqueues a cache purge job for an event', async () => {
  const { jobQueue, service } = await createEventFixture();

  const event = await service.recordEvent({
    type: 'share_update',
    contentId: 'content-1',
    shareCode: 'share-code-1',
    path: '/p/share-code-1/',
    cacheTags: ['share:share-code-1', 'content:content-1'],
    payload: {
      operation: 'create',
      contentId: 'content-1',
    },
  });

  const jobs = await jobQueue.listJobs({ type: 'cache_purge' });

  assert.deepEqual(
    jobs.map(({ type, status, dedupeKey, payload }) => ({
      type,
      status,
      dedupeKey,
      payload,
    })),
    [
      {
        type: 'cache_purge',
        status: 'pending',
        dedupeKey: 'cache-purge:path:/p/share-code-1/',
        payload: {
          cacheInvalidationEventId: event.id,
          eventType: 'share_update',
          contentId: 'content-1',
          shareCode: 'share-code-1',
          path: '/p/share-code-1/',
          cacheTags: ['share:share-code-1', 'content:content-1'],
          eventPayload: {
            operation: 'create',
            contentId: 'content-1',
          },
        },
      },
    ],
  );
});

test('cache invalidation event service dedupes active cache purge jobs by path', async () => {
  const { jobQueue, service } = await createEventFixture();

  await service.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
    path: '/blog/cache-events/',
    cacheTags: ['content:content-1'],
    payload: { operation: 'publish' },
  });
  await service.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
    path: '/blog/cache-events/',
    cacheTags: ['content:content-1'],
    payload: { operation: 'publish-again' },
  });

  const jobs = await jobQueue.listJobs({ type: 'cache_purge' });

  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.dedupeKey, 'cache-purge:path:/blog/cache-events/');
});

test('cache invalidation event service tracks processing, done, and failed states', async () => {
  const { service } = await createEventFixture();

  const doneEvent = await service.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
    cacheTags: ['content:content-1'],
  });
  const failedEvent = await service.recordEvent({
    type: 'share_update',
    shareCode: 'share-1',
    cacheTags: ['share:share-1'],
  });

  const processing = await service.markProcessing(doneEvent.id);
  const done = await service.markDone(doneEvent.id);
  await service.markProcessing(failedEvent.id);
  const failed = await service.markFailed(failedEvent.id, 'cache backend rejected request');

  assert.equal(processing?.status, 'processing');
  assert.equal(processing?.processedAt, undefined);
  assert.equal(processing?.error, undefined);
  assert.equal(done?.status, 'done');
  assert.equal(done?.processedAt, '2026-07-04T09:00:00.000Z');
  assert.equal(done?.error, undefined);
  assert.equal(failed?.status, 'failed');
  assert.equal(failed?.processedAt, '2026-07-04T09:00:00.000Z');
  assert.equal(failed?.error, 'cache backend rejected request');
});

test('cache invalidation event service protects lifecycle transitions', async () => {
  const { service } = await createEventFixture();

  const pending = await service.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
  });
  const doneEvent = await service.recordEvent({
    type: 'content_update',
    contentId: 'content-2',
  });
  const failedEvent = await service.recordEvent({
    type: 'share_update',
    shareCode: 'share-1',
  });
  await service.markProcessing(doneEvent.id);
  await service.markDone(doneEvent.id);
  await service.markProcessing(failedEvent.id);
  await service.markFailed(failedEvent.id, 'permanent purge failure');

  assert.equal(await service.markDone(pending.id), undefined);
  assert.equal(await service.markProcessing(doneEvent.id), undefined);
  assert.equal(await service.markProcessing(failedEvent.id), undefined);
  assert.deepEqual(
    (await service.listPendingEvents()).map((event) => event.id),
    [pending.id],
  );
  assert.equal((await service.getEvent(doneEvent.id))?.status, 'done');
  assert.equal((await service.getEvent(failedEvent.id))?.status, 'failed');
});
