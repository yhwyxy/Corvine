import { getContentDatabase } from '../db/runtime.ts';
import { createLocalMediaStorage } from './local-storage.ts';
import { createMediaService } from './media-service.ts';
import type { MediaStorage } from './storage.ts';

let storage: MediaStorage | undefined;

export function getMediaStorage(): MediaStorage {
  storage ??= createLocalMediaStorage({
    root: process.env.CORVINE_MEDIA_ROOT ?? './.data/media',
  });

  return storage;
}

export async function getMediaService() {
  return createMediaService(await getContentDatabase(), getMediaStorage());
}

