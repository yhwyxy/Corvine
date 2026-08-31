import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createAdminAuth } from '../auth/admin-auth.ts';
import { adminSessionCookieName } from '../auth/cookies.ts';
import { createAuditLogService } from '../audit/audit-log.ts';
import { createContentService } from '../content/content-service.ts';
import type { ContentItem } from '../content/types.ts';
import {
  createContentDatabase,
  migrateContentDatabase,
  type ContentDatabase,
} from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createJobQueue } from '../jobs/job-queue.ts';
import { createContentAnalysisService } from './content-analysis.ts';

interface AnalysisApiFixture {
  content: ContentItem;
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

async function createAnalysisApiFixture(): Promise<AnalysisApiFixture> {
  if (analysisApiFixture) {
    return analysisApiFixture;
  }

  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-content-analysis-api-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);

  let contentId = 0;
  const contentService = createContentService(database, {
    now: () => new Date('2026-07-05T12:00:00.000Z'),
    createId: (prefix) => {
      contentId += 1;
      return `${prefix}-${contentId}`;
    },
  });
  const content = await contentService.createDraft({
    type: 'post',
    slug: 'analysis-api',
    title: 'Analysis API',
    excerpt: 'The analysis API fixture.',
    readingMinutes: 2,
    tags: ['AI'],
    body: [{ type: 'paragraph', text: 'Original body.' }],
  });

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

  analysisApiFixture = { content, database, token: login.token };
  return analysisApiFixture;
}

let analysisApiFixture: AnalysisApiFixture | undefined;

test('admin content analysis API returns analysis freshness for a kind', async () => {
  const fixture = await createAnalysisApiFixture();
  const route = await import('../../pages/api/admin/content/[id]/analysis/[kind].ts');
  const analysis = createContentAnalysisService(fixture.database, {
    now: () => new Date('2026-07-05T12:30:00.000Z'),
    createId: () => 'analysis-api-summary',
  });
  await analysis.saveGeneratedAnalysis({
    content: fixture.content,
    kind: 'summary',
    result: { text: 'Fresh summary.' },
  });

  const freshResponse = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    params: { id: fixture.content.id, kind: 'summary' },
  } as never);
  const freshBody = await freshResponse.json();

  await fixture.database.db
    .update(schema.contentItems)
    .set({
      bodyJson: JSON.stringify([{ type: 'paragraph', text: 'Changed body.' }]),
    })
    .where(eq(schema.contentItems.id, fixture.content.id));
  const staleResponse = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    params: { id: fixture.content.id, kind: 'summary' },
  } as never);
  const staleBody = await staleResponse.json();

  assert.equal(freshResponse.status, 200);
  assert.equal(freshResponse.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(freshBody.analysis.kind, 'summary');
  assert.equal(freshBody.analysis.stale, false);
  assert.deepEqual(freshBody.analysis.result, { text: 'Fresh summary.' });
  assert.equal(staleResponse.status, 200);
  assert.equal(staleBody.analysis.stale, true);
});

test('admin content analysis API enqueues generation jobs and records audit', async () => {
  const fixture = await createAnalysisApiFixture();
  const route = await import('../../pages/api/admin/content/[id]/analysis/[kind].ts');

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    params: { id: fixture.content.id, kind: 'mindmap' },
    request: new Request(
      `http://localhost/api/admin/content/${fixture.content.id}/analysis/mindmap`,
      { method: 'POST', body: JSON.stringify({}) },
    ),
  } as never);
  const body = await response.json();
  const jobs = await createJobQueue(fixture.database).listJobs({
    type: 'content_analysis_generate',
  });
  const audits = await createAuditLogService(fixture.database).listAuditLogs();
  const audit = audits.find(
    (log) => log.action === 'content.analysis.enqueue' && log.entityId === fixture.content.id,
  );

  assert.equal(response.status, 202);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(body.job.id, jobs[0]?.id);
  assert.equal(jobs[0]?.type, 'content_analysis_generate');
  assert.equal(jobs[0]?.status, 'pending');
  assert.deepEqual(jobs[0]?.payload, {
    contentId: fixture.content.id,
    kind: 'mindmap',
    sourceHash: body.sourceHash,
    requestedBy: 'admin@corvine.app',
  });
  assert.equal(
    jobs[0]?.dedupeKey,
    `content-analysis:${fixture.content.id}:mindmap:${body.sourceHash}`,
  );
  assert.equal(audit?.outcome, 'success');
  assert.equal(audit?.actorEmail, 'admin@corvine.app');
  assert.deepEqual(audit?.metadata, {
    kind: 'mindmap',
    jobId: body.job.id,
    sourceHash: body.sourceHash,
  });
});

test('admin content analysis API rejects cross-site generation requests', async () => {
  const fixture = await createAnalysisApiFixture();
  const route = await import('../../pages/api/admin/content/[id]/analysis/[kind].ts');
  const before = await createJobQueue(fixture.database).listJobs({
    type: 'content_analysis_generate',
  });

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    params: { id: fixture.content.id, kind: 'knowledge_graph' },
    request: new Request(
      `http://localhost/api/admin/content/${fixture.content.id}/analysis/knowledge_graph`,
      {
        method: 'POST',
        headers: { Origin: 'http://evil.test' },
        body: JSON.stringify({}),
      },
    ),
  } as never);
  const after = await createJobQueue(fixture.database).listJobs({
    type: 'content_analysis_generate',
  });

  assert.equal(response.status, 403);
  assert.deepEqual(after.map((job) => job.id), before.map((job) => job.id));
});
