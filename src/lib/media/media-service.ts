import { and, eq } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createSha256Digest, createSourceObjectKey } from './object-key.ts';
import type { MediaStorage } from './storage.ts';
import type { CreateSourceAssetInput, MediaAsset } from './types.ts';

export interface MediaServiceOptions {
  now?: () => Date;
  createId?: (prefix: string) => string;
}

export function createMediaService(
  database: ContentDatabase,
  storage: MediaStorage,
  options: MediaServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? ((prefix: string) => `${prefix}-${crypto.randomUUID()}`);

  return {
    async listAssets(): Promise<MediaAsset[]> {
      const rows = await database.db
        .select()
        .from(schema.mediaAssets)
        .orderBy(schema.mediaAssets.createdAt);

      return rows.map(mediaAssetFromRow);
    },

    async getAsset(id: string): Promise<MediaAsset | undefined> {
      const row = await database.db.query.mediaAssets.findFirst({
        where: eq(schema.mediaAssets.id, id),
      });

      return row ? mediaAssetFromRow(row) : undefined;
    },

    async createSourceAsset(input: CreateSourceAssetInput): Promise<MediaAsset> {
      const sha256 = await createSha256Digest(input.body);
      const existing = await database.db.query.mediaAssets.findFirst({
        where: and(
          eq(schema.mediaAssets.sha256, sha256),
          eq(schema.mediaAssets.byteSize, input.body.byteLength),
        ),
      });

      if (existing) {
        return mediaAssetFromRow(existing);
      }

      const timestamp = now().toISOString();
      const sourceObjectKey = createSourceObjectKey({
        sha256,
        filename: input.filename,
      });
      const row: typeof schema.mediaAssets.$inferInsert = {
        id: createId('media-asset'),
        sourceObjectKey,
        filename: input.filename,
        contentType: input.contentType,
        byteSize: input.body.byteLength,
        sha256,
        width: input.width ?? null,
        height: input.height ?? null,
        altText: input.altText ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      await storage.putObject({
        key: sourceObjectKey,
        body: input.body,
        contentType: input.contentType,
      });
      await database.db.insert(schema.mediaAssets).values(row);

      return mediaAssetFromRow({
        ...row,
        width: row.width ?? null,
        height: row.height ?? null,
        altText: row.altText ?? null,
      });
    },
  };
}

function mediaAssetFromRow(row: typeof schema.mediaAssets.$inferSelect): MediaAsset {
  return {
    id: row.id,
    sourceObjectKey: row.sourceObjectKey,
    filename: row.filename,
    contentType: row.contentType,
    byteSize: row.byteSize,
    sha256: row.sha256,
    width: row.width ?? undefined,
    height: row.height ?? undefined,
    altText: row.altText ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
