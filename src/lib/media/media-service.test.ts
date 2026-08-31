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
  readonly objects = new Map<string, Uint8Array>();

  async checkHealth(): Promise<void> {}

  async putObject(input: {
    key: string;
    body: Uint8Array;
    contentType: string;
  }): Promise<void> {
    this.writes.push(input);
    this.objects.set(input.key, input.body);
  }

  async getObject(key: string): Promise<Uint8Array> {
    const object = this.objects.get(key);

    if (!object) {
      throw new Error(`Missing object ${key}`);
    }

    return object;
  }

  async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }
}

class FakeImageVariantProcessor {
  readonly calls: Array<{ key: string; width: number; contentType: string }> = [];

  async createVariant(input: {
    body: Uint8Array;
    width: number;
    sourceContentType: string;
  }): Promise<{
    body: Uint8Array;
    contentType: string;
    width: number;
    height: number;
  }> {
    const key = `${input.width}:${input.sourceContentType}`;
    this.calls.push({
      key,
      width: input.width,
      contentType: input.sourceContentType,
    });

    return {
      body: new TextEncoder().encode(`variant:${key}`),
      contentType: 'image/webp',
      width: input.width,
      height: Math.round(input.width / 2),
    };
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

test('media service generates private image variants when an image processor is configured', async () => {
  const { database, storage } = await createMediaFixture();
  const processor = new FakeImageVariantProcessor();
  let id = 0;
  const imageService = createMediaService(database, storage, {
    now: () => new Date('2026-07-04T12:00:00.000Z'),
    createId: (prefix) => {
      id += 1;
      return `${prefix}-${id}`;
    },
    imageVariantProcessor: processor,
  });

  const asset = await imageService.createSourceAsset({
    filename: 'Field Note 01.png',
    contentType: 'image/png',
    body: new TextEncoder().encode('png bytes'),
    width: 1800,
    height: 900,
  });
  const variants = await database.db.query.mediaVariants.findMany({
    where: eq(schema.mediaVariants.assetId, asset.id),
    orderBy: schema.mediaVariants.width,
  });

  assert.deepEqual(
    variants.map((variant) => ({
      key: variant.variantKey,
      contentType: variant.contentType,
      width: variant.width,
      height: variant.height,
      byteSize: variant.byteSize,
      isPublic: variant.isPublic,
      body: new TextDecoder().decode(storage.objects.get(variant.objectKey)),
    })),
    [
      {
        key: 'thumb',
        contentType: 'image/webp',
        width: 320,
        height: 160,
        byteSize: 21,
        isPublic: false,
        body: 'variant:320:image/png',
      },
      {
        key: 'grid',
        contentType: 'image/webp',
        width: 720,
        height: 360,
        byteSize: 21,
        isPublic: false,
        body: 'variant:720:image/png',
      },
      {
        key: 'article',
        contentType: 'image/webp',
        width: 1200,
        height: 600,
        byteSize: 22,
        isPublic: false,
        body: 'variant:1200:image/png',
      },
    ],
  );
});

test('media service rolls back source and partial variants when processing fails', async () => {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  const storage = new FakeMediaStorage();
  let processed = 0;
  let id = 0;
  const service = createMediaService(database, storage, {
    createId: (prefix) => `${prefix}-${++id}`,
    imageVariantProcessor: {
      async createVariant(input) {
        processed += 1;
        if (processed === 2) {
          throw new Error('processor failed');
        }
        return {
          body: new TextEncoder().encode('variant'),
          contentType: 'image/webp',
          width: input.width,
          height: input.width,
        };
      },
    },
  });

  await assert.rejects(
    service.createSourceAsset({
      filename: 'broken.png',
      contentType: 'image/png',
      body: new TextEncoder().encode('broken image'),
    }),
    /processor failed/,
  );

  assert.deepEqual(await database.db.select().from(schema.mediaAssets), []);
  assert.deepEqual(await database.db.select().from(schema.mediaVariants), []);
  assert.deepEqual([...storage.objects.keys()], []);
});

test('media service removes a new object when asset insertion fails', async () => {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  const storage = new FakeMediaStorage();
  const service = createMediaService(database, storage, {
    createId: () => 'fixed-id',
  });
  const existing = await service.createSourceAsset({
    filename: 'existing.txt',
    contentType: 'text/plain',
    body: new TextEncoder().encode('existing'),
  });

  await assert.rejects(service.createSourceAsset({
    filename: 'conflict.txt',
    contentType: 'text/plain',
    body: new TextEncoder().encode('different'),
  }));

  const assets = await database.db.select().from(schema.mediaAssets);
  assert.equal(assets.length, 1);
  assert.equal(assets[0]?.id, existing.id);
  assert.deepEqual([...storage.objects.keys()], [existing.sourceObjectKey]);
});

test('media service keeps generated image variants private until publish', async () => {
  const { database, storage } = await createMediaFixture();
  const processor = new FakeImageVariantProcessor();
  let id = 0;
  const imageService = createMediaService(database, storage, {
    now: () => new Date('2026-07-04T12:00:00.000Z'),
    createId: (prefix) => {
      id += 1;
      return `${prefix}-${id}`;
    },
    imageVariantProcessor: processor,
  });

  const asset = await imageService.createSourceAsset({
    filename: 'draft.jpg',
    contentType: 'image/jpeg',
    body: new TextEncoder().encode('jpeg bytes'),
  });
  const publicVariants = await imageService.listPublicVariants(asset.id);

  assert.deepEqual(publicVariants, []);
});

test('media service skips variant generation for non-image uploads', async () => {
  const { database, storage } = await createMediaFixture();
  const processor = new FakeImageVariantProcessor();
  const service = createMediaService(database, storage, {
    imageVariantProcessor: processor,
  });

  const asset = await service.createSourceAsset({
    filename: 'notes.pdf',
    contentType: 'application/pdf',
    body: new TextEncoder().encode('pdf bytes'),
  });

  assert.deepEqual(await service.listPublicVariants(asset.id), []);
  assert.deepEqual(processor.calls, []);
  assert.equal(storage.writes.length, 1);
});

test('media source asset defaults to private visibility and null owner content id (S4)', async () => {
  const { database, service } = await createMediaFixture();
  const bytes = new TextEncoder().encode('alignment-source-bytes');

  const asset = await service.createSourceAsset({
    filename: 'alignment.png',
    contentType: 'image/png',
    body: bytes,
  });

  // Per design.md §13 media_assets carries visibility (default 'private') and
  // owner_content_id (nullable, links embedded source to owning content item).
  assert.equal(asset.visibility, 'private');
  assert.equal(asset.ownerContentId, undefined);

  const row = await database.db.query.mediaAssets.findFirst({
    where: eq(schema.mediaAssets.id, asset.id),
  });

  assert.equal(row?.visibility, 'private');
  assert.equal(row?.ownerContentId, null);
});

// ── Signed access URLs ─────────────────────────────────────────────

test('generateSignedAccessUrl produces a verifiable URL', async () => {
  const { service } = await createMediaFixture();
  const bytes = new TextEncoder().encode('sign-test');
  const asset = await service.createSourceAsset({
    filename: 'sign.png',
    contentType: 'image/png',
    body: bytes,
  });

  const url = service.generateSignedAccessUrl(asset.id, 'original', {
    secret: 'test-secret-key-32-chars-long!!',
    expiresIn: 3600,
  });

  assert.ok(url.startsWith('/media/signed/'));
  const parts = url.replace('/media/signed/', '').split('.');
  assert.equal(parts.length, 2); // token.signature
});

test('generateSignedAccessUrl throws when secret is empty', async () => {
  const { service } = await createMediaFixture();
  const bytes = new TextEncoder().encode('sign-test');
  const asset = await service.createSourceAsset({
    filename: 'sign.png',
    contentType: 'image/png',
    body: bytes,
  });

  assert.throws(
    () => service.generateSignedAccessUrl(asset.id, 'original'),
    (thrown: unknown) => thrown instanceof Error && thrown.message === 'MEDIA_SIGNING_SECRET is not configured',
  );
});

test('verifySignedAccessToken returns null for tampered signature', async () => {
  const { verifySignedAccessToken } = await import('./media-service.ts');
  const result = verifySignedAccessToken(
    'dGVzdA==',       // base64url("test")
    'tampered-sig',
    'test-secret-key-32-chars-long!!',
  );
  assert.equal(result, null);
});

test('verifySignedAccessToken returns null for expired token', async () => {
  const { createHmac } = await import('node:crypto');
  const { verifySignedAccessToken } = await import('./media-service.ts');
  const secret = 'test-secret-key-32-chars-long!!';
  const expiresAt = Math.floor(Date.now() / 1000) - 10; // 10 秒前过期
  const payload = `asset-1.original.${expiresAt}`;
  const token = Buffer.from(payload).toString('base64url');
  const signature = createHmac('sha256', secret).update(token).digest('base64url');

  const result = verifySignedAccessToken(token, signature, secret);
  assert.equal(result, null);
});

test('verifySignedAccessToken returns payload for valid token', async () => {
  const { createHmac } = await import('node:crypto');
  const { verifySignedAccessToken } = await import('./media-service.ts');
  const secret = 'test-secret-key-32-chars-long!!';
  const expiresAt = Math.floor(Date.now() / 1000) + 3600; // 1 小时后过期
  const payload = `asset-1.original.${expiresAt}`;
  const token = Buffer.from(payload).toString('base64url');
  const signature = createHmac('sha256', secret).update(token).digest('base64url');

  const result = verifySignedAccessToken(token, signature, secret);
  assert.deepEqual(result, { assetId: 'asset-1', variantKey: 'original', expiresAt });
});
