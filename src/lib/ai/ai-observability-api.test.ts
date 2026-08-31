import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdminAuth } from '../auth/admin-auth.ts';
import { adminSessionCookieName } from '../auth/cookies.ts';
import { createAuditLogService } from '../audit/audit-log.ts';
import {
  createContentDatabase,
  migrateContentDatabase,
  type ContentDatabase,
} from '../db/client.ts';
import { createJobQueue } from '../jobs/job-queue.ts';
import { createAiUsageService } from './ai-usage.ts';

interface ObservabilityFixture {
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

async function createObservabilityFixture(): Promise<ObservabilityFixture> {
  if (observabilityFixture) {
    return observabilityFixture;
  }

  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-ai-observability-api-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);
  const auth = createAdminAuth(database, {
    now: () => new Date('2099-01-01T00:00:00.000Z'),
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

  const jobQueue = createJobQueue(database, {
    now: () => new Date('2026-07-05T15:00:00.000Z'),
    createId: (() => {
      let id = 0;
      return () => {
        id += 1;
        return `job-${id}`;
      };
    })(),
  });
  await jobQueue.enqueueJob({ type: 'cache_purge', payload: { path: '/old/' } });
  await jobQueue.enqueueJob({
    type: 'content_analysis_generate',
    payload: { contentId: 'content-1', kind: 'summary' },
  });

  const auditLogs = createAuditLogService(database, {
    now: (() => {
      let minute = 0;
      return () => {
        minute += 1;
        return new Date(`2026-07-05T15:0${minute}:00.000Z`);
      };
    })(),
    createId: (() => {
      let id = 0;
      return () => {
        id += 1;
        return `audit-${id}`;
      };
    })(),
  });
  await auditLogs.recordAuditLog({
    action: 'content.publish',
    outcome: 'success',
    actorEmail: 'admin@corvine.app',
    entityType: 'content',
    entityId: 'content-1',
  });
  await auditLogs.recordAuditLog({
    action: 'admin_ai.write',
    outcome: 'success',
    actorEmail: 'admin@corvine.app',
    metadata: { action: 'improve' },
  });

  const usage = createAiUsageService(database, {
    now: (() => {
      let minute = 0;
      return () => {
        minute += 1;
        return new Date(`2026-07-05T15:1${minute}:00.000Z`);
      };
    })(),
    createId: (() => {
      let id = 0;
      return () => {
        id += 1;
        return `usage-${id}`;
      };
    })(),
  });
  await usage.recordUsage({
    operation: 'content_analysis.generate',
    provider: 'fake',
    model: 'fake-ai',
    usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
    entityType: 'content',
    entityId: 'content-1',
  });
  await usage.recordUsage({
    operation: 'admin_ai.write',
    provider: 'fake',
    model: 'fake-ai',
    usage: { inputTokens: 4, outputTokens: 5, totalTokens: 9 },
  });

  observabilityFixture = { database, token: login.token };
  return observabilityFixture;
}

let observabilityFixture: ObservabilityFixture | undefined;

test('admin jobs API returns recent filtered jobs with private cache headers', async () => {
  const fixture = await createObservabilityFixture();
  const route = await import('../../pages/api/admin/jobs.ts');

  const response = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/jobs?type=content_analysis_generate&limit=1'),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(body.jobs.map((job: { id: string; type: string }) => ({
    id: job.id,
    type: job.type,
  })), [
    { id: 'job-2', type: 'content_analysis_generate' },
  ]);
});

test('admin jobs API returns running failed and lease diagnostics', async () => {
  const fixture = await createObservabilityFixture();
  await fixture.database.client.execute({
    sql: `UPDATE jobs
      SET status = 'leased', lease_owner = 'worker-a', lease_expires_at = '2099-01-01T00:05:00.000Z'
      WHERE id = 'job-1'`,
    args: [],
  });
  await fixture.database.client.execute({
    sql: `UPDATE jobs
      SET status = 'failed', failed_at = '2026-07-05T15:03:00.000Z', last_error = 'terminal'
      WHERE id = 'job-2'`,
    args: [],
  });
  const route = await import('../../pages/api/admin/jobs.ts');

  const response = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/jobs'),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body.summary, {
    total: 2,
    pending: 0,
    running: 1,
    leased: 1,
    failed: 1,
    retryable: 0,
    oldestLeaseExpiresAt: '2099-01-01T00:05:00.000Z',
  });
});

test('admin audit API returns stable filtered audit logs', async () => {
  const fixture = await createObservabilityFixture();
  const route = await import('../../pages/api/admin/audit.ts');

  const response = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/audit?action=admin_ai.write'),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body.auditLogs.map((log: { id: string; action: string }) => ({
    id: log.id,
    action: log.action,
  })), [
    { id: 'audit-2', action: 'admin_ai.write' },
  ]);
});

test('admin AI usage API returns filtered usage logs', async () => {
  const fixture = await createObservabilityFixture();
  const route = await import('../../pages/api/admin/ai/usage.ts');

  const response = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/ai/usage?operation=admin_ai.write'),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body.usageLogs.map((log: { id: string; operation: string; totalTokens: number }) => ({
    id: log.id,
    operation: log.operation,
    totalTokens: log.totalTokens,
  })), [
    { id: 'usage-2', operation: 'admin_ai.write', totalTokens: 9 },
  ]);
});

test('admin AI usage API returns time range aggregates with private cache headers', async () => {
  const fixture = await createObservabilityFixture();
  const route = await import('../../pages/api/admin/ai/usage.ts');

  const response = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/ai/usage?from=2026-07-05T15:00:00.000Z&to=2026-07-05T16:00:00.000Z'),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(body.summary, {
    from: '2026-07-05T15:00:00.000Z',
    to: '2026-07-05T16:00:00.000Z',
    totals: {
      inputTokens: 5,
      outputTokens: 7,
      totalTokens: 12,
      requests: 2,
    },
    operations: [
      {
        operation: 'admin_ai.write',
        inputTokens: 4,
        outputTokens: 5,
        totalTokens: 9,
        requests: 1,
      },
      {
        operation: 'content_analysis.generate',
        inputTokens: 1,
        outputTokens: 2,
        totalTokens: 3,
        requests: 1,
      },
    ],
  });
});

test('admin AI provider status API never returns provider secrets', async () => {
  const fixture = await createObservabilityFixture();
  const previousKey = process.env.OPENAI_API_KEY;
  const previousModel = process.env.OPENAI_MODEL;
  process.env.OPENAI_API_KEY = 'sk-secret-should-not-leak';
  process.env.OPENAI_MODEL = 'corvine-large';
  const route = await import('../../pages/api/admin/ai/status.ts');

  const response = await route.GET({
    cookies: cookiesWithSession(fixture.token),
  } as never);
  const body = await response.json();

  if (previousKey === undefined) {
    delete process.env.OPENAI_API_KEY;
  } else {
    process.env.OPENAI_API_KEY = previousKey;
  }
  if (previousModel === undefined) {
    delete process.env.OPENAI_MODEL;
  } else {
    process.env.OPENAI_MODEL = previousModel;
  }

  assert.equal(response.status, 200);
  assert.equal(JSON.stringify(body).includes('sk-secret-should-not-leak'), false);
  assert.deepEqual(body.provider, {
    name: 'openai-compatible',
    configured: true,
    model: 'corvine-large',
    hasApiKey: true,
    fakeFallbackAllowed: true,
  });
});

test('admin observability APIs require an admin session', async () => {
  const route = await import('../../pages/api/admin/jobs.ts');

  const response = await route.GET({
    cookies: cookiesWithSession(),
    request: new Request('http://localhost/api/admin/jobs'),
  } as never);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
});
