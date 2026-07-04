import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import * as schema from '../db/schema.ts';

test('media database migration creates assets and variants tables', async () => {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  await database.db.insert(schema.mediaAssets).values({
    id: 'asset-1',
    sourceObjectKey: 'private/media/sources/aa/hash/source.png',
    filename: 'source.png',
    contentType: 'image/png',
    byteSize: 12,
    sha256: 'a'.repeat(64),
    createdAt: '2026-07-04T12:00:00.000Z',
    updatedAt: '2026-07-04T12:00:00.000Z',
  });
  await database.db.insert(schema.mediaVariants).values({
    id: 'variant-1',
    assetId: 'asset-1',
    variantKey: 'public-1024w',
    objectKey: 'public/media/variants/aa/hash/public-1024w.webp',
    contentType: 'image/webp',
    byteSize: 8,
    width: 1024,
    height: 768,
    createdAt: '2026-07-04T12:01:00.000Z',
  });

  const variant = await database.db.query.mediaVariants.findFirst({
    where: eq(schema.mediaVariants.assetId, 'asset-1'),
  });

  assert.equal(variant?.variantKey, 'public-1024w');
  assert.equal(variant?.objectKey, 'public/media/variants/aa/hash/public-1024w.webp');
  assert.equal(variant?.isPublic, true);
});
