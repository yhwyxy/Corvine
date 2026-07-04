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
} from '../db/client.ts';
import { createContentService } from './content-service.ts';

function cookiesWithSession(token?: string) {
  return {
    get(name: string) {
      return token && name === adminSessionCookieName ? { value: token } : undefined;
    },
  };
}

function jsonRequest(body: unknown) {
  return {
    json: async () => body,
  };
}

async function createApiFixture() {
  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-knowledge-api-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);

  const contentService = createContentService(database, {
    now: () => new Date('2026-07-04T10:00:00.000Z'),
    createId: (prefix) => `${prefix}-fixed`,
  });
  const article = await contentService.createDraft({
    type: 'knowledge',
    slug: 'admin-tree-article',
    title: 'Admin Tree Article',
    excerpt: 'Article managed through the knowledge tree.',
    readingMinutes: 2,
    tags: ['tree'],
    body: [{ type: 'paragraph', text: 'Tree article body.' }],
  });

  const auth = createAdminAuth(database, {
    now: () => new Date('2026-07-04T11:00:00.000Z'),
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
    articleId: article.id,
    token: login.token,
  };
}

test('knowledge tree API rejects unauthenticated list requests with private cache headers', async () => {
  const { GET } = await import('../../pages/api/admin/knowledge/tree.ts');

  const response = await GET({
    cookies: cookiesWithSession(),
  } as never);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await response.json(), { error: 'Not authenticated' });
});

test('knowledge tree API creates, lists, updates, and deletes nodes for admins', async () => {
  const fixture = await createApiFixture();
  const { GET } = await import('../../pages/api/admin/knowledge/tree.ts');
  const { POST } = await import('../../pages/api/admin/knowledge/nodes/index.ts');
  const nodeRoute = await import('../../pages/api/admin/knowledge/nodes/[id].ts');
  const cookies = cookiesWithSession(fixture.token);

  const folderResponse = await POST({
    cookies,
    request: jsonRequest({
      type: 'folder',
      title: 'Guides',
      slug: 'guides',
    }),
  } as never);
  const folderBody = await folderResponse.json();
  const articleResponse = await POST({
    cookies,
    request: jsonRequest({
      type: 'article',
      parentId: folderBody.node.id,
      title: 'Tree Article',
      slug: 'tree-article',
      contentId: fixture.articleId,
    }),
  } as never);
  const articleBody = await articleResponse.json();

  const listResponse = await GET({ cookies } as never);
  const updateResponse = await nodeRoute.PATCH({
    cookies,
    params: { id: articleBody.node.id },
    request: jsonRequest({
      title: 'Updated Tree Article',
      sortOrder: 5,
    }),
  } as never);
  const deleteFolderResponse = await nodeRoute.DELETE({
    cookies,
    params: { id: folderBody.node.id },
  } as never);
  const deleteArticleResponse = await nodeRoute.DELETE({
    cookies,
    params: { id: articleBody.node.id },
  } as never);
  const deleteEmptyFolderResponse = await nodeRoute.DELETE({
    cookies,
    params: { id: folderBody.node.id },
  } as never);

  assert.equal(folderResponse.status, 201);
  assert.equal(folderResponse.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(articleResponse.status, 201);
  assert.deepEqual((await listResponse.json()).tree, [
    {
      ...folderBody.node,
      children: [{ ...articleBody.node, children: [] }],
    },
  ]);
  assert.equal(updateResponse.status, 200);
  assert.equal((await updateResponse.json()).node.title, 'Updated Tree Article');
  assert.equal(deleteFolderResponse.status, 400);
  assert.deepEqual(await deleteFolderResponse.json(), {
    error: 'Cannot delete node with children',
  });
  assert.equal(deleteArticleResponse.status, 204);
  assert.equal(deleteEmptyFolderResponse.status, 204);
});
