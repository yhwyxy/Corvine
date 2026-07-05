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
import { createContentService } from './content-service.ts';
import { createTagService } from './tag-service.ts';

interface TagsApiFixture {
  database: ContentDatabase;
  token: string;
  contentId: string;
}

let tagsApiFixture: TagsApiFixture | undefined;

function cookiesWithSession(token?: string) {
  return {
    get(name: string) {
      return token && name === adminSessionCookieName ? { value: token } : undefined;
    },
  };
}

async function createTagsApiFixture(): Promise<TagsApiFixture> {
  if (tagsApiFixture) {
    return tagsApiFixture;
  }

  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-admin-tags-api-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);

  const contentService = createContentService(database, {
    now: () => new Date('2026-07-05T10:00:00.000Z'),
    createId: (prefix) => `${prefix}-tag-api`,
  });
  const content = await contentService.createDraft({
    type: 'post',
    slug: 'tag-api-content',
    title: 'Tag API Content',
    excerpt: 'Used by tag API tests.',
    readingMinutes: 2,
    tags: ['Architecture'],
    body: [{ type: 'paragraph', text: 'Body.' }],
  });
  const tags = createTagService(database);
  await tags.assignContentTags(content.id, ['Architecture']);
  await tags.upsertTag({ name: 'Draft Workflow', visibility: 'internal' });

  const auth = createAdminAuth(database, {
    now: () => new Date('2026-07-05T10:30:00.000Z'),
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

  tagsApiFixture = {
    database,
    token: login.token,
    contentId: content.id,
  };

  return tagsApiFixture;
}

test('admin tags API requires admin session and private cache headers', async () => {
  const route = await import('../../pages/api/admin/tags/index.ts');

  const response = await route.GET({
    cookies: cookiesWithSession(),
    request: new Request('http://localhost/api/admin/tags'),
  } as never);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await response.json(), { error: 'Not authenticated' });
});

test('admin tags API lists and filters tags', async () => {
  const fixture = await createTagsApiFixture();
  const route = await import('../../pages/api/admin/tags/index.ts');

  const response = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/tags?visibility=all&q=arch'),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(body.tags, [
    {
      name: 'Architecture',
      slug: 'architecture',
      visibility: 'public',
      contentCount: 1,
    },
  ]);
  assert.deepEqual(body.filters, { visibility: 'all', query: 'arch' });
});

test('admin tags API creates and updates tags with same-origin guard', async () => {
  const fixture = await createTagsApiFixture();
  const route = await import('../../pages/api/admin/tags/index.ts');
  const tagRoute = await import('../../pages/api/admin/tags/[slug].ts');

  const crossOrigin = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/tags', {
      method: 'POST',
      headers: { Origin: 'http://evil.test' },
      body: JSON.stringify({ name: 'Blocked', visibility: 'public' }),
    }),
  } as never);
  assert.equal(crossOrigin.status, 403);

  const createResponse = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/tags', {
      method: 'POST',
      body: JSON.stringify({ name: 'Review Queue', visibility: 'internal' }),
    }),
  } as never);
  const updateResponse = await tagRoute.PATCH({
    cookies: cookiesWithSession(fixture.token),
    params: { slug: 'review-queue' },
    request: new Request('http://localhost/api/admin/tags/review-queue', {
      method: 'PATCH',
      body: JSON.stringify({ name: 'Editorial Review', visibility: 'internal' }),
    }),
  } as never);

  assert.equal(createResponse.status, 201);
  assert.deepEqual((await createResponse.json()).tag, {
    name: 'Review Queue',
    slug: 'review-queue',
    visibility: 'internal',
    contentCount: 0,
  });
  assert.equal(updateResponse.status, 200);
  assert.deepEqual((await updateResponse.json()).tag, {
    name: 'Editorial Review',
    slug: 'editorial-review',
    visibility: 'internal',
    contentCount: 0,
  });

  await createTagService(fixture.database).deleteTag('editorial-review', {
    expectedContentCount: 0,
  });
});

test('admin tags API previews delete impact and requires matching confirmation count', async () => {
  const fixture = await createTagsApiFixture();
  const previewRoute = await import('../../pages/api/admin/tags/[slug]/delete-preview.ts');
  const tagRoute = await import('../../pages/api/admin/tags/[slug].ts');

  const previewResponse = await previewRoute.GET({
    cookies: cookiesWithSession(fixture.token),
    params: { slug: 'architecture' },
  } as never);
  const conflictResponse = await tagRoute.DELETE({
    cookies: cookiesWithSession(fixture.token),
    params: { slug: 'architecture' },
    request: new Request('http://localhost/api/admin/tags/architecture', {
      method: 'DELETE',
      body: JSON.stringify({ expectedContentCount: 0 }),
    }),
  } as never);
  const deleteResponse = await tagRoute.DELETE({
    cookies: cookiesWithSession(fixture.token),
    params: { slug: 'architecture' },
    request: new Request('http://localhost/api/admin/tags/architecture', {
      method: 'DELETE',
      body: JSON.stringify({ expectedContentCount: 1 }),
    }),
  } as never);

  assert.equal(previewResponse.status, 200);
  assert.deepEqual((await previewResponse.json()).preview, {
    name: 'Architecture',
    slug: 'architecture',
    visibility: 'public',
    contentCount: 1,
    requiresConfirmation: true,
  });
  assert.equal(conflictResponse.status, 409);
  assert.deepEqual((await conflictResponse.json()).preview.contentCount, 1);
  assert.equal(deleteResponse.status, 200);
  assert.deepEqual((await deleteResponse.json()).deleted.contentCount, 1);

  const tags = createTagService(fixture.database);
  assert.deepEqual(await tags.listTags({ visibility: 'all' }), [
    {
      name: 'Draft Workflow',
      slug: 'draft-workflow',
      visibility: 'internal',
      contentCount: 0,
    },
  ]);
});
