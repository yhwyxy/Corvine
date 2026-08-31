import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import { createContentService } from './content-service.ts';
import { resolveCompiledSiteUrl } from './feed.ts';

test('compiled site URL takes precedence over a different runtime environment', () => {
  assert.equal(
    resolveCompiledSiteUrl('https://build.example.test', {
      CORVINE_SITE_URL: 'https://runtime.example.test',
    }),
    'https://build.example.test',
  );
});

async function createFeedFixture() {
  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-feed-api-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.CORVINE_SITE_URL = 'https://example.test';
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);

  let contentId = 0;
  let revisionId = 0;
  const contentService = createContentService(database, {
    now: () => new Date('2026-07-04T17:00:00.000Z'),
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
    slug: 'rss-sitemap-post',
    title: 'Published Feed Title',
    excerpt: 'Published feed excerpt.',
    readingMinutes: 2,
    tags: ['Feed'],
    body: [{ type: 'paragraph', text: 'Published feed body.' }],
  });
  await contentService.publishContent(draft.id);
  await contentService.updateDraft(draft.id, {
    title: 'Draft Feed Title',
    excerpt: 'Draft feed excerpt.',
  });
  await contentService.createDraft({
    type: 'dynamic',
    slug: 'private-feed-draft',
    title: 'Private Feed Draft',
    excerpt: 'Private draft.',
    readingMinutes: 1,
    tags: [],
    body: [{ type: 'paragraph', text: 'Private.' }],
  });
}

test('rss feed contains only public published snapshots', async () => {
  await createFeedFixture();
  const route = await import('../../pages/rss.xml.ts');

  const response = await route.GET({} as never);
  const xml = await response.text();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/rss+xml; charset=utf-8');
  assert.match(xml, /<title>Corvine<\/title>/);
  assert.match(xml, /Published Feed Title/);
  assert.match(xml, /https:\/\/example.test\/blog\/rss-sitemap-post\//);
  assert.equal(xml.includes('Draft Feed Title'), false);
  assert.equal(xml.includes('Private Feed Draft'), false);
});

test('sitemap contains only public published content URLs', async () => {
  await createFeedFixture();
  const route = await import('../../pages/sitemap.xml.ts');

  const response = await route.GET({} as never);
  const xml = await response.text();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/xml; charset=utf-8');
  assert.match(xml, /<loc>https:\/\/example.test\/blog\/rss-sitemap-post\/<\/loc>/);
  assert.equal(xml.includes('private-feed-draft'), false);
});
