import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import {
  createContentDatabase,
  migrateContentDatabase,
  seedContentDatabase,
} from './client.ts';
import * as schema from './schema.ts';
import { createContentRepository } from './content-repository.ts';

async function createSeededRepository() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  await seedContentDatabase(database);
  return createContentRepository(database);
}

test('content repository lists only public indexable content from libsql', async () => {
  const repository = await createSeededRepository();

  const listed = await repository.listContent();
  const slugs = listed.map((item) => item.slug);

  assert.deepEqual(slugs, [
    'edge-cache-journal',
    'durable-slugs',
    'rain-note',
  ]);
  assert.ok(listed.every((item) => item.status === 'published'));
  assert.ok(listed.every((item) => item.visibility === 'public'));
  assert.ok(listed.every((item) => item.listed));
});

test('content repository resolves public detail pages and hides drafts', async () => {
  const repository = await createSeededRepository();

  const publicPost = await repository.getContentByTypeAndSlug(
    'post',
    'edge-cache-journal',
  );
  const draft = await repository.getContentByTypeAndSlug('post', 'private-draft');

  assert.equal(publicPost?.title, '边缘缓存里的写作节奏');
  assert.equal(draft, undefined);
});

test('content repository resolves active share codes without indexing unlisted content', async () => {
  const repository = await createSeededRepository();

  const shared = await repository.getContentByShareCode('field-note-7gk2');
  const expired = await repository.getContentByShareCode('expired-field-note');
  const indexedKnowledge = await repository.getStaticContentPaths('knowledge');

  assert.equal(shared?.slug, 'field-note-share');
  assert.equal(expired, undefined);
  assert.deepEqual(indexedKnowledge.map((path) => path.params.slug), [
    'durable-slugs',
  ]);
});

test('content repository hides active share codes for archived content', async () => {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  await seedContentDatabase(database);
  await database.db
    .update(schema.contentItems)
    .set({ status: 'archived', visibility: 'private', listed: false })
    .where(eq(schema.contentItems.id, 'kb-unlisted-field-note'));

  const repository = createContentRepository(database);

  assert.equal(await repository.getContentByShareCode('field-note-7gk2'), undefined);
});

test('content repository lists public tags and resolves public content by tag snapshot', async () => {
  const repository = await createSeededRepository();

  const tags = await repository.listPublicTags();
  const shared = await repository.listContentByTag('分享');

  assert.ok(tags.some((tag) => tag.slug === '缓存' && tag.name === '缓存'));
  assert.deepEqual(shared.map((content) => content.slug), []);
});

test('content database migration backfills public tag index for existing public content', async () => {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  await database.db.insert(schema.contentItems).values({
    id: 'existing-public-content',
    type: 'post',
    slug: 'existing-public-content',
    title: 'Existing Public Content',
    status: 'published',
    visibility: 'public',
    listed: true,
    publishedAt: '2026-07-04T00:00:00.000Z',
    updatedAt: '2026-07-04T00:00:00.000Z',
    createdAt: '2026-07-04T00:00:00.000Z',
    excerpt: 'Existing rows need a public tag index during migration.',
    readingMinutes: 2,
    tagsJson: JSON.stringify(['Migrated Tag']),
    bodyJson: JSON.stringify([{ type: 'paragraph', text: 'Existing content.' }]),
  });

  await migrateContentDatabase(database);

  const repository = createContentRepository(database);
  const tagged = await repository.listContentByTag('migrated-tag');

  assert.deepEqual(tagged.map((content) => content.slug), ['existing-public-content']);
});
