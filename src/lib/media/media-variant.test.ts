import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createMediaService } from './media-service.ts';
import {
  createImageSrcset,
  createPublicVariantObjectKey,
} from './variants.ts';
import type { MediaStorage, PutMediaObjectInput } from './storage.ts';

class MemoryMediaStorage implements MediaStorage {
  readonly objects = new Map<string, Uint8Array>();
  readonly deletedKeys: string[] = [];

  async checkHealth(): Promise<void> {}

  async putObject(input: PutMediaObjectInput): Promise<void> {
    this.objects.set(input.key, input.body);
  }

  async getObject(key: string): Promise<Uint8Array> {
    const body = this.objects.get(key);

    if (!body) {
      throw new Error(`Missing object ${key}`);
    }

    return body;
  }

  async deleteObject(key: string): Promise<void> {
    this.deletedKeys.push(key);
    this.objects.delete(key);
  }
}

async function createVariantFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let mediaId = 0;
  const storage = new MemoryMediaStorage();
  const service = createMediaService(database, storage, {
    now: () => new Date('2026-07-04T15:00:00.000Z'),
    createId: (prefix) => {
      mediaId += 1;
      return `${prefix}-${mediaId}`;
    },
  });

  return { database, service, storage };
}

test('media service creates public variants without exposing the private source asset', async () => {
  const { database, service, storage } = await createVariantFixture();
  const source = await service.createSourceAsset({
    filename: 'cover.png',
    contentType: 'image/png',
    body: new TextEncoder().encode('source bytes'),
    width: 1200,
    height: 800,
  });

  const variant = await service.createPublicVariant({
    assetId: source.id,
    variantKey: 'article-1200w',
    width: 1200,
    height: 800,
  });

  assert.equal(variant.assetId, source.id);
  assert.equal(variant.variantKey, 'article-1200w');
  assert.equal(source.visibility, 'private');
  assert.equal(variant.isPublic, true);
  assert.equal(variant.objectKey, `public/media/variants/${source.id}/article-1200w.png`);
  assert.equal(variant.publicPath, `/media/${source.id}/article-1200w`);
  assert.notEqual(variant.objectKey, source.sourceObjectKey);
  assert.deepEqual(
    await storage.getObject(variant.objectKey),
    new TextEncoder().encode('source bytes'),
  );

  const row = await database.db.query.mediaVariants.findFirst({
    where: eq(schema.mediaVariants.assetId, source.id),
  });

  assert.equal(row?.objectKey, variant.objectKey);
});

test('media service marks public variants private and removes the public object', async () => {
  const { database, service, storage } = await createVariantFixture();
  const source = await service.createSourceAsset({
    filename: 'cover.png',
    contentType: 'image/png',
    body: new TextEncoder().encode('source bytes'),
  });
  const variant = await service.createPublicVariant({
    assetId: source.id,
    variantKey: 'article-1200w',
  });

  const revoked = await service.markPublicVariantPrivate(source.id, 'article-1200w');
  const row = await database.db.query.mediaVariants.findFirst({
    where: eq(schema.mediaVariants.id, variant.id),
  });

  assert.equal(revoked?.id, variant.id);
  assert.equal(revoked?.isPublic, false);
  assert.equal(row?.isPublic, false);
  assert.equal(await service.getPublicVariant(source.id, 'article-1200w'), undefined);
  assert.deepEqual(storage.deletedKeys, [variant.objectKey]);
  await assert.rejects(() => storage.getObject(variant.objectKey), /Missing object/);
});

test('media service can load private variants for policy evaluation without making them public', async () => {
  const { service } = await createVariantFixture();
  const source = await service.createSourceAsset({
    filename: 'draft.png',
    contentType: 'image/png',
    body: new TextEncoder().encode('source bytes'),
  });
  const variant = await service.createPublicVariant({
    assetId: source.id,
    variantKey: 'article-1200w',
  });
  await service.markPublicVariantPrivate(source.id, 'article-1200w');

  assert.equal(await service.getPublicVariant(source.id, 'article-1200w'), undefined);
  assert.deepEqual(await service.getVariant(source.id, 'article-1200w'), {
    ...variant,
    isPublic: false,
  });
});

test('media database migration keeps variants public by default', async () => {
  const { service } = await createVariantFixture();
  const source = await service.createSourceAsset({
    filename: 'cover.png',
    contentType: 'image/png',
    body: new TextEncoder().encode('source bytes'),
  });

  const variant = await service.createPublicVariant({
    assetId: source.id,
    variantKey: 'article-1200w',
  });

  assert.equal(variant.isPublic, true);
});

test('media variants build stable object keys and srcsets', () => {
  assert.equal(
    createPublicVariantObjectKey({
      assetId: 'asset-1',
      variantKey: 'article-1200w',
      contentType: 'image/webp',
    }),
    'public/media/variants/asset-1/article-1200w.webp',
  );
  assert.equal(
    createImageSrcset([
      {
        id: 'variant-1',
        assetId: 'asset-1',
        variantKey: 'article-720w',
        objectKey: 'public/media/variants/asset-1/article-720w.webp',
        publicPath: '/media/asset-1/article-720w',
        contentType: 'image/webp',
        byteSize: 10,
        width: 720,
        height: 480,
        isPublic: true,
        createdAt: '2026-07-04T15:00:00.000Z',
      },
      {
        id: 'variant-2',
        assetId: 'asset-1',
        variantKey: 'article-1200w',
        objectKey: 'public/media/variants/asset-1/article-1200w.webp',
        publicPath: '/media/asset-1/article-1200w',
        contentType: 'image/webp',
        byteSize: 12,
        width: 1200,
        height: 800,
        isPublic: true,
        createdAt: '2026-07-04T15:00:00.000Z',
      },
    ]),
    '/media/asset-1/article-720w 720w, /media/asset-1/article-1200w 1200w',
  );
});
