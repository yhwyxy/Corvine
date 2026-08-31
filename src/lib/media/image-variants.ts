import sharp from 'sharp';
import type { MediaUploadLimits } from './upload-limits.ts';
import { getMediaUploadLimits } from './upload-limits.ts';

export interface ImageVariantDefinition {
  key: string;
  width: number;
}

export interface CreateImageVariantInput {
  body: Uint8Array;
  width: number;
  sourceContentType: string;
}

export interface CreatedImageVariant {
  body: Uint8Array;
  contentType: string;
  width: number;
  height: number;
}

export interface ImageVariantProcessor {
  createVariant(input: CreateImageVariantInput): Promise<CreatedImageVariant>;
}

export const defaultImageVariantDefinitions: ImageVariantDefinition[] = [
  { key: 'thumb', width: 320 },
  { key: 'grid', width: 720 },
  { key: 'article', width: 1200 },
];

const supportedImageContentTypes = new Set([
  'image/avif',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export function isVariantPipelineImage(contentType: string): boolean {
  return supportedImageContentTypes.has(contentType.toLowerCase());
}

export async function readImageMetadata(
  body: Uint8Array,
  limits: MediaUploadLimits = getMediaUploadLimits(),
): Promise<{ width?: number; height?: number }> {
  return sharp(body, { limitInputPixels: limits.maxImagePixels }).metadata();
}

export function createSharpImageVariantProcessor(
  limits: MediaUploadLimits = getMediaUploadLimits(),
): ImageVariantProcessor {
  return {
    async createVariant(input: CreateImageVariantInput): Promise<CreatedImageVariant> {
      const { data, info } = await sharp(input.body, {
        limitInputPixels: limits.maxImagePixels,
      })
        .timeout({ seconds: limits.processingTimeoutSeconds })
        .rotate()
        .resize({
          width: input.width,
          withoutEnlargement: true,
        })
        .webp({ quality: 82 })
        .toBuffer({ resolveWithObject: true });

      return {
        body: new Uint8Array(data),
        contentType: 'image/webp',
        width: info.width,
        height: info.height,
      };
    },
  };
}
