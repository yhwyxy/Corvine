import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createAdminAuth } from '../auth/admin-auth.ts';
import { adminSessionCookieName } from '../auth/cookies.ts';
import { createAuditLogService } from '../audit/audit-log.ts';
import {
  createContentDatabase,
  migrateContentDatabase,
  type ContentDatabase,
} from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { resetContentDatabaseForTesting } from '../db/runtime.ts';
import { createLocalMediaStorage } from './local-storage.ts';

interface MediaApiFixture {
  database: ContentDatabase;
  mediaRoot: string;
  token: string;
}

function cookiesWithSession(token?: string) {
  return {
    get(name: string) {
      return token && name === adminSessionCookieName ? { value: token } : undefined;
    },
  };
}

async function tinyPngBytes(): Promise<Uint8Array> {
  const { default: sharp } = await import('sharp');
  const body = await sharp({
    create: {
      width: 4,
      height: 4,
      channels: 4,
      background: { r: 80, g: 120, b: 180, alpha: 1 },
    },
  })
    .png()
    .toBuffer();

  return new Uint8Array(body);
}

async function createMediaApiFixture(): Promise<MediaApiFixture> {
  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-media-api-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  const mediaRoot = join(dataDir, 'media');
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.CORVINE_MEDIA_ROOT = mediaRoot;
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);

  const auth = createAdminAuth(database, {
    now: () => new Date('2099-01-01T00:00:00.000Z'),
  });
  await auth.bootstrapAdmin({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  const login = await auth.login({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  assert.ok(login);

  return {
    database,
    mediaRoot,
    token: login.token,
  };
}

test('admin media API rejects unauthenticated uploads with private cache headers', async () => {
  const route = await import('../../pages/api/admin/media/index.ts');
  const form = new FormData();
  form.set('file', new Blob(['image body'], { type: 'image/png' }), 'note.png');

  const response = await route.POST({
    cookies: cookiesWithSession(),
    request: new Request('http://localhost/api/admin/media', {
      method: 'POST',
      body: form,
    }),
  } as never);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
});

test('admin media API uploads a private source file and lists media assets', async () => {
  const fixture = await createMediaApiFixture();
  const route = await import('../../pages/api/admin/media/index.ts');
  const sourceRoute = await import('../../pages/api/admin/media/[id]/source.ts');
  const form = new FormData();
  const pngBytes = await tinyPngBytes();
  const pngBlobBody = pngBytes.buffer.slice(
    pngBytes.byteOffset,
    pngBytes.byteOffset + pngBytes.byteLength,
  ) as ArrayBuffer;
  form.set('file', new Blob([pngBlobBody], { type: 'image/png' }), 'Field Note.png');
  form.set('altText', 'A field note image');
  form.set('width', '640');
  form.set('height', '480');

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/media', {
      method: 'POST',
      body: form,
    }),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(body.asset.filename, 'Field Note.png');
  assert.equal(body.asset.contentType, 'image/png');
  assert.equal(body.asset.altText, 'A field note image');
  assert.equal(body.asset.width, 640);
  assert.equal(body.asset.height, 480);
  assert.match(body.asset.sourceObjectKey, /^private\/media\/sources\//);
  assert.equal(body.asset.previewPath, `/api/admin/media/${body.asset.id}/source`);

  const storage = createLocalMediaStorage({ root: fixture.mediaRoot });
  assert.deepEqual(
    await storage.getObject(body.asset.sourceObjectKey),
    pngBytes,
  );

  const variants = await fixture.database.db
    .select()
    .from(schema.mediaVariants)
    .where(eq(schema.mediaVariants.assetId, body.asset.id));

  assert.deepEqual(
    variants
      .map((variant) => ({
        key: variant.variantKey,
        contentType: variant.contentType,
        isPublic: variant.isPublic,
        hasBody: variant.byteSize > 0,
      }))
      .sort((a, b) => (
        ['thumb', 'grid', 'article'].indexOf(a.key)
        - ['thumb', 'grid', 'article'].indexOf(b.key)
      )),
    [
      {
        key: 'thumb',
        contentType: 'image/webp',
        isPublic: false,
        hasBody: true,
      },
      {
        key: 'grid',
        contentType: 'image/webp',
        isPublic: false,
        hasBody: true,
      },
      {
        key: 'article',
        contentType: 'image/webp',
        isPublic: false,
        hasBody: true,
      },
    ],
  );

  const listResponse = await route.GET({
    cookies: cookiesWithSession(fixture.token),
  } as never);
  const listBody = await listResponse.json();

  assert.equal(listResponse.status, 200);
  assert.deepEqual(
    listBody.assets.map((asset: { id: string; previewPath: string }) => ({
      id: asset.id,
      previewPath: asset.previewPath,
    })),
    [
      {
        id: body.asset.id,
        previewPath: `/api/admin/media/${body.asset.id}/source`,
      },
    ],
  );

  const sourceResponse = await sourceRoute.GET({
    cookies: cookiesWithSession(fixture.token),
    params: { id: body.asset.id },
  } as never);

  assert.equal(sourceResponse.status, 200);
  assert.equal(sourceResponse.headers.get('content-type'), 'image/png');
  assert.equal(sourceResponse.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(sourceResponse.headers.get('X-Corvine-Media-Access'), 'admin-source-proxy');
  assert.deepEqual(
    new Uint8Array(await sourceResponse.arrayBuffer()),
    pngBytes,
  );

  const auditLogs = await createAuditLogService(fixture.database).listAuditLogs();
  const uploadAuditLog = auditLogs.find(
    (log) => log.action === 'media.upload' && log.entityId === body.asset.id,
  );

  assert.deepEqual(
    uploadAuditLog && {
      outcome: uploadAuditLog.outcome,
      actorEmail: uploadAuditLog.actorEmail,
      entityType: uploadAuditLog.entityType,
      metadata: uploadAuditLog.metadata,
    },
    {
      outcome: 'success',
      actorEmail: 'admin@corvine.app',
      entityType: 'media_asset',
      metadata: {
        filename: 'Field Note.png',
        contentType: 'image/png',
        byteSize: pngBytes.byteLength,
      },
    },
  );
});

test('admin media API rejects an oversized file before creating metadata', async () => {
  const fixture = await createMediaApiFixture();
  resetContentDatabaseForTesting();
  process.env.CORVINE_MAX_UPLOAD_BYTES = '4';
  const route = await import('../../pages/api/admin/media/index.ts');
  const form = new FormData();
  form.set('file', new Blob(['12345'], { type: 'text/plain' }), 'oversized.txt');

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/media', {
      method: 'POST',
      body: form,
    }),
  } as never);
  const assets = await fixture.database.db.select().from(schema.mediaAssets);

  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: 'upload_too_large' });
  assert.deepEqual(assets, []);
  delete process.env.CORVINE_MAX_UPLOAD_BYTES;
});

test('admin media API converts adapter body limit failures to 413', async () => {
  const fixture = await createMediaApiFixture();
  resetContentDatabaseForTesting();
  const route = await import('../../pages/api/admin/media/index.ts');
  const request = new Request('http://localhost/api/admin/media', { method: 'POST' });
  Object.defineProperty(request, 'formData', {
    value: async () => {
      throw new Error('Body size limit exceeded: received more than 12582912 bytes');
    },
  });

  const response = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request,
  } as never);

  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: 'upload_too_large' });
});

test('admin media source API rejects unauthenticated source downloads', async () => {
  const sourceRoute = await import('../../pages/api/admin/media/[id]/source.ts');

  const response = await sourceRoute.GET({
    cookies: cookiesWithSession(),
    params: { id: 'media-asset-fixed' },
  } as never);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
});
