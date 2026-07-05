import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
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
