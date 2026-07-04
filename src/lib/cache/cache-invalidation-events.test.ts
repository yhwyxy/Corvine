import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import { createCacheInvalidationEventService } from './cache-invalidation-events.ts';

async function createEventFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  return {
    service: createCacheInvalidationEventService(database, {
      now: () => new Date('2026-07-04T09:00:00.000Z'),
      createId: () => 'cache-event-fixed',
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
    id: 'cache-event-fixed',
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
