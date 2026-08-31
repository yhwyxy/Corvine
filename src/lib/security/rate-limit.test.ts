import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HttpSharedBackend,
  InMemoryRateLimiter,
  SharedRateLimiter,
  getClientRateLimitKey,
} from './rate-limit.ts';

function createFakeKvFetch() {
  const store = new Map<string, unknown>();

  return async (_url: string | URL | Request, init?: RequestInit) => {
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
}

test('memory rate limiter keeps existing local behavior', () => {
  const limiter = new InMemoryRateLimiter({
    limit: 2,
    windowMs: 60_000,
    now: () => new Date('2026-07-05T11:00:00.000Z'),
  });

  assert.deepEqual(limiter.consume('admin-login:one').allowed, true);
  assert.deepEqual(limiter.consume('admin-login:one').allowed, true);
  assert.deepEqual(limiter.consume('admin-login:one').allowed, false);
  limiter.reset('admin-login:one');
  assert.deepEqual(limiter.check('admin-login:one').remaining, 2);
});

test('http shared backend shares rate limit counters across limiter instances', async () => {
  const fetch = createFakeKvFetch();
  const backendA = new HttpSharedBackend({
    endpoint: 'https://kv.example.test/corvine',
    fetch,
  });
  const backendB = new HttpSharedBackend({
    endpoint: 'https://kv.example.test/corvine',
    fetch,
  });
  const options = {
    limit: 2,
    windowMs: 60_000,
    now: () => new Date('2026-07-05T11:00:00.000Z'),
  };
  const first = new SharedRateLimiter({ ...options, backend: backendA });
  const second = new SharedRateLimiter({ ...options, backend: backendB });

  assert.equal((await first.consume('admin-login:shared')).allowed, true);
  assert.equal((await second.consume('admin-login:shared')).allowed, true);
  assert.equal((await first.consume('admin-login:shared')).allowed, false);
});

test('shared rate limiter fails closed when backend writes fail', async () => {
  const limiter = new SharedRateLimiter({
    limit: 5,
    windowMs: 60_000,
    backend: new HttpSharedBackend({
      endpoint: 'https://kv.example.test/corvine',
      fetch: async () => {
        throw new Error('kv unavailable');
      },
    }),
    now: () => new Date('2026-07-05T11:00:00.000Z'),
  });

  const result = await limiter.consume('admin-login:fail-closed');

  assert.equal(result.allowed, false);
  assert.equal(result.remaining, 0);
});

test('client address headers are ignored unless proxy trust is enabled', () => {
  const request = new Request('https://corvine.example/api/admin/login', {
    headers: {
      'x-forwarded-for': '203.0.113.10',
      'x-real-ip': '203.0.113.11',
    },
  });

  assert.equal(getClientRateLimitKey(request, 'login', '127.0.0.1', {}), 'login:127.0.0.1');
  assert.equal(
    getClientRateLimitKey(
      request,
      'login',
      '127.0.0.1',
      { CORVINE_TRUST_PROXY: 'true' },
    ),
    'login:203.0.113.10',
  );
});
