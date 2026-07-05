import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import { createLocalMediaStorage } from './local-storage.ts';
import { createMediaService } from './media-service.ts';

async function createPublicMediaFixture() {
  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-public-media-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.CORVINE_MEDIA_ROOT = join(dataDir, 'media');
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);
  const service = createMediaService(
    database,
    createLocalMediaStorage({ root: process.env.CORVINE_MEDIA_ROOT }),
    {
      now: () => new Date('2026-07-04T15:30:00.000Z'),
      createId: (prefix) => `${prefix}-fixed`,
    },
  );

  return { database, service };
}

test('public media route serves public variants without authentication', async () => {
  const { service } = await createPublicMediaFixture();
  const asset = await service.createSourceAsset({
    filename: 'cover.png',
    contentType: 'image/png',
    body: new TextEncoder().encode('public variant bytes'),
  });
  await service.createPublicVariant({
    assetId: asset.id,
    variantKey: 'article-1200w',
  });

  const route = await import('../../pages/media/[assetId]/[variantKey].ts');
  const response = await route.GET({
    params: {
      assetId: asset.id,
      variantKey: 'article-1200w',
    },
  } as never);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.deepEqual(
    new Uint8Array(await response.arrayBuffer()),
    new TextEncoder().encode('public variant bytes'),
  );

  const missing = await route.GET({
    params: {
      assetId: asset.id,
      variantKey: 'private-source',
    },
  } as never);

  assert.equal(missing.status, 404);

  await service.markPublicVariantPrivate(asset.id, 'article-1200w');

  const revoked = await route.GET({
    params: {
      assetId: asset.id,
      variantKey: 'article-1200w',
    },
  } as never);

  assert.equal(revoked.status, 404);
});

test('public media route rejects private variants through media policy', async () => {
  const { service } = await createPublicMediaFixture();
  const asset = await service.createSourceAsset({
    filename: 'private.png',
    contentType: 'image/png',
    body: new TextEncoder().encode('private bytes'),
  });
  await service.createPublicVariant({
    assetId: asset.id,
    variantKey: 'article-1200w',
  });
  await service.markPublicVariantPrivate(asset.id, 'article-1200w');

  const route = await import('../../pages/media/[assetId]/[variantKey].ts');
  const response = await route.GET({
    params: { assetId: asset.id, variantKey: 'article-1200w' },
  } as never);

  assert.equal(response.status, 404);
});

test('public media route evaluates variants through the shared media policy', async () => {
  const routeSource = await readFile(
    new URL('../../pages/media/[assetId]/[variantKey].ts', import.meta.url),
    'utf8',
  );

  assert.match(routeSource, /canAccessMedia/);
  assert.doesNotMatch(routeSource, /getPublicVariant/);
});
