import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createContentService } from './content-service.ts';
import { createContentExportService } from './export-service.ts';

async function createExportFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  return {
    database,
    contentService: createContentService(database, {
      now: () => new Date('2026-07-03T12:00:00.000Z'),
      createId: (prefix) => `${prefix}-fixed`,
    }),
    exportService: createContentExportService(database, {
      now: () => new Date('2026-07-04T08:00:00.000Z'),
    }),
  };
}

test('export service packages the published markdown snapshot with stable paths and metadata', async () => {
  const { contentService, database, exportService } = await createExportFixture();

  const draft = await contentService.createDraft({
    type: 'post',
    slug: 'portable-snapshot',
    title: 'Portable Snapshot',
    excerpt: 'Exportable content.',
    readingMinutes: 5,
    tags: ['Export', 'Markdown'],
    body: [{ type: 'paragraph', text: 'Published body.' }],
  });
  const published = await contentService.publishContent(draft.id);
  const storedMarkdown = '# Stored Markdown\n\nThis comes from content_md.';

  await database.db
    .update(schema.contentRevisions)
    .set({ contentMd: storedMarkdown })
    .where(eq(schema.contentRevisions.id, published.publishedRevisionId));
  await contentService.updateDraft(draft.id, {
    title: 'Private Draft Edit',
    tags: ['Draft Only'],
    body: [{ type: 'paragraph', text: 'Private body edit.' }],
  });

  const exported = await exportService.exportPublishedContentPackage(draft.id);

  assert.equal(exported?.manifest.path, 'manifest.json');
  assert.deepEqual(exported?.manifest.content, {
    schemaVersion: 1,
    exportedAt: '2026-07-04T08:00:00.000Z',
    contentId: draft.id,
    revisionId: published.publishedRevisionId,
    files: [
      {
        role: 'markdown',
        path: 'content/post/portable-snapshot.md',
        mediaType: 'text/markdown; charset=utf-8',
      },
      {
        role: 'metadata',
        path: 'content/post/portable-snapshot.meta.json',
        mediaType: 'application/json',
      },
    ],
  });
  assert.deepEqual(exported?.metadata, {
    path: 'content/post/portable-snapshot.meta.json',
    mediaType: 'application/json',
    content: {
      id: draft.id,
      type: 'post',
      slug: 'portable-snapshot',
      title: 'Portable Snapshot',
      tags: ['Export', 'Markdown'],
      publishedAt: '2026-07-03T12:00:00.000Z',
      revisionId: published.publishedRevisionId,
    },
  });
  assert.deepEqual(exported?.markdown, {
    path: 'content/post/portable-snapshot.md',
    mediaType: 'text/markdown; charset=utf-8',
    content: storedMarkdown,
  });
});

test('export service returns undefined for draft content', async () => {
  const { contentService, exportService } = await createExportFixture();

  const draft = await contentService.createDraft({
    type: 'knowledge',
    slug: 'draft-only',
    title: 'Draft Only',
    excerpt: 'Drafts are not exportable.',
    readingMinutes: 2,
    tags: ['draft'],
    body: [{ type: 'paragraph', text: 'Draft body.' }],
  });

  assert.equal(await exportService.exportPublishedContentPackage(draft.id), undefined);
});

test('export service returns undefined when the published revision row is missing', async () => {
  const { contentService, database, exportService } = await createExportFixture();

  const draft = await contentService.createDraft({
    type: 'post',
    slug: 'missing-revision',
    title: 'Missing Revision',
    excerpt: 'A published item with a broken revision pointer.',
    readingMinutes: 1,
    tags: ['export'],
    body: [{ type: 'paragraph', text: 'Published body.' }],
  });
  await contentService.publishContent(draft.id);
  await database.db
    .update(schema.contentItems)
    .set({ publishedRevisionId: 'revision-missing' })
    .where(eq(schema.contentItems.id, draft.id));

  assert.equal(await exportService.exportPublishedContentPackage(draft.id), undefined);
});
