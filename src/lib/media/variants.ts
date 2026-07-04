import type { MediaVariant } from './types.ts';

export interface CreatePublicVariantObjectKeyInput {
  assetId: string;
  variantKey: string;
  contentType: string;
}

export function createPublicVariantObjectKey(
  input: CreatePublicVariantObjectKeyInput,
): string {
  return [
    'public',
    'media',
    'variants',
    normalizePathSegment(input.assetId),
    `${normalizePathSegment(input.variantKey)}.${extensionFromContentType(input.contentType)}`,
  ].join('/');
}

export function createMediaVariantPublicPath(assetId: string, variantKey: string): string {
  return `/media/${encodeURIComponent(assetId)}/${encodeURIComponent(variantKey)}`;
}

export function createImageSrcset(variants: MediaVariant[]): string {
  return variants
    .filter((variant) => variant.width)
    .sort((a, b) => (a.width ?? 0) - (b.width ?? 0))
    .map((variant) => `${variant.publicPath} ${variant.width}w`)
    .join(', ');
}

function normalizePathSegment(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item';
}

function extensionFromContentType(contentType: string): string {
  switch (contentType) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/avif':
      return 'avif';
    default:
      return 'bin';
  }
}

