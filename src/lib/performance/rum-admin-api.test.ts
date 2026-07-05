import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdminAuth } from '../auth/admin-auth.ts';
import { adminSessionCookieName } from '../auth/cookies.ts';
import { createContentDatabase, migrateContentDatabase } from '../db/client.ts';
import { createRumService } from './rum-service.ts';

function cookiesWithSession(token?: string) {
  return {
    get(name: string) {
      return token && name === adminSessionCookieName ? { value: token } : undefined;
    },
  };
}

async function createRumAdminFixture() {
  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-rum-admin-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);
  let rumId = 0;
  const rum = createRumService(database, {
    now: () => new Date('2026-07-05T12:00:00.000Z'),
    createId: () => {
      rumId += 1;
      return `rum-${rumId}`;
    },
  });
  await rum.recordMetric({ name: 'LCP', value: 3200, rating: 'needs-improvement', path: '/blog/a/', id: 'lcp-1' });
  await rum.recordMetric({ name: 'INP', value: 540, rating: 'poor', path: '/blog/a/', id: 'inp-1' });

  const auth = createAdminAuth(database);
  await auth.bootstrapAdmin({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  const login = await auth.login({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  assert.ok(login);

  return { token: login.token };
}

test('admin rum API requires admin session', async () => {
  const route = await import('../../pages/api/admin/performance/rum.ts');
  const response = await route.GET({
    cookies: cookiesWithSession(),
    request: new Request('http://localhost/api/admin/performance/rum'),
  } as never);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
});

test('admin rum API returns operations model with alerts', async () => {
  const fixture = await createRumAdminFixture();
  const route = await import('../../pages/api/admin/performance/rum.ts');
  const response = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/performance/rum?path=/blog/a/'),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(body.model.status, 'critical');
  assert.equal(body.model.totalCount, 2);
  assert.deepEqual(body.model.alerts.map((alert: { metric: string }) => alert.metric), ['INP', 'LCP']);
});
