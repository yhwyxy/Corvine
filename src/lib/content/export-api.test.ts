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
    now: () => new Date('2026-07-04T08:00:00.000Z'),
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
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.siteBackup.manifest.path, 'manifest.json');
  assert.equal(body.siteBackup.jsonBackup.path, 'backup/content.json');
  assert.equal(body.siteBackup.markdownFiles[0].path, 'content/post/api-export.md');
  assert.equal(body.siteBackup.mediaManifest.path, 'media/manifest.json');

  const auditLogs = await createAuditLogService(fixture.database).listAuditLogs();
  const exportAuditLog = auditLogs.find((log) => log.action === 'export.site');

  assert.equal(exportAuditLog?.outcome, 'success');
  assert.equal(exportAuditLog?.actorEmail, 'admin@corvine.app');
  assert.equal(exportAuditLog?.entityType, 'site');
});
