import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';

export async function createSha256Digest(body: Uint8Array): Promise<string> {
  return createHash('sha256').update(body).digest('hex');
}

export interface CreateSourceObjectKeyInput {
  sha256: string;
  filename: string;
}

export function createSourceObjectKey(input: CreateSourceObjectKeyInput): string {
  const sha256 = input.sha256.toLowerCase();

  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('Invalid sha256 digest');
  }

  return [
    'private',
    'media',
    'sources',
    sha256.slice(0, 2),
    sha256,
    normalizeFilename(input.filename),
  ].join('/');
}

function normalizeFilename(filename: string): string {
  const base = basename(filename.replaceAll('\\', '/'));
  const extension = extname(base).toLowerCase().replace(/[^a-z0-9.]/g, '');
  const stem = base.slice(0, base.length - extension.length);
  const normalizedStem = stem
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return `${normalizedStem || 'file'}${extension || '.bin'}`;
}

