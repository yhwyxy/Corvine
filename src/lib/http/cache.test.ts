import test from 'node:test';
import assert from 'node:assert/strict';
import {
  contentDetailCacheHeaders,
  privateCacheHeaders,
  publicListCacheHeaders,
  sharePageCacheHeaders,
} from './cache.ts';

test('public list cache headers expose short CDN caching and cache tags', () => {
  const headers = publicListCacheHeaders({
    tags: ['home', 'content-type:post'],
  });

  assert.equal(
    headers['Cache-Control'],
    'public, max-age=0, s-maxage=60, stale-while-revalidate=300',
  );
  assert.equal(headers['Cache-Tag'], 'home,content-type:post');
});

test('public list cache headers encode non-ascii cache tag segments', () => {
  const headers = publicListCacheHeaders({
    tags: ['tag:缓存'],
  });

  assert.equal(headers['Cache-Tag'], 'tag:%E7%BC%93%E5%AD%98');
});


test('content detail cache headers include content identity and longer CDN caching', () => {
  const headers = contentDetailCacheHeaders({
    contentId: 'post-edge-cache',
    type: 'post',
    slug: 'edge-cache-journal',
  });

  assert.equal(
    headers['Cache-Control'],
    'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400',
  );
  assert.equal(
    headers['Cache-Tag'],
    'content:post-edge-cache,content-type:post,slug:post:edge-cache-journal',
  );
});

test('private cache headers prevent shared cache storage', () => {
  assert.deepEqual(privateCacheHeaders(), {
    'Cache-Control': 'private, no-store',
  });
});

test('share page cache headers include share and content cache tags', () => {
  const headers = sharePageCacheHeaders({
    shareCode: 'field-note-7gk2',
    contentId: 'dynamic-field-note',
  });

  assert.equal(
    headers['Cache-Control'],
    'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400',
  );
  assert.equal(headers['Cache-Tag'], 'share:field-note-7gk2,content:dynamic-field-note');
});
