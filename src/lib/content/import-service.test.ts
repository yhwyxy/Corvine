import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import * as schema from '../db/schema.ts';
import type { SiteJsonBackup } from './export-service.ts';
import { createContentImportService } from './import-service.ts';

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
    importService.planJsonBackupImport({ ...createBackup(), schemaVersion: 99 }),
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
