import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createMediaService } from './media-service.ts';
import type { MediaStorage } from './storage.ts';

class FakeMediaStorage implements MediaStorage {
  readonly writes: Array<{ key: string; body: Uint8Array; contentType: string }> = [];

  async putObject(input: {
    key: string;
    body: Uint8Array;
    contentType: string;
  }): Promise<void> {
    this.writes.push(input);
  }

  async getObject(): Promise<Uint8Array> {
    throw new Error('Not used in this test');
  }
}

async function createMediaFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  const storage = new FakeMediaStorage();
  const service = createMediaService(database, storage, {
    now: () => new Date('2026-07-04T12:00:00.000Z'),
    createId: () => 'media-asset-fixed',
  });

  return { database, service, storage };
}

test('media service stores private source files and records asset metadata', async () => {
  const { database, service, storage } = await createMediaFixture();
  const bytes = new TextEncoder().encode('corvine media source');

  const asset = await service.createSourceAsset({
    filename: 'Field Note 01.png',
    contentType: 'image/png',
    body: bytes,
    altText: 'Field note image',
    width: 1200,
    height: 800,
  });

  assert.equal(asset.id, 'media-asset-fixed');
  assert.equal(asset.filename, 'Field Note 01.png');
  assert.equal(asset.contentType, 'image/png');
  assert.equal(asset.byteSize, bytes.byteLength);
  assert.equal(asset.sha256, 'd72b2703ab7cace3edc43d509226803a01b2c1c65a85089d034ed8a8ee29e26f');
  assert.equal(
    asset.sourceObjectKey,
    'private/media/sources/d7/d72b2703ab7cace3edc43d509226803a01b2c1c65a85089d034ed8a8ee29e26f/field-note-01.png',
  );
  assert.equal(asset.altText, 'Field note image');
  assert.equal(asset.width, 1200);
  assert.equal(asset.height, 800);
  assert.equal(asset.createdAt, '2026-07-04T12:00:00.000Z');
  assert.equal(storage.writes.length, 1);
  assert.equal(storage.writes[0]?.key, asset.sourceObjectKey);
  assert.equal(storage.writes[0]?.contentType, 'image/png');
  assert.deepEqual(storage.writes[0]?.body, bytes);

  const row = await database.db.query.mediaAssets.findFirst({
    where: eq(schema.mediaAssets.id, asset.id),
  });

  assert.equal(row?.sourceObjectKey, asset.sourceObjectKey);
  assert.equal(row?.sha256, asset.sha256);
});

test('media service reuses an existing source asset for duplicate bytes', async () => {
  const { service, storage } = await createMediaFixture();
  const bytes = new TextEncoder().encode('same source bytes');

  const first = await service.createSourceAsset({
    filename: 'first.jpg',
    contentType: 'image/jpeg',
    body: bytes,
  });
  const duplicate = await service.createSourceAsset({
    filename: 'second.jpg',
    contentType: 'image/jpeg',
    body: bytes,
  });

  assert.equal(duplicate.id, first.id);
  assert.equal(duplicate.sourceObjectKey, first.sourceObjectKey);
  assert.equal(storage.writes.length, 1);
});
