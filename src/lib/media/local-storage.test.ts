import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalMediaStorage } from './local-storage.ts';

test('local media storage writes and reads objects below the configured root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'corvine-media-'));
  const storage = createLocalMediaStorage({ root });
  const body = new TextEncoder().encode('local media body');

  try {
    await storage.putObject({
      key: 'private/media/sources/ab/hash/file.png',
      body,
      contentType: 'image/png',
    });

    assert.deepEqual(
      await storage.getObject('private/media/sources/ab/hash/file.png'),
      body,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('local media storage rejects object keys outside the configured root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'corvine-media-'));
  const storage = createLocalMediaStorage({ root });

  try {
    await assert.rejects(
      () =>
        storage.putObject({
          key: '../outside.png',
          body: new Uint8Array(),
          contentType: 'image/png',
        }),
      /Invalid media object key/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

