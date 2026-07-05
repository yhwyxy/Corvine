import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findGuardFromIndex,
  HttpContentUpdateGuardIndex,
  InMemoryContentUpdateGuardIndex,
  recordGuardToIndex,
} from './content-update-guard-index.ts';
import { HttpSharedBackend } from '../security/rate-limit.ts';
import type { ContentUpdateGuard } from './content-update-guards.ts';

function createGuard(
  overrides: Partial<ContentUpdateGuard> = {},
): ContentUpdateGuard {
  return {
    id: overrides.id ?? 'guard-1',
    reason: overrides.reason ?? 'publish',
    contentId: overrides.contentId,
    shareCode: overrides.shareCode,
    path: overrides.path,
    cacheTags: overrides.cacheTags ?? [],
    version: overrides.version ?? 'revision-1',
    createdAt: overrides.createdAt ?? '2026-07-04T12:00:00.000Z',
    expiresAt: overrides.expiresAt ?? '2026-07-04T12:00:30.000Z',
  };
}

test('content update guard index finds active guards by content share or path', () => {
  const index = new InMemoryContentUpdateGuardIndex();
  const guard = createGuard({
    contentId: 'content-1',
    shareCode: 'share-code-1',
    path: '/p/share-code-1/',
    cacheTags: ['share:share-code-1', 'content:content-1'],
  });

  recordGuardToIndex(index, guard);

  assert.deepEqual(
    findGuardFromIndex(index, { contentId: 'content-1' }, new Date('2026-07-04T12:00:01.000Z')),
    guard,
  );
  assert.deepEqual(
    findGuardFromIndex(index, { shareCode: 'share-code-1' }, new Date('2026-07-04T12:00:01.000Z')),
    guard,
  );
  assert.deepEqual(
    findGuardFromIndex(index, { path: '/p/share-code-1/' }, new Date('2026-07-04T12:00:01.000Z')),
    guard,
  );
});

test('content update guard index ignores expired guards and returns newest active match', () => {
  const index = new InMemoryContentUpdateGuardIndex();
  const expired = createGuard({
    id: 'guard-expired',
    contentId: 'content-1',
    createdAt: '2026-07-04T12:00:00.000Z',
    expiresAt: '2026-07-04T12:00:10.000Z',
    version: 'revision-expired',
  });
  const first = createGuard({
    id: 'guard-1',
    contentId: 'content-1',
    createdAt: '2026-07-04T12:00:11.000Z',
    expiresAt: '2026-07-04T12:00:40.000Z',
    version: 'revision-1',
  });
  const second = createGuard({
    id: 'guard-2',
    reason: 'archive',
    contentId: 'content-1',
    createdAt: '2026-07-04T12:00:12.000Z',
    expiresAt: '2026-07-04T12:00:42.000Z',
    version: 'archive:2026-07-04T12:00:12.000Z',
  });

  recordGuardToIndex(index, expired);
  recordGuardToIndex(index, first);
  recordGuardToIndex(index, second);

  assert.deepEqual(
    findGuardFromIndex(index, { contentId: 'content-1' }, new Date('2026-07-04T12:00:13.000Z')),
    second,
  );
  assert.equal(
    findGuardFromIndex(index, { contentId: 'content-1' }, new Date('2026-07-04T12:00:43.000Z')),
    undefined,
  );
  assert.equal(findGuardFromIndex(index, {}, new Date('2026-07-04T12:00:13.000Z')), undefined);
});

test('http shared backend shares content update guards across index instances', async () => {
  const store = new Map<string, unknown>();
  const fetch = async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as {
      operation: 'get' | 'set' | 'delete';
      key: string;
      value?: unknown;
    };

    if (body.operation === 'get') {
      return Response.json({ value: store.get(body.key) ?? null });
    }

    if (body.operation === 'set') {
      store.set(body.key, body.value);
      return Response.json({ ok: true });
    }

    store.delete(body.key);
    return Response.json({ ok: true });
  };
  const backendA = new HttpSharedBackend({ endpoint: 'https://kv.example.test/corvine', fetch });
  const backendB = new HttpSharedBackend({ endpoint: 'https://kv.example.test/corvine', fetch });
  const writer = new HttpContentUpdateGuardIndex({ backend: backendA });
  const reader = new HttpContentUpdateGuardIndex({ backend: backendB });
  const guard = createGuard({
    id: 'guard-http',
    contentId: 'content-http',
    path: '/blog/http-guard/',
  });

  await recordGuardToIndex(writer, guard);

  assert.deepEqual(
    await findGuardFromIndex(
      reader,
      { path: '/blog/http-guard/' },
      new Date('2026-07-04T12:00:01.000Z'),
    ),
    guard,
  );
});
