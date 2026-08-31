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
import { createMediaService } from '../media/media-service.ts';
import type { MediaStorage, PutMediaObjectInput } from '../media/storage.ts';
import { createMediaVariantPublicPath } from '../media/variants.ts';

class MemoryExportStorage implements MediaStorage {
  readonly objects = new Map<string, Uint8Array>();

  async checkHealth(): Promise<void> {}

  async putObject(input: PutMediaObjectInput): Promise<void> {
    this.objects.set(input.key, input.body);
  }

  async getObject(key: string): Promise<Uint8Array> {
    const object = this.objects.get(key);

    if (!object) {
      throw new Error(`Missing object ${key}`);
    }

    return object;
  }
}

async function createExportFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  const idCounts = new Map<string, number>();
  const createId = (prefix: string) => {
    const next = (idCounts.get(prefix) ?? 0) + 1;
    idCounts.set(prefix, next);

    return next === 1 ? `${prefix}-fixed` : `${prefix}-fixed-${next}`;
  };

  return {
    database,
    contentService: createContentService(database, {
      now: () => new Date('2026-07-03T12:00:00.000Z'),
      createId,
    }),
    exportService: createContentExportService(database, {
      now: () => new Date('2026-07-04T08:00:00.000Z'),
    }),
    mediaService: createMediaService(database, new MemoryExportStorage(), {
      now: () => new Date('2026-07-04T08:00:00.000Z'),
      createId,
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

test('export service builds a site backup with markdown, json, and media manifests', async () => {
  const { contentService, database, exportService, mediaService } = await createExportFixture();

  const draft = await contentService.createDraft({
    type: 'post',
    slug: 'full-export',
    title: 'Full Export',
    excerpt: 'Full export excerpt.',
    readingMinutes: 3,
    tags: ['Export'],
    body: [{ type: 'paragraph', text: 'Published body.' }],
  });
  const published = await contentService.publishContent(draft.id);
  await database.db
    .update(schema.contentRevisions)
    .set({ contentMd: '# Full Export\n\nPublished markdown.' })
    .where(eq(schema.contentRevisions.id, published.publishedRevisionId));
  await contentService.updateDraft(draft.id, {
    title: 'Draft Export Title',
    body: [{ type: 'paragraph', text: 'Draft body.' }],
  });
  const media = await mediaService.createSourceAsset({
    filename: 'cover.png',
    contentType: 'image/png',
    body: new TextEncoder().encode('cover bytes'),
  });

  const backup = await exportService.exportSiteBackup();

  assert.deepEqual(
    backup.manifest.content.files.map((file) => file.path),
    [
      'backup/content.json',
      'content/post/full-export.md',
      'media/manifest.json',
    ],
  );
  assert.match(backup.markdownFiles[0]?.content ?? '', /title: "Draft Export Title"\n/);
  assert.match(backup.markdownFiles[0]?.content ?? '', /revision: revision-content-fixed-1-fixed\n/);
  assert.match(backup.markdownFiles[0]?.content ?? '', /\n---\n\nDraft body\.$/);
  assert.equal(backup.jsonBackup.path, 'backup/content.json');
  assert.equal(backup.jsonBackup.content.contentItems[0]?.title, 'Draft Export Title');
  assert.equal(backup.mediaManifest.path, 'media/manifest.json');
  assert.deepEqual(backup.mediaManifest.content.assets, [
    {
      id: media.id,
      filename: 'cover.png',
      contentType: 'image/png',
      byteSize: 11,
      sha256: media.sha256,
      sourceObjectKey: media.sourceObjectKey,
      attachmentPath: 'attachments/media-asset-fixed/source/cover.png',
      variants: [],
    },
  ]);
});

test('site backup exports a stable JSON contract for all content asset tables', async () => {
  const { contentService, database, exportService, mediaService } = await createExportFixture();

  const beta = await contentService.createDraft({
    type: 'post',
    slug: 'beta-export',
    title: 'Beta Export',
    excerpt: 'Beta excerpt.',
    readingMinutes: 2,
    tags: ['Beta'],
    body: [{ type: 'paragraph', text: 'Beta body.' }],
  });
  const alpha = await contentService.createDraft({
    type: 'post',
    slug: 'alpha-export',
    title: 'Alpha Export',
    excerpt: 'Alpha excerpt.',
    readingMinutes: 1,
    tags: ['Alpha'],
    body: [{ type: 'paragraph', text: 'Alpha body.' }],
  });
  const alphaPublished = await contentService.publishContent(alpha.id);
  await mediaService.createSourceAsset({
    filename: 'zeta.png',
    contentType: 'image/png',
    body: new TextEncoder().encode('zeta'),
  });
  await mediaService.createSourceAsset({
    filename: 'alpha.png',
    contentType: 'image/png',
    body: new TextEncoder().encode('alpha'),
  });
  await database.db.insert(schema.contentRedirects).values({
    id: 'redirect-z',
    contentId: beta.id,
    fromPath: '/old-z',
    toPath: '/new-z',
    status: 301,
    createdAt: '2026-07-03T12:00:00.000Z',
  });
  await database.db.insert(schema.contentShares).values({
    id: 'share-z',
    contentId: beta.id,
    shareCode: 'share-z',
    enabled: true,
    listed: false,
    passwordProtected: true,
    passwordHash: 'secret-password-hash',
    expiresAt: null,
    revokedAt: null,
    createdAt: '2026-07-03T12:00:00.000Z',
    updatedAt: '2026-07-03T12:00:00.000Z',
  });
  await database.db.insert(schema.knowledgeNodes).values({
    id: 'node-z',
    parentId: null,
    type: 'article',
    title: 'Node Z',
    slug: 'node-z',
    sortOrder: 0,
    contentId: alpha.id,
    createdAt: '2026-07-03T12:00:00.000Z',
    updatedAt: '2026-07-03T12:00:00.000Z',
  });
  await database.db.insert(schema.contentAnalysis).values({
    id: 'analysis-z',
    contentId: alpha.id,
    kind: 'summary',
    sourceHash: 'hash-z',
    resultJson: '{"summary":"Alpha"}',
    generatedAt: '2026-07-03T12:00:00.000Z',
    createdAt: '2026-07-03T12:00:00.000Z',
    updatedAt: '2026-07-03T12:00:00.000Z',
  });
  await database.db.insert(schema.publicTagIndex).values({
    id: 'tag-z',
    tagSlug: 'alpha',
    tagName: 'Alpha',
    contentId: alpha.id,
    contentType: 'post',
    contentSlug: 'alpha-export',
    publishedRevisionId: alphaPublished.publishedRevisionId,
    publishedAt: alphaPublished.publishedAt,
  });

  const backup = await exportService.exportSiteBackup();

  assert.equal(backup.jsonBackup.content.schemaVersion, 1);
  assert.equal(backup.jsonBackup.content.exportedAt, '2026-07-04T08:00:00.000Z');
  assert.deepEqual(Object.keys(backup.jsonBackup.content.tables), [
    'contentAnalysis',
    'contentItems',
    'contentRedirects',
    'contentRevisions',
    'contentShares',
    'knowledgeNodes',
    'mediaAssets',
    'mediaVariants',
    'publicTagIndex',
  ]);
  assert.deepEqual(backup.jsonBackup.content.rowCounts, {
    contentAnalysis: 1,
    contentItems: 2,
    contentRedirects: 1,
    contentRevisions: 1,
    contentShares: 1,
    knowledgeNodes: 1,
    mediaAssets: 2,
    mediaVariants: 0,
    publicTagIndex: 2,
  });
  assert.deepEqual(
    backup.jsonBackup.content.tables.contentItems.map((row) => row.id),
    ['content-fixed', 'content-fixed-2'],
  );
  assert.deepEqual(
    backup.jsonBackup.content.tables.mediaAssets.map((row) => row.filename),
    ['alpha.png', 'zeta.png'],
  );
  assert.equal('passwordHash' in backup.jsonBackup.content.tables.contentShares[0], false);
  assert.equal(JSON.stringify(backup.jsonBackup.content).includes('secret-password-hash'), false);
  assert.equal(JSON.stringify(backup.jsonBackup.content).includes('token_hash'), false);
  assert.equal(JSON.stringify(backup.jsonBackup.content).includes('password_hash'), false);
});

test('site backup exports every migratable content item as markdown with frontmatter', async () => {
  const { contentService, database, exportService } = await createExportFixture();

  const draft = await contentService.createDraft({
    type: 'post',
    slug: 'draft-note',
    title: 'Draft Note',
    excerpt: 'Draft excerpt.',
    readingMinutes: 1,
    tags: ['draft'],
    body: [{ type: 'paragraph', text: 'Draft body.' }],
  });
  const privateContent = await contentService.createDraft({
    type: 'knowledge',
    slug: 'private-note',
    title: 'Private Note',
    excerpt: 'Private excerpt.',
    readingMinutes: 2,
    tags: ['private'],
    body: [{ type: 'paragraph', text: 'Private body.' }],
  });
  const publicContent = await contentService.createDraft({
    type: 'dynamic',
    slug: 'public-note',
    title: 'Public Note',
    excerpt: 'Public excerpt.',
    readingMinutes: 3,
    tags: ['public'],
    body: [{ type: 'paragraph', text: 'Public body.' }],
  });
  const published = await contentService.publishContent(publicContent.id);
  await database.db
    .update(schema.contentItems)
    .set({ visibility: 'unlisted', listed: false })
    .where(eq(schema.contentItems.id, publicContent.id));

  const backup = await exportService.exportSiteBackup();

  assert.deepEqual(
    backup.markdownFiles.map((file) => file.path),
    [
      'content/dynamic/public-note.md',
      'content/knowledge/private-note.md',
      'content/post/draft-note.md',
    ],
  );
  assert.match(backup.markdownFiles[0]?.content ?? '', /^---\n/);
  assert.match(backup.markdownFiles[0]?.content ?? '', /id: content-fixed-3\n/);
  assert.match(backup.markdownFiles[0]?.content ?? '', /type: dynamic\n/);
  assert.match(backup.markdownFiles[0]?.content ?? '', /status: published\n/);
  assert.match(backup.markdownFiles[0]?.content ?? '', /visibility: unlisted\n/);
  assert.match(backup.markdownFiles[0]?.content ?? '', /listed: false\n/);
  assert.match(
    backup.markdownFiles[0]?.content ?? '',
    new RegExp(`revision: ${published.publishedRevisionId}\\n`),
  );
  assert.match(backup.markdownFiles[0]?.content ?? '', /tags:\n  - public\n/);
  assert.match(backup.markdownFiles[0]?.content ?? '', /createdAt: 2026-07-03T12:00:00.000Z\n/);
  assert.match(backup.markdownFiles[0]?.content ?? '', /updatedAt: 2026-07-03T12:00:00.000Z\n/);
  assert.match(backup.markdownFiles[0]?.content ?? '', /publishedAt: 2026-07-03T12:00:00.000Z\n/);
  assert.match(backup.markdownFiles[0]?.content ?? '', /\n---\n\nPublic body\.$/);
  assert.match(backup.markdownFiles[1]?.content ?? '', /visibility: private\n/);
  assert.match(backup.markdownFiles[2]?.content ?? '', /status: draft\n/);
  assert.match(backup.markdownFiles[2]?.content ?? '', /publishedAt: null\n/);
  assert.equal(draft.status, 'draft');
  assert.equal(privateContent.visibility, 'private');
});

test('site backup rewrites media references to relative attachment paths', async () => {
  const { contentService, exportService, mediaService } = await createExportFixture();
  const media = await mediaService.createSourceAsset({
    filename: 'Cover Image.png',
    contentType: 'image/png',
    body: new TextEncoder().encode('cover bytes'),
  });
  const variant = await mediaService.createPublicVariant({
    assetId: media.id,
    variantKey: 'article-1200w',
    width: 1200,
    height: 800,
  });
  const mediaUrl = createMediaVariantPublicPath(media.id, variant.variantKey);

  await contentService.createDraft({
    type: 'post',
    slug: 'media-note',
    title: 'Media Note',
    excerpt: 'Media excerpt.',
    readingMinutes: 1,
    tags: ['media'],
    body: [{ type: 'image', url: mediaUrl, alt: 'Cover' }],
  });

  const backup = await exportService.exportSiteBackup();

  assert.match(
    backup.markdownFiles[0]?.content ?? '',
    /!\[Cover\]\(\.\.\/\.\.\/attachments\/media-asset-fixed\/article-1200w.png\)/,
  );
  assert.deepEqual(backup.mediaManifest.content.assets, [
    {
      id: media.id,
      filename: 'Cover Image.png',
      contentType: 'image/png',
      byteSize: 11,
      sha256: media.sha256,
      sourceObjectKey: media.sourceObjectKey,
      attachmentPath: 'attachments/media-asset-fixed/source/Cover%20Image.png',
      variants: [
        {
          id: variant.id,
          variantKey: 'article-1200w',
          objectKey: variant.objectKey,
          contentType: 'image/png',
          byteSize: 11,
          width: 1200,
          height: 800,
          attachmentPath: 'attachments/media-asset-fixed/article-1200w.png',
        },
      ],
    },
  ]);
});
