import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { createContentDatabase, migrateContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createJobQueue } from '../jobs/job-queue.ts';
import { createCacheInvalidationEventService } from './cache-invalidation-events.ts';
import { createCachePurgeWorker } from './cache-purge-worker.ts';
import {
  NoopCacheInvalidator,
  createConfiguredCacheInvalidator,
} from './cache-invalidator.ts';

test('http cache invalidator sends path and tag purge payloads', async () => {
  const requests: Array<{ url: string; headers: Headers; body: unknown }> = [];
  const invalidator = createConfiguredCacheInvalidator({
    env: {
      CORVINE_CDN_PURGE_PROVIDER: 'http',
      CORVINE_CDN_PURGE_URL: 'https://cdn.example.test/purge',
      CORVINE_CDN_PURGE_TOKEN: 'secret-token',
    },
    fetch: async (url, init) => {
      requests.push({
        url: String(url),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)),
      });
      return new Response('{}', { status: 202 });
    },
  });

  await invalidator.purgeByPath('/notes/field-guide/');
  await invalidator.purgeByTags(['content:note-1', 'rss']);

  assert.deepEqual(requests.map((request) => ({
    url: request.url,
    authorization: request.headers.get('authorization'),
    contentType: request.headers.get('content-type'),
    body: request.body,
  })), [
    {
      url: 'https://cdn.example.test/purge',
      authorization: 'Bearer secret-token',
      contentType: 'application/json',
      body: {
        paths: ['/notes/field-guide/'],
      },
    },
    {
      url: 'https://cdn.example.test/purge',
      authorization: 'Bearer secret-token',
      contentType: 'application/json',
      body: {
        tags: ['content:note-1', 'rss'],
      },
    },
  ]);
});

test('http cache invalidator failure is recorded as retryable job and event errors', async () => {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  const jobQueue = createJobQueue(database, {
    now: () => new Date('2026-07-05T09:00:00.000Z'),
    createId: () => 'job-1',
  });
  const events = createCacheInvalidationEventService(database, {
    now: () => new Date('2026-07-05T09:00:00.000Z'),
    createId: () => 'cache-event-1',
    jobQueue,
  });
  const event = await events.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
    path: '/notes/field-guide/',
    cacheTags: ['content:content-1'],
  });
  const invalidator = createConfiguredCacheInvalidator({
    env: {
      CORVINE_CDN_PURGE_PROVIDER: 'http',
      CORVINE_CDN_PURGE_URL: 'https://cdn.example.test/purge',
    },
    fetch: async () => new Response('try later', { status: 503 }),
  });
  const worker = createCachePurgeWorker(database, {
    workerId: 'cache-worker-a',
    retryDelaySeconds: 45,
    invalidator,
    jobQueue,
    cacheInvalidationEvents: events,
  });

  const result = await worker.runOnce();
  const [job] = await jobQueue.listJobs({ type: 'cache_purge' });
  const row = await database.db.query.cacheInvalidationEvents.findFirst({
    where: eq(schema.cacheInvalidationEvents.id, event.id),
  });

  assert.equal(result.status, 'failed_retryable');
  assert.match(result.status === 'failed_retryable' ? result.error : '', /^cdn_purge_http_status:/);
  assert.equal(job?.status, 'pending');
  assert.equal(job?.runAt, '2026-07-05T09:00:45.000Z');
  assert.match(job?.lastError ?? '', /^cdn_purge_http_status:/);
  assert.equal(row?.status, 'pending');
  assert.match(row?.error ?? '', /^cdn_purge_http_status:/);
});

test('cache invalidator factory keeps noop fallback when provider is not configured', async () => {
  const invalidator = createConfiguredCacheInvalidator({ env: {} });

  assert.ok(invalidator instanceof NoopCacheInvalidator);
  invalidator.purgeByPath('/unchanged/');
  invalidator.purgeByTags(['content:unchanged']);
});
