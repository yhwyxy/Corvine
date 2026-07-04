import test from 'node:test';
import assert from 'node:assert/strict';
import { createSha256Digest, createSourceObjectKey } from './object-key.ts';

test('createSha256Digest returns a lowercase sha256 hex digest', async () => {
  const bytes = new TextEncoder().encode('corvine media source');

  assert.equal(
    await createSha256Digest(bytes),
    'd72b2703ab7cace3edc43d509226803a01b2c1c65a85089d034ed8a8ee29e26f',
  );
});

test('createSourceObjectKey scopes sources privately and normalizes filenames', () => {
  const key = createSourceObjectKey({
    sha256: '5fcbd485ac67f0282e113d412450a83e8cf7f36a60658a2791c88a576f7ea9ca',
    filename: '../Field Note 01 Final!.PNG',
  });

  assert.equal(
    key,
    'private/media/sources/5f/5fcbd485ac67f0282e113d412450a83e8cf7f36a60658a2791c88a576f7ea9ca/field-note-01-final.png',
  );
});
