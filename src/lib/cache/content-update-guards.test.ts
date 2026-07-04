import test from 'node:test';
import assert from 'node:assert/strict';
import { createContentDatabase, migrateContentDatabase } from '../db/client.ts';
import {
  findGuardFromIndex,
  InMemoryContentUpdateGuardIndex,
} from './content-update-guard-index.ts';
import { createContentUpdateGuardService } from './content-update-guards.ts';

async function createGuardFixture(initialNow = '2026-07-04T12:00:00.000Z') {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let id = 0;
  let currentNow = initialNow;
  const service = createContentUpdateGuardService(database, {
    now: () => new Date(currentNow),
    createId: () => {
      id += 1;
      return `guard-${id}`;
    },
  });

  return {
    service,
    setNow(value: string) {
      currentNow = value;
    },
  };
}

test('content update guard service records guards with a default expiry', async () => {
  const { service } = await createGuardFixture();

  const guard = await service.recordGuard({
    reason: 'publish',
    contentId: 'content-1',
    path: '/blog/guarded/',
    cacheTags: ['content:content-1'],
    version: 'revision-1',
  });

  assert.deepEqual(guard, {
    id: 'guard-1',
    reason: 'publish',
    contentId: 'content-1',
    shareCode: undefined,
    path: '/blog/guarded/',
    cacheTags: ['content:content-1'],
    version: 'revision-1',
    createdAt: '2026-07-04T12:00:00.000Z',
    expiresAt: '2026-07-04T12:00:30.000Z',
  });
});

test('content update guard service records guards to a fast index', async () => {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  const index = new InMemoryContentUpdateGuardIndex();
  const service = createContentUpdateGuardService(database, {
    now: () => new Date('2026-07-04T12:00:00.000Z'),
    createId: () => 'guard-indexed',
    index,
  });

  const guard = await service.recordGuard({
    reason: 'archive',
    contentId: 'content-1',
    path: '/blog/guarded/',
    cacheTags: ['content:content-1'],
    version: 'archive:2026-07-04T12:00:00.000Z',
  });

  assert.deepEqual(
    findGuardFromIndex(index, { contentId: 'content-1' }, new Date('2026-07-04T12:00:01.000Z')),
    guard,
  );
});

test('content update guard service finds active guards by content share or path', async () => {
  const { service } = await createGuardFixture();

  const guard = await service.recordGuard({
    reason: 'share_create',
    contentId: 'content-1',
    shareCode: 'share-code-1',
    path: '/p/share-code-1/',
    cacheTags: ['share:share-code-1', 'content:content-1'],
    version: 'share:share-code-1:create:2026-07-04T12:00:00.000Z',
  });

  assert.deepEqual(await service.findActiveGuard({ contentId: 'content-1' }), guard);
  assert.deepEqual(await service.findActiveGuard({ shareCode: 'share-code-1' }), guard);
  assert.deepEqual(await service.findActiveGuard({ path: '/p/share-code-1/' }), guard);
});

test('content update guard service ignores expired guards and returns newest active match', async () => {
  const { service, setNow } = await createGuardFixture();

  await service.recordGuard({
    reason: 'publish',
    contentId: 'content-1',
    path: '/blog/guarded/',
    cacheTags: ['content:content-1'],
    version: 'revision-old',
    ttlSeconds: 10,
  });
  setNow('2026-07-04T12:00:11.000Z');
  assert.equal(await service.findActiveGuard({ contentId: 'content-1' }), undefined);

  const first = await service.recordGuard({
    reason: 'publish',
    contentId: 'content-1',
    path: '/blog/guarded/',
    cacheTags: ['content:content-1'],
    version: 'revision-1',
  });
  setNow('2026-07-04T12:00:12.000Z');
  const second = await service.recordGuard({
    reason: 'archive',
    contentId: 'content-1',
    path: '/blog/guarded/',
    cacheTags: ['content:content-1'],
    version: 'archive:2026-07-04T12:00:12.000Z',
  });

  assert.notEqual(first.id, second.id);
  assert.deepEqual(await service.findActiveGuard({ contentId: 'content-1' }), second);
  assert.deepEqual(await service.listActiveGuards(), [second, first]);
});
