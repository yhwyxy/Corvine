import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuditLogService } from '../audit/audit-log.ts';
import { createContentDatabase, migrateContentDatabase } from '../db/client.ts';
import { createAdminAuth } from './admin-auth.ts';

interface AuthApiFixture {
  database: ReturnType<typeof createContentDatabase>;
  email: string;
  password: string;
}

let authApiFixture: Promise<AuthApiFixture> | undefined;

async function createAuthApiFixture(): Promise<AuthApiFixture> {
  if (authApiFixture) {
    return authApiFixture;
  }

  authApiFixture = (async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'corvine-admin-auth-api-'));
    const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
    process.env.TURSO_DATABASE_URL = databaseUrl;
    process.env.CORVINE_ADMIN_EMAIL = 'admin@corvine.app';
    process.env.CORVINE_ADMIN_PASSWORD = 'correct horse battery staple';
    process.env.CORVINE_TRUST_PROXY = 'true';
    delete process.env.TURSO_AUTH_TOKEN;

    const database = createContentDatabase({ url: databaseUrl });
    await migrateContentDatabase(database);
    const auth = createAdminAuth(database, {
      now: () => new Date('2026-07-04T16:00:00.000Z'),
    });
    await auth.bootstrapAdmin({
      email: process.env.CORVINE_ADMIN_EMAIL,
      password: process.env.CORVINE_ADMIN_PASSWORD,
    });

    return {
      database,
      email: process.env.CORVINE_ADMIN_EMAIL,
      password: process.env.CORVINE_ADMIN_PASSWORD,
    };
  })();

  return authApiFixture;
}

function jsonPost(url: string, body: unknown, ip: string): Request {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost',
      'X-Forwarded-For': ip,
    },
    body: JSON.stringify(body),
  });
}

test('admin login API rate limits repeated failed credentials', async () => {
  const fixture = await createAuthApiFixture();
  const route = await import('../../pages/api/admin/login.ts');
  const statuses: number[] = [];

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await route.POST({
      cookies: {},
      request: jsonPost('http://localhost/api/admin/login', {
        email: fixture.email,
        password: 'wrong password',
      }, '203.0.113.80'),
    } as never);
    statuses.push(response.status);
  }

  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
});

test('admin bootstrap API rate limits repeated requests from one client', async () => {
  await createAuthApiFixture();
  const route = await import('../../pages/api/admin/bootstrap.ts');
  const statuses: number[] = [];

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await route.POST({
      request: jsonPost('http://localhost/api/admin/bootstrap', {}, '203.0.113.81'),
    } as never);
    statuses.push(response.status);
  }

  assert.deepEqual(statuses, [409, 409, 409, 409, 409, 429]);
});

test('admin login API records success and failure audit logs', async () => {
  const fixture = await createAuthApiFixture();
  const route = await import('../../pages/api/admin/login.ts');
  const cookies = {
    set() {},
  };

  const failed = await route.POST({
    cookies,
    request: jsonPost('http://localhost/api/admin/login', {
      email: fixture.email,
      password: 'wrong password',
    }, '203.0.113.82'),
  } as never);
  const succeeded = await route.POST({
    cookies,
    request: jsonPost('http://localhost/api/admin/login', {
      email: fixture.email,
      password: fixture.password,
    }, '203.0.113.82'),
  } as never);
  const logs = await createAuditLogService(fixture.database).listAuditLogs();

  assert.equal(failed.status, 401);
  assert.equal(succeeded.status, 200);
  assert.deepEqual(
    logs
      .filter((log) => log.action.startsWith('auth.login.') && log.ipAddress === '203.0.113.82')
      .map((log) => ({
        action: log.action,
        outcome: log.outcome,
        actorEmail: log.actorEmail,
        entityType: log.entityType,
        ipAddress: log.ipAddress,
      })),
    [
      {
        action: 'auth.login.success',
        outcome: 'success',
        actorEmail: fixture.email,
        entityType: 'user',
        ipAddress: '203.0.113.82',
      },
      {
        action: 'auth.login.failure',
        outcome: 'failure',
        actorEmail: fixture.email,
        entityType: 'user',
        ipAddress: '203.0.113.82',
      },
    ],
  );
});

test('admin logout API revokes the current session and clears its cookie', async () => {
  const fixture = await createAuthApiFixture();
  const auth = createAdminAuth(fixture.database, {
    now: () => new Date('2026-07-04T16:00:00.000Z'),
  });
  const login = await auth.login({ email: fixture.email, password: fixture.password });
  assert.ok(login);
  const deleted: string[] = [];
  const route = await import('../../pages/api/admin/logout.ts');
  const response = await route.POST({
    cookies: {
      get() {
        return { value: login.token };
      },
      delete(name: string) {
        deleted.push(name);
      },
    },
    request: new Request('http://localhost/api/admin/logout', {
      method: 'POST',
      headers: { Origin: 'http://localhost' },
    }),
  } as never);

  assert.equal(response.status, 200);
  assert.deepEqual(deleted, ['corvine_session']);
  assert.equal(await auth.getSession(login.token), undefined);
});
