import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminMediaRows } from './admin-media.ts';
import type { MediaAsset } from './types.ts';

test('admin media rows expose compact metadata and preview actions', () => {
  const rows = createAdminMediaRows([
    {
      id: 'asset-1',
      sourceObjectKey: 'private/media/sources/aa/hash/cover.png',
      filename: 'cover.png',
      contentType: 'image/png',
      byteSize: 1536,
      sha256: 'a'.repeat(64),
      width: 1200,
      height: 800,
      altText: 'Cover image',
      visibility: 'private',
      ownerContentId: undefined,
      createdAt: '2026-07-04T15:00:00.000Z',
      updatedAt: '2026-07-04T15:00:00.000Z',
    },
  ] satisfies MediaAsset[]);

  assert.deepEqual(rows, [
    {
      id: 'asset-1',
      filename: 'cover.png',
      contentType: 'image/png',
      sizeLabel: '1.5 KB',
      dimensionsLabel: '1200 x 800',
      altText: 'Cover image',
      createdAt: '2026-07-04T15:00:00.000Z',
      previewPath: '/api/admin/media/asset-1/source',
      markdownImage: '![Cover image](/api/admin/media/asset-1/source)',
    },
  ]);
});

