import { getContentDatabase } from '../db/runtime.ts';
import { assertRuntimeConfig, RuntimeConfigurationError } from '../config/runtime.ts';
import { createSharpImageVariantProcessor } from './image-variants.ts';
import { createLocalMediaStorage } from './local-storage.ts';
import { createMediaService } from './media-service.ts';
import { createS3MediaStorage } from './s3-storage.ts';
import type { MediaStorage } from './storage.ts';

let storage: MediaStorage | undefined;

export function getMediaStorage(): MediaStorage {
  assertRuntimeConfig({ scopes: ['media'] });
  storage ??=
    process.env.CORVINE_MEDIA_STORAGE === 's3'
      ? createS3MediaStorage({
          endpoint: requiredEnv('CORVINE_S3_ENDPOINT'),
          bucket: requiredEnv('CORVINE_S3_BUCKET'),
          region: process.env.CORVINE_S3_REGION ?? 'auto',
          accessKeyId: requiredEnv('CORVINE_S3_ACCESS_KEY_ID'),
          secretAccessKey: requiredEnv('CORVINE_S3_SECRET_ACCESS_KEY'),
        })
      : createLocalMediaStorage({
          root: process.env.CORVINE_MEDIA_ROOT ?? './.data/media',
        });

  return storage;
}

export async function getMediaService() {
  return createMediaService(await getContentDatabase(), getMediaStorage(), {
    imageVariantProcessor: createSharpImageVariantProcessor(),
  });
}

function requiredEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new RuntimeConfigurationError([{
      code: 'missing_s3_storage_env',
      scope: 'media',
      env: name,
      severity: 'error',
      message: `${name} is required when CORVINE_MEDIA_STORAGE=s3`,
    }]);
  }

  return value;
}
