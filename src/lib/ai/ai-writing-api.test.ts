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
import { createAiUsageService } from './ai-usage.ts';

interface WritingApiFixture {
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

async function createWritingApiFixture(): Promise<WritingApiFixture> {
  if (writingApiFixture) {
    return writingApiFixture;
  }

  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-ai-writing-api-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  delete process.env.TURSO_AUTH_TOKEN;
  delete process.env.OPENAI_API_KEY;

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

  writingApiFixture = { database, token: login.token };
  return writingApiFixture;
}

let writingApiFixture: WritingApiFixture | undefined;

test('admin AI writing API returns fake suggestions and records usage plus audit', async () => {
  const fixture = await createWritingApiFixture();
  const route = await import('../../pages/api/admin/ai/write.ts');

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/ai/write', {
      method: 'POST',
      body: JSON.stringify({
        action: 'improve',
        text: 'Keep it crisp.',
      }),
    }),
  } as never);
  const body = await response.json();
  const usageLogs = await createAiUsageService(fixture.database).listUsageLogs();
  const auditLogs = await createAuditLogService(fixture.database).listAuditLogs();
  const writeAudit = auditLogs.find((log) => log.action === 'admin_ai.write');

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(body, {
    action: 'improve',
    text: 'AI suggestion (improve): Keep it crisp.',
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    },
  });
  assert.deepEqual(usageLogs.map((log) => ({
    operation: log.operation,
    provider: log.provider,
    model: log.model,
    totalTokens: log.totalTokens,
    metadata: log.metadata,
  })), [
    {
      operation: 'admin_ai.write',
      provider: 'fake',
      model: 'fake-ai',
      totalTokens: 0,
      metadata: { action: 'improve', textLength: 14 },
    },
  ]);
  assert.equal(writeAudit?.outcome, 'success');
  assert.equal(writeAudit?.actorEmail, 'admin@corvine.app');
  assert.deepEqual(writeAudit?.metadata, { action: 'improve', textLength: 14 });
});

test('admin AI writing API accepts continue and translate actions', async () => {
  const fixture = await createWritingApiFixture();
  const route = await import('../../pages/api/admin/ai/write.ts');

  for (const action of ['continue', 'translate']) {
    const response = await route.POST({
      cookies: cookiesWithSession(fixture.token),
      request: new Request('http://localhost/api/admin/ai/write', {
        method: 'POST',
        body: JSON.stringify({
          action,
          text: 'Draft text',
        }),
      }),
    } as never);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.action, action);
    assert.equal(body.text, `AI suggestion (${action}): Draft text`);
  }

  const usageLogs = await createAiUsageService(fixture.database).listUsageLogs();
  assert.equal(
    usageLogs.some((log) => log.metadata.action === 'continue'),
    true,
  );
  assert.equal(
    usageLogs.some((log) => log.metadata.action === 'translate'),
    true,
  );
});

test('admin AI writing API streams suggestions when requested', async () => {
  const fixture = await createWritingApiFixture();
  const route = await import('../../pages/api/admin/ai/write.ts');

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/ai/write?stream=1', {
      method: 'POST',
      headers: { accept: 'text/event-stream' },
      body: JSON.stringify({
        action: 'continue',
        text: 'Keep writing.',
      }),
    }),
  } as never);
  const body = await response.text();

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/);
  assert.match(body, /AI suggestion \(continue\): Keep writing\./);
  assert.match(body, /"done":true/);

  const usageLogs = await createAiUsageService(fixture.database).listUsageLogs();
  const streamedLog = usageLogs.find((log) => log.metadata.streamed === true);
  assert.equal(streamedLog?.metadata.action, 'continue');
  assert.equal(streamedLog?.metadata.streamed, true);
});

test('admin AI writing API rejects generation when the daily token budget is exhausted', async () => {
  const fixture = await createWritingApiFixture();
  const route = await import('../../pages/api/admin/ai/write.ts');
  const previousBudget = process.env.CORVINE_AI_DAILY_TOKEN_BUDGET;
  process.env.CORVINE_AI_DAILY_TOKEN_BUDGET = '1';
  await createAiUsageService(fixture.database).recordUsage({
    operation: 'admin_ai.write',
    provider: 'fake',
    model: 'fake-ai',
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
  });

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/ai/write', {
      method: 'POST',
      body: JSON.stringify({
        action: 'summarize',
        text: 'Budget should block this.',
      }),
    }),
  } as never);
  const body = await response.json();

  if (previousBudget === undefined) {
    delete process.env.CORVINE_AI_DAILY_TOKEN_BUDGET;
  } else {
    process.env.CORVINE_AI_DAILY_TOKEN_BUDGET = previousBudget;
  }

  assert.equal(response.status, 429);
  assert.deepEqual(body, {
    error: 'AI daily token budget exhausted',
    budget: {
      limit: 1,
      used: 2,
    },
  });
});

test('admin AI writing API rejects unsupported actions', async () => {
  const fixture = await createWritingApiFixture();
  const route = await import('../../pages/api/admin/ai/write.ts');

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/ai/write', {
      method: 'POST',
      body: JSON.stringify({
        action: 'delete_everything',
        text: 'Nope.',
      }),
    }),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.deepEqual(body, { error: 'Unsupported AI writing action' });
});

test('admin AI writing API rejects oversized text input', async () => {
  const fixture = await createWritingApiFixture();
  const route = await import('../../pages/api/admin/ai/write.ts');

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/ai/write', {
      method: 'POST',
      body: JSON.stringify({
        action: 'summarize',
        text: 'x'.repeat(4001),
      }),
    }),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.deepEqual(body, { error: 'AI writing text exceeds 4000 characters' });
});
