import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createAdminAuth } from '../auth/admin-auth.ts';
import { adminSessionCookieName } from '../auth/cookies.ts';
import { createAuditLogService } from '../audit/audit-log.ts';
import {
  createContentDatabase,
  migrateContentDatabase,
  type ContentDatabase,
} from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createContentService } from './content-service.ts';

function cookiesWithSession(token?: string) {
  return {
    get(name: string) {
      return token && name === adminSessionCookieName ? { value: token } : undefined;
    },
  };
}

interface ExportRouteFixture {
  database: ContentDatabase;
  contentId: string;
  token: string;
}

async function createRouteFixture(): Promise<ExportRouteFixture> {
  if (routeFixture) {
    return routeFixture;
  }

  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-export-api-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);

  const contentService = createContentService(database, {
    now: () => new Date('2026-07-03T12:00:00.000Z'),
    createId: (prefix) => `${prefix}-fixed`,
  });
  const draft = await contentService.createDraft({
    type: 'post',
    slug: 'api-export',
    title: 'API Export',
    excerpt: 'Exported over JSON.',
    readingMinutes: 4,
    tags: ['API', 'Export'],
    body: [{ type: 'paragraph', text: 'Published body.' }],
  });
  const published = await contentService.publishContent(draft.id);
  await database.db
    .update(schema.contentRevisions)
    .set({ contentMd: '# API Export\n\nSnapshot markdown.' })
    .where(eq(schema.contentRevisions.id, published.publishedRevisionId));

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

  routeFixture = {
    database,
    contentId: draft.id,
    token: login.token,
  };

  return routeFixture;
}

let routeFixture: ExportRouteFixture | undefined;

test('content export API rejects unauthenticated requests with private cache headers', async () => {
  const { GET } = await import('../../pages/api/admin/content/[id]/export.ts');

  const response = await GET({
    cookies: cookiesWithSession(),
    params: { id: 'content-missing' },
  } as never);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await response.json(), { error: 'Not authenticated' });
});

test('content export API returns the published content package for admins', async () => {
  const fixture = await createRouteFixture();
  const { GET } = await import('../../pages/api/admin/content/[id]/export.ts');

  const response = await GET({
    cookies: cookiesWithSession(fixture.token),
    params: { id: fixture.contentId },
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(body.export.type, 'single-content');
  assert.equal(body.export.contentPackage.markdown.path, 'content/post/api-export.md');
  assert.equal(body.contentPackage.manifest.path, 'manifest.json');
  assert.equal(body.contentPackage.markdown.path, 'content/post/api-export.md');
  assert.equal(body.contentPackage.markdown.content, '# API Export\n\nSnapshot markdown.');
  assert.deepEqual(body.contentPackage.metadata.content, {
    id: fixture.contentId,
    type: 'post',
    slug: 'api-export',
    title: 'API Export',
    tags: ['API', 'Export'],
    publishedAt: '2026-07-03T12:00:00.000Z',
    revisionId: `revision-${fixture.contentId}-1-fixed`,
  });

  const auditLogs = await createAuditLogService(fixture.database).listAuditLogs();
  const exportAuditLog = auditLogs.find(
    (log) => log.action === 'export.content' && log.entityId === fixture.contentId,
  );

  assert.equal(exportAuditLog?.outcome, 'success');
  assert.equal(exportAuditLog?.actorEmail, 'admin@corvine.app');
  assert.equal(exportAuditLog?.entityType, 'content');
  assert.deepEqual(exportAuditLog?.metadata, {
    exportType: 'single-content',
    contentCount: 1,
    mediaCount: 0,
    slug: 'api-export',
    type: 'post',
  });
});

test('content export API rejects cross-origin admin exports', async () => {
  const fixture = await createRouteFixture();
  const { GET } = await import('../../pages/api/admin/content/[id]/export.ts');

  const response = await GET({
    cookies: cookiesWithSession(fixture.token),
    params: { id: fixture.contentId },
    request: new Request('https://corvine.local/api/admin/content/content-fixed/export', {
      headers: { origin: 'https://evil.example' },
    }),
  } as never);

  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
});

test('site export API returns a full JSON and markdown backup for admins', async () => {
  const fixture = await createRouteFixture();
  const { GET } = await import('../../pages/api/admin/export.ts');

  const rejected = await GET({
    cookies: cookiesWithSession(),
  } as never);
  assert.equal(rejected.status, 401);

  const response = await GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('https://corvine.local/api/admin/export'),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(body.export.type, 'site-backup');
  assert.equal(body.siteBackup.manifest.path, 'manifest.json');
  assert.equal(body.siteBackup.jsonBackup.path, 'backup/content.json');
  assert.equal(body.siteBackup.markdownFiles[0].path, 'content/post/api-export.md');
  assert.equal(body.siteBackup.mediaManifest.path, 'media/manifest.json');

  const auditLogs = await createAuditLogService(fixture.database).listAuditLogs();
  const exportAuditLog = auditLogs.find((log) => log.action === 'export.site');

  assert.equal(exportAuditLog?.outcome, 'success');
  assert.equal(exportAuditLog?.actorEmail, 'admin@corvine.app');
  assert.equal(exportAuditLog?.entityType, 'site');
  assert.equal(exportAuditLog?.metadata.exportType, 'site-backup');
  assert.equal(exportAuditLog?.metadata.contentCount, 1);
  assert.equal(exportAuditLog?.metadata.mediaCount, 0);
});

test('site export API returns stable JSON backup and markdown package response shapes', async () => {
  const fixture = await createRouteFixture();
  const { GET } = await import('../../pages/api/admin/export.ts');

  const jsonResponse = await GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('https://corvine.local/api/admin/export?format=json'),
  } as never);
  const jsonBody = await jsonResponse.json();

  assert.equal(jsonResponse.status, 200);
  assert.equal(jsonResponse.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(jsonBody.export.type, 'json-backup');
  assert.equal(jsonBody.export.jsonBackup.path, 'backup/content.json');
  assert.equal(jsonBody.export.jsonBackup.content.schemaVersion, 1);
  assert.equal(jsonBody.siteBackup, undefined);

  const markdownResponse = await GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('https://corvine.local/api/admin/export?format=markdown'),
  } as never);
  const markdownBody = await markdownResponse.json();

  assert.equal(markdownResponse.status, 200);
  assert.equal(markdownResponse.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(markdownBody.export.type, 'markdown-package');
  assert.equal(markdownBody.export.manifest.path, 'manifest.json');
  assert.equal(markdownBody.export.markdownFiles[0].path, 'content/post/api-export.md');
  assert.equal(markdownBody.export.mediaManifest.path, 'media/manifest.json');
  assert.equal(markdownBody.siteBackup, undefined);
});

test('site export API rejects cross-origin admin exports', async () => {
  const fixture = await createRouteFixture();
  const { GET } = await import('../../pages/api/admin/export.ts');

  const response = await GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('https://corvine.local/api/admin/export', {
      headers: { origin: 'https://evil.example' },
    }),
  } as never);

  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
});
