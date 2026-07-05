import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdminAuth } from '../auth/admin-auth.ts';
import { adminSessionCookieName } from '../auth/cookies.ts';
import {
  createContentDatabase,
  migrateContentDatabase,
  type ContentDatabase,
} from '../db/client.ts';

interface DiagnosticsFixture {
  database: ContentDatabase;
  token: string;
}

function cookiesWithSession(token?: string) {
  return {
    get(name: string) {
      return token && name === adminSessionCookieName ? { value: token } : undefined;
    },
  };
}

async function createDiagnosticsFixture(): Promise<DiagnosticsFixture> {
  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-diagnostics-api-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.CORVINE_MEDIA_ROOT = join(dataDir, 'media');
  process.env.CORVINE_MEDIA_STORAGE = 'local';
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);

  const auth = createAdminAuth(database, {
    now: () => new Date('2026-07-05T08:00:00.000Z'),
  });
  await auth.bootstrapAdmin({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  const login = await auth.login({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  assert.ok(login);

  return {
    database,
    token: login.token,
  };
}

test('admin diagnostics rejects unauthenticated requests with private cache headers', async () => {
  const route = await import('../../pages/api/admin/diagnostics.ts');

  const response = await route.GET({
    cookies: cookiesWithSession(),
    request: new Request('http://localhost/api/admin/diagnostics'),
  } as never);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
});

test('admin diagnostics returns private runtime status for an authenticated admin', async () => {
  const fixture = await createDiagnosticsFixture();
  const route = await import('../../pages/api/admin/diagnostics.ts');

  const response = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/diagnostics'),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(body.database.status, 'ok');
  assert.equal(body.media.status, 'ok');
  assert.equal(body.cache.status, 'ok');
  assert.equal(body.jobs.status, 'ok');
  assert.equal(body.database.urlKind, 'file');
  assert.equal(body.media.provider, 'local');

  fixture.database.client.close();
});
