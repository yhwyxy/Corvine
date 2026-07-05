import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import { createContentService } from './content-service.ts';
import { createTagService } from './tag-service.ts';

async function createMigratedTestDatabase() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  return database;
}

test('tag service stores durable public and internal tags', async () => {
  const database = await createMigratedTestDatabase();
  const tags = createTagService(database);

  await tags.upsertTag({ name: 'Architecture', visibility: 'public' });
  await tags.upsertTag({ name: 'Draft Workflow', visibility: 'internal' });

  assert.deepEqual(await tags.listTags({ visibility: 'public' }), [
    {
      name: 'Architecture',
      slug: 'architecture',
      visibility: 'public',
      contentCount: 0,
    },
  ]);
  assert.deepEqual(await tags.listTags({ visibility: 'internal' }), [
    {
      name: 'Draft Workflow',
      slug: 'draft-workflow',
      visibility: 'internal',
      contentCount: 0,
    },
  ]);
});

test('tag service filters tags by visibility and search query', async () => {
  const database = await createMigratedTestDatabase();
  const tags = createTagService(database);

  await tags.upsertTag({ name: 'Architecture', visibility: 'public' });
  await tags.upsertTag({ name: 'Draft Workflow', visibility: 'internal' });
  await tags.upsertTag({ name: 'Daily Notes', visibility: 'public' });

  assert.deepEqual(await tags.listTags({ visibility: 'all', query: 'draft' }), [
    {
      name: 'Draft Workflow',
      slug: 'draft-workflow',
      visibility: 'internal',
      contentCount: 0,
    },
  ]);
  assert.deepEqual(await tags.listTags({ visibility: 'public', query: 'notes' }), [
    {
      name: 'Daily Notes',
      slug: 'daily-notes',
      visibility: 'public',
      contentCount: 0,
    },
  ]);
});

test('tag service renames tags without breaking content assignments', async () => {
  const database = await createMigratedTestDatabase();
  const tags = createTagService(database);
  const contentService = createContentService(database, {
    now: () => new Date('2026-07-05T09:00:00.000Z'),
    createId: (prefix) => `${prefix}-tag-rename`,
  });
  const draft = await contentService.createDraft({
    type: 'post',
    slug: 'tagged-draft',
    title: 'Tagged Draft',
    excerpt: 'Tag relation should survive rename.',
    readingMinutes: 2,
    tags: ['Architecture'],
    body: [{ type: 'paragraph', text: 'Body.' }],
  });
  await tags.assignContentTags(draft.id, ['Architecture']);

  const renamed = await tags.updateTag('architecture', {
    name: 'System Architecture',
    visibility: 'internal',
  });

  assert.deepEqual(renamed, {
    name: 'System Architecture',
    slug: 'system-architecture',
    visibility: 'internal',
    contentCount: 1,
  });
  assert.deepEqual(await tags.listTags({ visibility: 'all' }), [
    {
      name: 'System Architecture',
      slug: 'system-architecture',
      visibility: 'internal',
      contentCount: 1,
    },
  ]);
});

test('tag service previews and deletes tags with content count confirmation', async () => {
  const database = await createMigratedTestDatabase();
  const tags = createTagService(database);
  const contentService = createContentService(database, {
    now: () => new Date('2026-07-05T09:30:00.000Z'),
    createId: (prefix) => `${prefix}-tag-delete`,
  });
  const draft = await contentService.createDraft({
    type: 'dynamic',
    slug: 'tagged-dynamic',
    title: 'Tagged Dynamic',
    excerpt: 'Delete preview counts assigned content.',
    readingMinutes: 1,
    tags: ['Cleanup'],
    body: [{ type: 'paragraph', text: 'Body.' }],
  });
  await tags.assignContentTags(draft.id, ['Cleanup']);

  assert.deepEqual(await tags.previewDeleteTag('cleanup'), {
    name: 'Cleanup',
    slug: 'cleanup',
    visibility: 'public',
    contentCount: 1,
    requiresConfirmation: true,
  });
  await assert.rejects(
    () => tags.deleteTag('cleanup', { expectedContentCount: 0 }),
    /Tag delete count changed/,
  );

  const deleted = await tags.deleteTag('cleanup', { expectedContentCount: 1 });

  assert.deepEqual(deleted, {
    name: 'Cleanup',
    slug: 'cleanup',
    visibility: 'public',
    contentCount: 1,
    requiresConfirmation: true,
  });
  assert.deepEqual(await tags.listTags({ visibility: 'all' }), []);
});
