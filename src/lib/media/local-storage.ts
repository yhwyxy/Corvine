import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import type { MediaStorage, PutMediaObjectInput } from './storage.ts';

export interface LocalMediaStorageOptions {
  root: string;
}

export function createLocalMediaStorage(options: LocalMediaStorageOptions): MediaStorage {
  const root = resolve(options.root);

  return {
    async checkHealth(): Promise<void> {
      await mkdir(root, { recursive: true });
      const probe = await mkdtemp(`${root}${sep}.corvine-health-`);
      await rm(probe, { recursive: true, force: true });
    },

    async putObject(input: PutMediaObjectInput): Promise<void> {
      const path = resolveObjectPath(root, input.key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, input.body);
    },

    async getObject(key: string): Promise<Uint8Array> {
      const buffer = await readFile(resolveObjectPath(root, key));
      return new Uint8Array(buffer);
    },

    async deleteObject(key: string): Promise<void> {
      await rm(resolveObjectPath(root, key), { force: true });
    },
  };
}

function resolveObjectPath(root: string, key: string): string {
  if (
    key.startsWith('/') ||
    key.includes('\\') ||
    key.split('/').some((segment) => segment === '..' || segment === '')
  ) {
    throw new Error('Invalid media object key');
  }

  const path = resolve(root, key);
  const rootPrefix = root.endsWith(sep) ? root : `${root}${sep}`;

  if (!path.startsWith(rootPrefix)) {
    throw new Error('Invalid media object key');
  }

  return path;
}
