import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import * as schema from '../db/schema.ts';
import type { MediaStorage, PutMediaObjectInput } from '../media/storage.ts';
import type { MediaManifest, SiteJsonBackup } from './export-service.ts';
import { createContentImportService } from './import-service.ts';

class MemoryRestoreStorage implements MediaStorage {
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

async function createImportFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  return {
    database,
    importService: createContentImportService(database),
  };
}

function createBackup(overrides: Partial<SiteJsonBackup> = {}): SiteJsonBackup {
  const contentItem = {
    id: 'content-import-1',
    type: 'post',
    slug: 'imported-post',
    title: 'Imported Post',
    subtitle: null,
    status: 'published',
    visibility: 'public',
    listed: true,
    publishedRevisionId: 'revision-import-1',
    publishedAt: '2026-07-01T10:00:00.000Z',
    updatedAt: '2026-07-01T10:00:00.000Z',
    createdAt: '2026-07-01T10:00:00.000Z',
    excerpt: 'Imported excerpt.',
    readingMinutes: 3,
    tagsJson: '["import"]',
    bodyJson: '[{"type":"paragraph","text":"Imported body."}]',
    category: null,
    series: null,
    location: null,
  } satisfies typeof schema.contentItems.$inferSelect;
  const contentRevision = {
    id: 'revision-import-1',
    contentId: 'content-import-1',
    revisionNo: 1,
    slug: 'imported-post',
    title: 'Imported Post',
    contentMd: 'Imported body.',
    bodyJson: contentItem.bodyJson,
    excerpt: 'Imported excerpt.',
    readingMinutes: 3,
    tagsJson: '["import"]',
    reason: 'publish',
    contentHash: 'e'.repeat(64),
    createdAt: '2026-07-01T10:00:00.000Z',
  } satisfies typeof schema.contentRevisions.$inferSelect;
  const tables = {
    contentAnalysis: [],
    contentItems: [contentItem],
    contentRedirects: [],
    contentRevisions: [contentRevision],
    contentShares: [],
    knowledgeNodes: [],
    mediaAssets: [],
    mediaVariants: [],
    publicTagIndex: [],
  };

  return {
    schemaVersion: 1,
    exportedAt: '2026-07-04T08:00:00.000Z',
    rowCounts: {
      contentAnalysis: 0,
      contentItems: 1,
      contentRedirects: 0,
      contentRevisions: 1,
      contentShares: 0,
      knowledgeNodes: 0,
      mediaAssets: 0,
      mediaVariants: 0,
      publicTagIndex: 0,
    },
    tables,
    contentItems: tables.contentItems,
    contentRevisions: tables.contentRevisions,
    contentRedirects: tables.contentRedirects,
    contentShares: tables.contentShares,
    knowledgeNodes: tables.knowledgeNodes,
    ...overrides,
  };
}

function createMediaManifest(overrides: Partial<MediaManifest> = {}): MediaManifest {
  return {
    assets: [
      {
        id: 'media-import-1',
        filename: 'cover.png',
        contentType: 'image/png',
        byteSize: 11,
        sha256: 'sha-import',
        sourceObjectKey: 'sources/cover.png',
        attachmentPath: 'attachments/media-import-1/source/cover.png',
        variants: [
          {
            id: 'variant-import-1',
            variantKey: 'article-1200w',
            objectKey: 'variants/cover-1200.png',
            contentType: 'image/png',
            byteSize: 11,
            width: 1200,
            height: 800,
            attachmentPath: 'attachments/media-import-1/article-1200w.png',
          },
        ],
      },
    ],
    ...overrides,
  };
}

function sha256Hex(body: Uint8Array): string {
  return createHash('sha256').update(body).digest('hex');
}

async function writeAttachment(root: string, path: string, body: Uint8Array): Promise<void> {
  const fullPath = join(root, path);
  await mkdir(join(fullPath, '..'), { recursive: true });
  await writeFile(fullPath, body);
}

test('content import dry run creates a stable plan for a valid backup', async () => {
  const { importService } = await createImportFixture();

  const plan = await importService.planJsonBackupImport(createBackup());

  assert.deepEqual(plan.counts, {
    create: 1,
    update: 0,
    skip: 0,
    conflict: 0,
  });
  assert.deepEqual(plan.items, [
    {
      action: 'create',
      contentId: 'content-import-1',
      contentType: 'post',
      slug: 'imported-post',
      reason: 'content does not exist locally',
    },
  ]);
});

test('content import dry run skips existing identical content without writing', async () => {
  const { database, importService } = await createImportFixture();
  const backup = createBackup();

  await database.db.insert(schema.contentItems).values(backup.tables.contentItems[0]);
  await database.db.insert(schema.contentRevisions).values(backup.tables.contentRevisions[0]);

  const plan = await importService.planJsonBackupImport(backup);
  const rowsAfterDryRun = await database.db.select().from(schema.contentItems);

  assert.deepEqual(plan.counts, {
    create: 0,
    update: 0,
    skip: 1,
    conflict: 0,
  });
  assert.deepEqual(plan.items, [
    {
      action: 'skip',
      contentId: 'content-import-1',
      contentType: 'post',
      slug: 'imported-post',
      reason: 'local content and revisions already match backup',
    },
  ]);
  assert.equal(rowsAfterDryRun.length, 1);
});

test('content import dry run reports id and slug conflicts', async () => {
  const { database, importService } = await createImportFixture();
  const backup = createBackup();

  await database.db.insert(schema.contentItems).values({
    ...backup.tables.contentItems[0],
    title: 'Different Local Title',
    slug: 'local-existing-id',
  });
  await database.db.insert(schema.contentItems).values({
    ...backup.tables.contentItems[0],
    id: 'content-local-slug-conflict',
  });

  const plan = await importService.planJsonBackupImport(backup);

  assert.deepEqual(plan.counts, {
    create: 0,
    update: 0,
    skip: 0,
    conflict: 1,
  });
  assert.deepEqual(plan.items, [
    {
      action: 'conflict',
      contentId: 'content-import-1',
      contentType: 'post',
      slug: 'imported-post',
      reason: 'content id exists with different data; slug is already used by content-local-slug-conflict',
    },
  ]);
});

test('content import dry run rejects unsupported and invalid backups', async () => {
  const { importService } = await createImportFixture();
  const duplicate = createBackup();
  duplicate.tables.contentItems = [
    duplicate.tables.contentItems[0],
    { ...duplicate.tables.contentItems[0] },
  ];

  await assert.rejects(
    importService.planJsonBackupImport(
      { ...createBackup(), schemaVersion: 99 } as unknown as ReturnType<typeof createBackup>,
    ),
    /Unsupported backup schemaVersion: 99/,
  );
  await assert.rejects(
    importService.planJsonBackupImport(duplicate),
    /Duplicate content id in backup: content-import-1/,
  );
  await assert.rejects(
    importService.planJsonBackupImport({
      ...createBackup(),
      tables: {
        ...createBackup().tables,
        contentItems: [{ ...createBackup().tables.contentItems[0], bodyJson: '' }],
      },
    }),
    /content-import-1 is missing content body/,
  );
  await assert.rejects(
    importService.planJsonBackupImport({
      ...createBackup(),
      tables: {
        ...createBackup().tables,
        contentRevisions: [],
      },
    }),
    /content-import-1 is missing revision revision-import-1/,
  );
});

test('media import dry run reuses an existing object with the same key and hash', async () => {
  const { database, importService } = await createImportFixture();

  await database.db.insert(schema.mediaAssets).values({
    id: 'media-local-1',
    sourceObjectKey: 'sources/cover.png',
    filename: 'local-cover.png',
    contentType: 'image/png',
    byteSize: 11,
    sha256: 'sha-import',
    width: null,
    height: null,
    altText: null,
    createdAt: '2026-07-01T10:00:00.000Z',
    updatedAt: '2026-07-01T10:00:00.000Z',
  });

  const plan = await importService.planMediaManifestImport(createMediaManifest());

  assert.deepEqual(plan.counts, {
    create: 0,
    reuse: 1,
    conflict: 0,
  });
  assert.deepEqual(plan.assets, [
    {
      action: 'reuse',
      assetId: 'media-import-1',
      sourceObjectKey: 'sources/cover.png',
      reason: 'source object key and sha256 already exist locally',
      localAssetId: 'media-local-1',
    },
  ]);
});

test('media import dry run reports same key with a different hash as conflict', async () => {
  const { database, importService } = await createImportFixture();

  await database.db.insert(schema.mediaAssets).values({
    id: 'media-local-1',
    sourceObjectKey: 'sources/cover.png',
    filename: 'local-cover.png',
    contentType: 'image/png',
    byteSize: 11,
    sha256: 'sha-local-different',
    width: null,
    height: null,
    altText: null,
    createdAt: '2026-07-01T10:00:00.000Z',
    updatedAt: '2026-07-01T10:00:00.000Z',
  });

  const plan = await importService.planMediaManifestImport(createMediaManifest());

  assert.deepEqual(plan.counts, {
    create: 0,
    reuse: 0,
    conflict: 1,
  });
  assert.deepEqual(plan.assets, [
    {
      action: 'conflict',
      assetId: 'media-import-1',
      sourceObjectKey: 'sources/cover.png',
      reason: 'source object key exists locally with a different sha256',
      localAssetId: 'media-local-1',
      plannedAssetId: 'media-import-1-import',
      plannedSourceObjectKey: 'imports/media-import-1/source/cover.png',
      plannedVariantObjectKeys: [
        {
          variantKey: 'article-1200w',
          objectKey: 'imports/media-import-1/variants/article-1200w.png',
        },
      ],
    },
  ]);
});

test('media import dry run rejects manifests missing required fields', async () => {
  const { importService } = await createImportFixture();
  const manifest = createMediaManifest({
    assets: [
      {
        ...createMediaManifest().assets[0],
        sourceObjectKey: '',
      },
    ],
  });

  await assert.rejects(
    importService.planMediaManifestImport(manifest),
    /media-import-1 is missing sourceObjectKey/,
  );
});

test('media import dry run creates stable markdown rewrite plans from manifest paths', async () => {
  const { importService } = await createImportFixture();

  const plan = await importService.planMediaManifestImport(createMediaManifest(), {
    markdownFiles: [
      {
        path: 'content/post/zeta.md',
        content: '![Cover](../../attachments/media-import-1/article-1200w.png)',
      },
      {
        path: 'content/post/alpha.md',
        content: '![Cover](../../attachments/media-import-1/article-1200w.png)',
      },
    ],
  });

  assert.deepEqual(plan.markdownRewrites, [
    {
      path: 'content/post/alpha.md',
      replacements: [
        {
          from: '../../attachments/media-import-1/article-1200w.png',
          to: '/media/media-import-1/article-1200w',
        },
      ],
    },
    {
      path: 'content/post/zeta.md',
      replacements: [
        {
          from: '../../attachments/media-import-1/article-1200w.png',
          to: '/media/media-import-1/article-1200w',
        },
      ],
    },
  ]);
});

test('media restore apply writes attachment objects and metadata after a clean dry run', async () => {
  const { database, importService } = await createImportFixture();
  const attachmentsRoot = await mkdtemp(join(tmpdir(), 'corvine-media-restore-'));
  const storage = new MemoryRestoreStorage();
  const sourceBody = new TextEncoder().encode('source bytes');
  const variantBody = new TextEncoder().encode('variant bytes');
  const manifest = createMediaManifest({
    assets: [
      {
        ...createMediaManifest().assets[0],
        byteSize: sourceBody.byteLength,
        sha256: sha256Hex(sourceBody),
        sourceObjectKey: 'private/media/sources/imported/cover.png',
        attachmentPath: 'attachments/media-import-1/source/cover.png',
        variants: [
          {
            ...createMediaManifest().assets[0].variants[0],
            byteSize: variantBody.byteLength,
            objectKey: 'public/media/variants/media-import-1/article.webp',
            contentType: 'image/webp',
            attachmentPath: 'attachments/media-import-1/article.webp',
          },
        ],
      },
    ],
  });
  await writeAttachment(attachmentsRoot, 'attachments/media-import-1/source/cover.png', sourceBody);
  await writeAttachment(attachmentsRoot, 'attachments/media-import-1/article.webp', variantBody);

  const result = await importService.applyMediaManifestRestore(manifest, {
    confirmLocalRestore: true,
    databaseUrl: 'file::memory:',
    attachmentsRoot,
    mediaStorage: storage,
  });
  const mediaRows = await database.db.select().from(schema.mediaAssets);
  const variantRows = await database.db.select().from(schema.mediaVariants);

  assert.deepEqual(result.counts, {
    createdMediaAssets: 1,
    createdMediaVariants: 1,
    reusedMediaAssets: 0,
  });
  assert.deepEqual(await storage.getObject('private/media/sources/imported/cover.png'), sourceBody);
  assert.deepEqual(await storage.getObject('public/media/variants/media-import-1/article.webp'), variantBody);
  assert.equal(mediaRows[0]?.id, 'media-import-1');
  assert.equal(variantRows[0]?.id, 'variant-import-1');
});

test('media restore apply reports missing local attachments without writing metadata', async () => {
  const { database, importService } = await createImportFixture();
  const attachmentsRoot = await mkdtemp(join(tmpdir(), 'corvine-media-restore-missing-'));
  const storage = new MemoryRestoreStorage();
  const sourceBody = new TextEncoder().encode('source bytes');
  const manifest = createMediaManifest({
    assets: [
      {
        ...createMediaManifest().assets[0],
        byteSize: sourceBody.byteLength,
        sha256: sha256Hex(sourceBody),
      },
    ],
  });

  await assert.rejects(
    importService.applyMediaManifestRestore(manifest, {
      confirmLocalRestore: true,
      databaseUrl: 'file::memory:',
      attachmentsRoot,
      mediaStorage: storage,
    }),
    /Missing media attachment/,
  );

  assert.deepEqual(await database.db.select().from(schema.mediaAssets), []);
  assert.equal(storage.objects.size, 0);
});

test('media restore apply refuses same key with different hash before overwriting objects', async () => {
  const { database, importService } = await createImportFixture();
  const attachmentsRoot = await mkdtemp(join(tmpdir(), 'corvine-media-restore-conflict-'));
  const storage = new MemoryRestoreStorage();
  const existingBody = new TextEncoder().encode('existing source');
  const importBody = new TextEncoder().encode('different source');
  const manifest = createMediaManifest({
    assets: [
      {
        ...createMediaManifest().assets[0],
        byteSize: importBody.byteLength,
        sha256: sha256Hex(importBody),
      },
    ],
  });
  await database.db.insert(schema.mediaAssets).values({
    id: 'media-local-1',
    sourceObjectKey: 'sources/cover.png',
    filename: 'local-cover.png',
    contentType: 'image/png',
    byteSize: existingBody.byteLength,
    sha256: sha256Hex(existingBody),
    width: null,
    height: null,
    altText: null,
    createdAt: '2026-07-01T10:00:00.000Z',
    updatedAt: '2026-07-01T10:00:00.000Z',
  });
  await storage.putObject({
    key: 'sources/cover.png',
    body: existingBody,
    contentType: 'image/png',
  });
  await writeAttachment(attachmentsRoot, 'attachments/media-import-1/source/cover.png', importBody);

  await assert.rejects(
    importService.applyMediaManifestRestore(manifest, {
      confirmLocalRestore: true,
      databaseUrl: 'file::memory:',
      attachmentsRoot,
      mediaStorage: storage,
    }),
    /Cannot apply media restore with conflicts/,
  );

  assert.deepEqual(await storage.getObject('sources/cover.png'), existingBody);
  assert.equal((await database.db.select().from(schema.mediaAssets)).length, 1);
});

test('backup restore apply writes content and revisions after a clean dry run', async () => {
  const { database, importService } = await createImportFixture();
  const backup = createBackup();

  const result = await importService.applyJsonBackupRestore(backup, {
    confirmLocalRestore: true,
    databaseUrl: 'file::memory:',
  });
  const contentRows = await database.db.select().from(schema.contentItems);
  const revisionRows = await database.db.select().from(schema.contentRevisions);

  assert.deepEqual(result.counts, {
    createdContent: 1,
    createdRevisions: 1,
    createdMediaAssets: 0,
    createdMediaVariants: 0,
    skippedContent: 0,
  });
  assert.equal(contentRows[0]?.id, 'content-import-1');
  assert.equal(revisionRows[0]?.id, 'revision-import-1');
});

test('backup restore apply writes media metadata with the content transaction', async () => {
  const { database, importService } = await createImportFixture();
  const backup = createBackup({
    tables: {
      ...createBackup().tables,
      mediaAssets: [
        {
          id: 'media-import-1',
          sourceObjectKey: 'sources/cover.png',
          filename: 'cover.png',
          contentType: 'image/png',
          byteSize: 11,
          sha256: 'sha-import',
          width: 1200,
          height: 800,
          altText: null,
          visibility: 'private',
          ownerContentId: null,
          createdAt: '2026-07-01T10:00:00.000Z',
          updatedAt: '2026-07-01T10:00:00.000Z',
        },
      ],
      mediaVariants: [
        {
          id: 'variant-import-1',
          assetId: 'media-import-1',
          variantKey: 'article-1200w',
          objectKey: 'variants/cover-1200.png',
          contentType: 'image/png',
          byteSize: 11,
          width: 1200,
          height: 800,
          isPublic: true,
          createdAt: '2026-07-01T10:00:00.000Z',
        },
      ],
    },
  });

  await importService.applyJsonBackupRestore(backup, {
    confirmLocalRestore: true,
    databaseUrl: 'file::memory:',
  });
  const mediaRows = await database.db.select().from(schema.mediaAssets);
  const variantRows = await database.db.select().from(schema.mediaVariants);

  assert.equal(mediaRows[0]?.id, 'media-import-1');
  assert.equal(variantRows[0]?.id, 'variant-import-1');
});

test('backup restore apply refuses conflicts and non-local targets', async () => {
  const { database, importService } = await createImportFixture();
  const backup = createBackup();

  await database.db.insert(schema.contentItems).values({
    ...backup.tables.contentItems[0],
    title: 'Different Local Title',
  });

  await assert.rejects(
    importService.applyJsonBackupRestore(backup, {
      confirmLocalRestore: true,
      databaseUrl: 'file::memory:',
    }),
    /Cannot apply backup restore with conflicts/,
  );
  await assert.rejects(
    importService.applyJsonBackupRestore(createBackup(), {
      confirmLocalRestore: true,
      databaseUrl: 'libsql:\/\/prod-example.turso.io',
    }),
    /Backup restore apply is only allowed for local file databases/,
  );
  await assert.rejects(
    importService.applyJsonBackupRestore(createBackup(), {
      confirmLocalRestore: false,
      databaseUrl: 'file::memory:',
    }),
    /Backup restore apply requires confirmLocalRestore=true/,
  );
});
