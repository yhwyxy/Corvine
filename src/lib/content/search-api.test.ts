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

interface SearchFixture {
  token: string;
  publishedId: string;
  privateDraftId: string;
}

function cookiesWithSession(token?: string) {
  return {
    get(name: string) {
      return token && name === adminSessionCookieName ? { value: token } : undefined;
    },
  };
}

async function createSearchFixture(): Promise<SearchFixture> {
  if (searchFixture) {
    return searchFixture;
  }

  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-search-api-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);

  let contentId = 0;
  let revisionId = 0;
  const contentService = createContentService(database, {
    now: () => new Date('2026-07-04T16:00:00.000Z'),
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

  const draft = await contentService.createDraft({
    type: 'post',
    slug: 'phase-three-search',
    title: 'Published Search Title',
    excerpt: 'Public search excerpt.',
    readingMinutes: 2,
    tags: ['Search'],
    body: [{ type: 'paragraph', text: 'Published searchable body.' }],
  });
  await contentService.publishContent(draft.id);
  await contentService.updateDraft(draft.id, {
    title: 'Private Draft Search Title',
    excerpt: 'Draft-only excerpt.',
    body: [{ type: 'paragraph', text: 'Draft-only searchable body.' }],
  });

  const privateDraft = await contentService.createDraft({
    type: 'knowledge',
    slug: 'private-search-note',
    title: 'Private Search Note',
    excerpt: 'Private note excerpt.',
    readingMinutes: 1,
    tags: ['Private'],
    body: [{ type: 'paragraph', text: 'Private body.' }],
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

  searchFixture = {
    token: login.token,
    publishedId: draft.id,
    privateDraftId: privateDraft.id,
  };

  return searchFixture;
}

let searchFixture: SearchFixture | undefined;

test('public search index only exposes published listed snapshots', async () => {
  const fixture = await createSearchFixture();
  const route = await import('../../pages/search.json.ts');

  const response = await route.GET({} as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body.items, [
    {
      id: fixture.publishedId,
      type: 'post',
      title: 'Published Search Title',
      excerpt: 'Public search excerpt.',
      path: '/blog/phase-three-search/',
      tags: ['Search'],
    },
  ]);
  assert.equal(JSON.stringify(body).includes('Private Draft Search Title'), false);
  assert.equal(JSON.stringify(body).includes('Private Search Note'), false);
});

test('admin search requires a session and searches current draft state', async () => {
  const fixture = await createSearchFixture();
  const route = await import('../../pages/api/admin/search.ts');

  const rejected = await route.GET({
    cookies: cookiesWithSession(),
    url: new URL('http://localhost/api/admin/search?q=private'),
  } as never);
  assert.equal(rejected.status, 401);

  const response = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    url: new URL('http://localhost/api/admin/search?q=private'),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(
    body.items.map((item: { id: string; title: string }) => ({
      id: item.id,
      title: item.title,
    })),
    [
      {
        id: fixture.publishedId,
        title: 'Private Draft Search Title',
      },
      {
        id: fixture.privateDraftId,
        title: 'Private Search Note',
      },
    ],
  );
});
