import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdminAuth } from '../auth/admin-auth.ts';
import { adminSessionCookieName } from '../auth/cookies.ts';
import { createAuditLogService } from '../audit/audit-log.ts';
import { createCacheInvalidationEventService } from '../cache/cache-invalidation-events.ts';
import {
  createContentDatabase,
  migrateContentDatabase,
  type ContentDatabase,
} from '../db/client.ts';
import { createJobQueue } from '../jobs/job-queue.ts';
import { createContentService } from './content-service.ts';
import { createContentShareService } from './share-service.ts';
import type { ContentItem } from './types.ts';

interface AdminContentFixture {
  database: ContentDatabase;
  draft: ContentItem;
  published: ContentItem;
  contentService: ReturnType<typeof createContentService>;
  shareService: ReturnType<typeof createContentShareService>;
  token: string;
}

function cookiesWithSession(token?: string) {
  return {
    get(name: string) {
      return token && name === adminSessionCookieName ? { value: token } : undefined;
    },
  };
}

async function createAdminContentFixture(): Promise<AdminContentFixture> {
  if (adminContentFixture) {
    return adminContentFixture;
  }

  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-admin-content-api-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);

  let contentId = 0;
  let revisionId = 0;
  const contentService = createContentService(database, {
    now: () => new Date('2026-07-03T12:00:00.000Z'),
    createId: (prefix) => {
      if (prefix === 'content') {
        contentId += 1;
        return `content-${contentId}`;
      }

      if (prefix.startsWith('revision-')) {
        revisionId += 1;
        return `revision-${revisionId}`;
      }

      return `${prefix}-fixed`;
    },
  });
  let shareId = 0;
  let shareCodeId = 0;
  const shareService = createContentShareService(database, {
    now: () => new Date('2026-07-04T08:00:00.000Z'),
    createId: () => {
      shareId += 1;
      return `share-${shareId}`;
    },
    createShareCode: () => {
      shareCodeId += 1;
      return `share-code-${shareCodeId}`;
    },
  });

  const draft = await contentService.createDraft({
    type: 'post',
    slug: 'admin-draft',
    title: 'Admin Draft',
    excerpt: 'Draft visible to admins.',
    readingMinutes: 2,
    tags: ['Draft'],
    body: [{ type: 'paragraph', text: 'Draft body.' }],
  });
  const publishedDraft = await contentService.createDraft({
    type: 'knowledge',
    slug: 'admin-published',
    title: 'Admin Published',
    excerpt: 'Published visible to admins.',
    readingMinutes: 3,
    tags: ['Published'],
    body: [{ type: 'paragraph', text: 'Published body.' }],
  });
  const published = await contentService.publishContent(publishedDraft.id);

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

  adminContentFixture = {
    database,
    draft,
    published,
    contentService,
    shareService,
    token: login.token,
  };

  return adminContentFixture;
}

let adminContentFixture: AdminContentFixture | undefined;

async function createPublishedFixtureContent(slug: string): Promise<ContentItem> {
  const fixture = await createAdminContentFixture();
  const draft = await fixture.contentService.createDraft({
    type: 'post',
    slug,
    title: slug,
    excerpt: `${slug} excerpt.`,
    readingMinutes: 1,
    tags: ['Admin'],
    body: [{ type: 'paragraph', text: `${slug} body.` }],
  });

  return fixture.contentService.publishContent(draft.id);
}

test('admin content API lists drafts and published content for the workbench', async () => {
  const fixture = await createAdminContentFixture();
  const route = await import('../../pages/api/admin/content/index.ts');

  assert.equal(typeof route.GET, 'function');

  const response = await route.GET({
    cookies: cookiesWithSession(fixture.token),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(
    body.content.map((item: { id: string; status: string; title: string }) => ({
      id: item.id,
      status: item.status,
      title: item.title,
    })),
    [
      {
        id: fixture.published.id,
        status: 'published',
        title: 'Admin Published',
      },
      {
        id: fixture.draft.id,
        status: 'draft',
        title: 'Admin Draft',
      },
    ],
  );
});

test('admin content API creates default drafts from form posts and redirects to the editor', async () => {
  const fixture = await createAdminContentFixture();
  const route = await import('../../pages/api/admin/content/index.ts');

  const form = new FormData();
  form.set('type', 'dynamic');

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/content', {
      method: 'POST',
      body: form,
    }),
  } as never);

  assert.equal(response.status, 303);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.match(response.headers.get('Location') ?? '', /^\/admin\/content\/content-.+\/edit\/$/);
});

test('admin content API rejects cross-site write requests before creating drafts', async () => {
  const fixture = await createAdminContentFixture();
  const route = await import('../../pages/api/admin/content/index.ts');
  const before = await fixture.contentService.listAdminContent();

  const form = new FormData();
  form.set('type', 'post');

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/content', {
      method: 'POST',
      headers: {
        Origin: 'http://evil.test',
      },
      body: form,
    }),
  } as never);
  const after = await fixture.contentService.listAdminContent();

  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(
    after.map((item) => item.id),
    before.map((item) => item.id),
  );
});

test('admin content API creates autosave revisions from editor patches', async () => {
  const fixture = await createAdminContentFixture();
  const route = await import('../../pages/api/admin/content/[id].ts');
  const draft = await fixture.contentService.createDraft({
    type: 'post',
    slug: 'api-autosave',
    title: 'API Autosave',
    excerpt: 'Autosave excerpt.',
    readingMinutes: 2,
    tags: ['Draft'],
    body: [{ type: 'paragraph', text: 'Before autosave.' }],
  });

  const response = await route.PATCH({
    cookies: cookiesWithSession(fixture.token),
    params: { id: draft.id },
    request: new Request(`http://localhost/api/admin/content/${draft.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        reason: 'autosave',
        title: 'API Autosaved',
        body: [{ type: 'paragraph', text: 'Autosaved through API.' }],
      }),
    }),
  } as never);
  const body = await response.json();
  const revisions = await fixture.contentService.listRevisions(draft.id);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(body.content.title, 'API Autosaved');
  assert.equal(revisions[0]?.reason, 'autosave');
  assert.deepEqual(revisions[0]?.body, [{ type: 'paragraph', text: 'Autosaved through API.' }]);
});

test('admin content publish API records a cache invalidation event', async () => {
  const fixture = await createAdminContentFixture();
  const route = await import('../../pages/api/admin/content/[id]/publish.ts');
  const draft = await fixture.contentService.createDraft({
    type: 'post',
    slug: 'api-publish-cache-event',
    title: 'API Publish Cache Event',
    excerpt: 'Publishing through the API should record cache events.',
    readingMinutes: 2,
    tags: ['Admin'],
    body: [{ type: 'paragraph', text: 'API publish cache event body.' }],
  });

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    params: { id: draft.id },
    request: new Request(`http://localhost/api/admin/content/${draft.id}/publish`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  } as never);
  const events = await createCacheInvalidationEventService(fixture.database).listPendingEvents();
  const publishEvent = events.find(
    (event) => event.payload.operation === 'publish' && event.contentId === draft.id,
  );

  assert.equal(response.status, 200);
  assert.deepEqual(
    publishEvent && {
      type: publishEvent.type,
      contentId: publishEvent.contentId,
      path: publishEvent.path,
      cacheTags: publishEvent.cacheTags,
      payload: publishEvent.payload,
    },
    {
      type: 'content_update',
      contentId: draft.id,
      path: '/blog/api-publish-cache-event/',
      cacheTags: [
        `content:${draft.id}`,
        'content-type:post',
        'slug:post:api-publish-cache-event',
        'search',
        'rss',
        'sitemap',
      ],
      payload: {
        operation: 'publish',
        type: 'post',
        slug: 'api-publish-cache-event',
      },
    },
  );

  const jobs = await createJobQueue(fixture.database).listJobs({ type: 'cache_purge' });
  const publishJob = jobs.find(
    (job) => job.payload.cacheInvalidationEventId === publishEvent?.id,
  );

  assert.equal(publishJob?.type, 'cache_purge');
  assert.equal(publishJob?.status, 'pending');
  assert.equal(publishJob?.dedupeKey, 'cache-purge:path:/blog/api-publish-cache-event/');
  assert.deepEqual(publishJob?.payload, {
    cacheInvalidationEventId: publishEvent?.id,
    eventType: 'content_update',
    contentId: draft.id,
    path: '/blog/api-publish-cache-event/',
    cacheTags: [
      `content:${draft.id}`,
      'content-type:post',
      'slug:post:api-publish-cache-event',
      'search',
      'rss',
      'sitemap',
    ],
    eventPayload: {
      operation: 'publish',
      type: 'post',
      slug: 'api-publish-cache-event',
    },
  });

  const auditLogs = await createAuditLogService(fixture.database).listAuditLogs();
  const publishAuditLog = auditLogs.find(
    (log) => log.action === 'content.publish' && log.entityId === draft.id,
  );

  assert.deepEqual(
    publishAuditLog && {
      outcome: publishAuditLog.outcome,
      actorEmail: publishAuditLog.actorEmail,
      entityType: publishAuditLog.entityType,
      metadata: publishAuditLog.metadata,
    },
    {
      outcome: 'success',
      actorEmail: 'admin@corvine.app',
      entityType: 'content',
      metadata: {
        type: 'post',
        slug: 'api-publish-cache-event',
      },
    },
  );
});

test('admin content archive API moves published content out of public visibility', async () => {
  const fixture = await createAdminContentFixture();
  const route = await import('../../pages/api/admin/content/[id]/archive.ts');

  assert.equal(typeof route.POST, 'function');

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    params: { id: fixture.published.id },
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(body.content.id, fixture.published.id);
  assert.equal(body.content.status, 'archived');
  assert.equal(body.content.visibility, 'private');
  assert.equal(body.content.listed, false);

  const events = await createCacheInvalidationEventService(fixture.database).listPendingEvents();
  const archiveEvent = events.find(
    (event) => event.payload.operation === 'archive' && event.contentId === fixture.published.id,
  );
  assert.equal(archiveEvent?.type, 'content_update');
  assert.equal(archiveEvent?.path, '/kb/p/admin-published/');

  const auditLogs = await createAuditLogService(fixture.database).listAuditLogs();
  const archiveAuditLog = auditLogs.find(
    (log) => log.action === 'content.archive' && log.entityId === fixture.published.id,
  );

  assert.equal(archiveAuditLog?.outcome, 'success');
  assert.equal(archiveAuditLog?.actorEmail, 'admin@corvine.app');
  assert.equal(archiveAuditLog?.entityType, 'content');
});

test('admin content share API creates shares from forms and redirects to the share page', async () => {
  const fixture = await createAdminContentFixture();
  const content = await createPublishedFixtureContent('share-form-content');
  const route = await import('../../pages/api/admin/content/[id]/shares.ts');
  const form = new FormData();
  form.set('redirectTo', `/admin/content/${content.id}/shares/`);

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    params: { id: content.id },
    request: new Request(`http://localhost/api/admin/content/${content.id}/shares`, {
      method: 'POST',
      body: form,
    }),
  } as never);

  assert.equal(response.status, 303);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(response.headers.get('Location'), `/admin/content/${content.id}/shares/`);

  const events = await createCacheInvalidationEventService(fixture.database).listPendingEvents();
  const shareEvent = events.find(
    (event) => event.payload.operation === 'create' && event.contentId === content.id,
  );
  assert.equal(shareEvent?.type, 'share_update');
  assert.equal(shareEvent?.path, `/p/${shareEvent?.shareCode}/`);
  assert.deepEqual(shareEvent?.cacheTags, [
    `share:${shareEvent?.shareCode}`,
    `content:${content.id}`,
  ]);

  const auditLogs = await createAuditLogService(fixture.database).listAuditLogs();
  const shareAuditLog = auditLogs.find(
    (log) => log.action === 'share.create' && log.entityId === shareEvent?.shareCode,
  );

  assert.equal(shareAuditLog?.outcome, 'success');
  assert.equal(shareAuditLog?.actorEmail, 'admin@corvine.app');
  assert.equal(shareAuditLog?.entityType, 'share');
  assert.deepEqual(shareAuditLog?.metadata, { contentId: content.id });
});

test('admin share revoke API redirects form submissions back to the share page', async () => {
  const fixture = await createAdminContentFixture();
  const content = await createPublishedFixtureContent('revoke-form-content');
  const share = await fixture.shareService.createShare(content.id);
  const route = await import('../../pages/api/admin/shares/[shareCode]/revoke.ts');
  const form = new FormData();
  form.set('redirectTo', `/admin/content/${content.id}/shares/`);

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    params: { shareCode: share.shareCode },
    request: new Request(`http://localhost/api/admin/shares/${share.shareCode}/revoke`, {
      method: 'POST',
      body: form,
    }),
  } as never);

  assert.equal(response.status, 303);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(response.headers.get('Location'), `/admin/content/${content.id}/shares/`);

  const events = await createCacheInvalidationEventService(fixture.database).listPendingEvents();
  const revokeEvent = events.find(
    (event) => event.payload.operation === 'revoke' && event.shareCode === share.shareCode,
  );
  assert.equal(revokeEvent?.type, 'share_update');
  assert.equal(revokeEvent?.contentId, content.id);
  assert.equal(revokeEvent?.path, `/p/${share.shareCode}/`);

  const auditLogs = await createAuditLogService(fixture.database).listAuditLogs();
  const revokeAuditLog = auditLogs.find(
    (log) => log.action === 'share.revoke' && log.entityId === share.shareCode,
  );

  assert.equal(revokeAuditLog?.outcome, 'success');
  assert.equal(revokeAuditLog?.actorEmail, 'admin@corvine.app');
  assert.equal(revokeAuditLog?.entityType, 'share');
  assert.deepEqual(revokeAuditLog?.metadata, { contentId: content.id });
});

test('admin content revision restore API restores a revision and records audit', async () => {
  const fixture = await createAdminContentFixture();
  const route = await import('../../pages/api/admin/content/[id]/revisions/[revisionId]/restore.ts');
  const draft = await fixture.contentService.createDraft({
    type: 'post',
    slug: 'api-restore-revision',
    title: 'API Restore First',
    excerpt: 'First excerpt.',
    readingMinutes: 2,
    tags: ['first'],
    body: [{ type: 'paragraph', text: 'First body.' }],
  });
  const firstPublished = await fixture.contentService.publishContent(draft.id);
  await fixture.contentService.updateDraft(draft.id, {
    title: 'API Restore Current',
    body: [{ type: 'paragraph', text: 'Current body.' }],
  });

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    params: { id: draft.id, revisionId: firstPublished.publishedRevisionId },
    request: new Request(`http://localhost/api/admin/content/${draft.id}/revisions/${firstPublished.publishedRevisionId}/restore`, {
      method: 'POST',
    }),
  } as never);
  const body = await response.json();
  const revisions = await fixture.contentService.listRevisions(draft.id);
  const auditLogs = await createAuditLogService(fixture.database).listAuditLogs();
  const restoreAuditLog = auditLogs.find(
    (log) => log.action === 'content.revision.restore' && log.entityId === draft.id,
  );

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(body.content.title, 'API Restore First');
  assert.equal(body.content.publishedRevisionId, firstPublished.publishedRevisionId);
  assert.equal(revisions[0]?.reason, 'restore');
  assert.equal(restoreAuditLog?.outcome, 'success');
  assert.deepEqual(restoreAuditLog?.metadata, {
    revisionId: firstPublished.publishedRevisionId,
    snapshotRevisionId: revisions[0]?.id,
  });
});

test('admin content revision restore API requires admin and same-origin requests', async () => {
  const fixture = await createAdminContentFixture();
  const route = await import('../../pages/api/admin/content/[id]/revisions/[revisionId]/restore.ts');

  const unauthenticated = await route.POST({
    cookies: cookiesWithSession(),
    params: { id: fixture.published.id, revisionId: fixture.published.publishedRevisionId },
    request: new Request('http://localhost/api/admin/content/content-1/revisions/revision-1/restore', {
      method: 'POST',
    }),
  } as never);
  const crossOrigin = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    params: { id: fixture.published.id, revisionId: fixture.published.publishedRevisionId },
    request: new Request('http://localhost/api/admin/content/content-1/revisions/revision-1/restore', {
      method: 'POST',
      headers: { Origin: 'http://evil.test' },
    }),
  } as never);

  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(crossOrigin.status, 403);
  assert.equal(crossOrigin.headers.get('Cache-Control'), 'private, no-store');
});
