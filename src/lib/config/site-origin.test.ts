import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAllowedDomain,
  resolveSiteOrigin,
} from './site-origin.mjs';

test('site origin normalizes an https deployment URL for Astro proxy validation', () => {
  const origin = resolveSiteOrigin({ CORVINE_SITE_URL: 'https://example.test/' });

  assert.equal(origin.origin, 'https://example.test');
  assert.deepEqual(createAllowedDomain(origin), {
    protocol: 'https',
    hostname: 'example.test',
  });
});

test('site origin preserves an explicit development port', () => {
  const origin = resolveSiteOrigin({ CORVINE_SITE_URL: 'http://127.0.0.1:4321/' });

  assert.deepEqual(createAllowedDomain(origin), {
    protocol: 'http',
    hostname: '127.0.0.1',
    port: '4321',
  });
});

test('site origin rejects credentials, unsupported protocols, queries, and fragments', () => {
  for (const value of [
    'ftp://example.test',
    'https://user:secret@example.test',
    'https://example.test/?preview=true',
    'https://example.test/#fragment',
  ]) {
    assert.throws(
      () => resolveSiteOrigin({ CORVINE_SITE_URL: value }),
      /CORVINE_SITE_URL/,
    );
  }
});
