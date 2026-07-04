import { and, eq } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createSha256Digest, createSourceObjectKey } from './object-key.ts';
import type { MediaStorage } from './storage.ts';
import type {
  CreatePublicVariantInput,
  CreateSourceAssetInput,
  MediaAsset,
  MediaVariant,
} from './types.ts';
import {
  createMediaVariantPublicPath,
  createPublicVariantObjectKey,
} from './variants.ts';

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

    async getPublicVariant(
      assetId: string,
      variantKey: string,
    ): Promise<MediaVariant | undefined> {
      const row = await database.db.query.mediaVariants.findFirst({
        where: and(
          eq(schema.mediaVariants.assetId, assetId),
          eq(schema.mediaVariants.variantKey, variantKey),
        ),
      });

      return row ? mediaVariantFromRow(row) : undefined;
    },

    async listPublicVariants(assetId: string): Promise<MediaVariant[]> {
      const rows = await database.db
        .select()
        .from(schema.mediaVariants)
        .where(eq(schema.mediaVariants.assetId, assetId))
        .orderBy(schema.mediaVariants.width);

      return rows.map(mediaVariantFromRow);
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

    async createPublicVariant(input: CreatePublicVariantInput): Promise<MediaVariant> {
      const existing = await database.db.query.mediaVariants.findFirst({
        where: and(
          eq(schema.mediaVariants.assetId, input.assetId),
          eq(schema.mediaVariants.variantKey, input.variantKey),
        ),
      });

      if (existing) {
        return mediaVariantFromRow(existing);
      }

      const asset = await database.db.query.mediaAssets.findFirst({
        where: eq(schema.mediaAssets.id, input.assetId),
      });

      if (!asset) {
        throw new Error('Media asset not found');
      }

      const sourceBody = await storage.getObject(asset.sourceObjectKey);
      const objectKey = createPublicVariantObjectKey({
        assetId: asset.id,
        variantKey: input.variantKey,
        contentType: asset.contentType,
      });
      const row: typeof schema.mediaVariants.$inferInsert = {
        id: createId('media-variant'),
        assetId: asset.id,
        variantKey: input.variantKey,
        objectKey,
        contentType: asset.contentType,
        byteSize: sourceBody.byteLength,
        width: input.width ?? asset.width,
        height: input.height ?? asset.height,
        createdAt: now().toISOString(),
      };

      await storage.putObject({
        key: objectKey,
        body: sourceBody,
        contentType: asset.contentType,
      });
      await database.db.insert(schema.mediaVariants).values(row);

      return mediaVariantFromRow({
        ...row,
        width: row.width ?? null,
        height: row.height ?? null,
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

function mediaVariantFromRow(row: typeof schema.mediaVariants.$inferSelect): MediaVariant {
  return {
    id: row.id,
    assetId: row.assetId,
    variantKey: row.variantKey,
    objectKey: row.objectKey,
    publicPath: createMediaVariantPublicPath(row.assetId, row.variantKey),
    contentType: row.contentType,
    byteSize: row.byteSize,
    width: row.width ?? undefined,
    height: row.height ?? undefined,
    createdAt: row.createdAt,
  };
}
