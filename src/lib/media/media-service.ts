import { createHmac } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { ContentBlock } from '../content/types.ts';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createSha256Digest, createSourceObjectKey } from './object-key.ts';
import type { MediaStorage } from './storage.ts';
import {
  defaultImageVariantDefinitions,
  isVariantPipelineImage,
  type ImageVariantDefinition,
  type ImageVariantProcessor,
} from './image-variants.ts';
import type {
  CreatePublicVariantInput,
  CreateSourceAssetInput,
  MediaAsset,
  MediaVariant,
  MediaVisibility,
} from './types.ts';
import {
  createMediaVariantPublicPath,
  createPublicVariantObjectKey,
} from './variants.ts';

export interface MediaServiceOptions {
  now?: () => Date;
  createId?: (prefix: string) => string;
  imageVariantDefinitions?: ImageVariantDefinition[];
  imageVariantProcessor?: ImageVariantProcessor;
}

export interface MediaVariantRef {
  assetId: string;
  variantKey: string;
  publicPath: string;
}

export function createMediaService(
  database: ContentDatabase,
  storage: MediaStorage,
  options: MediaServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? ((prefix: string) => `${prefix}-${crypto.randomUUID()}`);
  const imageVariantDefinitions = options.imageVariantDefinitions ?? defaultImageVariantDefinitions;
  const imageVariantProcessor = options.imageVariantProcessor;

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
          eq(schema.mediaVariants.isPublic, true),
        ),
      });

      return row ? mediaVariantFromRow(row) : undefined;
    },

    async getVariant(assetId: string, variantKey: string): Promise<MediaVariant | undefined> {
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
        .where(
          and(
            eq(schema.mediaVariants.assetId, assetId),
            eq(schema.mediaVariants.isPublic, true),
          ),
        )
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
        visibility: input.visibility ?? 'private',
        ownerContentId: input.ownerContentId ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      const storedObjectKeys: string[] = [];
      let assetInserted = false;

      try {
        await storage.putObject({
          key: sourceObjectKey,
          body: input.body,
          contentType: input.contentType,
        });
        storedObjectKeys.push(sourceObjectKey);
        await database.db.insert(schema.mediaAssets).values(row);
        assetInserted = true;

        if (imageVariantProcessor && isVariantPipelineImage(input.contentType)) {
          for (const definition of imageVariantDefinitions) {
            const processed = await imageVariantProcessor.createVariant({
              body: input.body,
              width: definition.width,
              sourceContentType: input.contentType,
            });

            await createStoredVariant({
              asset: row,
              variantKey: definition.key,
              body: processed.body,
              contentType: processed.contentType,
              width: processed.width,
              height: processed.height,
              storedObjectKeys,
            });
          }
        }
      } catch (error) {
        await rollbackCreatedMedia(row.id, assetInserted, storedObjectKeys);
        throw error;
      }

      return mediaAssetFromRow({
        ...row,
        width: row.width ?? null,
        height: row.height ?? null,
        altText: row.altText ?? null,
        visibility: row.visibility,
        ownerContentId: row.ownerContentId,
      } as typeof schema.mediaAssets.$inferSelect);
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
      return createStoredVariant({
        asset,
        variantKey: input.variantKey,
        body: sourceBody,
        contentType: asset.contentType,
        width: input.width ?? asset.width ?? undefined,
        height: input.height ?? asset.height ?? undefined,
        isPublic: true,
      });
    },

    async markPublicVariantPrivate(
      assetId: string,
      variantKey: string,
    ): Promise<MediaVariant | undefined> {
      const [row] = await database.db
        .update(schema.mediaVariants)
        .set({ isPublic: false })
        .where(
          and(
            eq(schema.mediaVariants.assetId, assetId),
            eq(schema.mediaVariants.variantKey, variantKey),
            eq(schema.mediaVariants.isPublic, true),
          ),
        )
        .returning();

      if (row && storage.deleteObject) {
        await storage.deleteObject(row.objectKey);
      }

      return row ? mediaVariantFromRow(row) : undefined;
    },

    generateSignedAccessUrl(
      assetId: string,
      variantKey: string,
      options?: { secret?: string; expiresIn?: number },
    ): string {
      const secret = options?.secret ?? process.env.MEDIA_SIGNING_SECRET;
      if (!secret) {
        throw new Error('MEDIA_SIGNING_SECRET is not configured');
      }
      const expiresIn = options?.expiresIn ?? 3600;
      const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
      const payload = `${assetId}.${variantKey}.${expiresAt}`;
      const token = Buffer.from(payload).toString('base64url');
      const signature = createHmac('sha256', secret).update(token).digest('base64url');
      return `/media/signed/${token}.${signature}`;
    },
  };

  async function createStoredVariant(input: {
    asset: typeof schema.mediaAssets.$inferSelect | typeof schema.mediaAssets.$inferInsert;
    variantKey: string;
    body: Uint8Array;
    contentType: string;
    width?: number | null;
    height?: number | null;
    isPublic?: boolean;
    storedObjectKeys?: string[];
  }): Promise<MediaVariant> {
    const objectKey = createPublicVariantObjectKey({
      assetId: input.asset.id,
      variantKey: input.variantKey,
      contentType: input.contentType,
    });
    const row: typeof schema.mediaVariants.$inferInsert = {
      id: createId('media-variant'),
      assetId: input.asset.id,
      variantKey: input.variantKey,
      objectKey,
      contentType: input.contentType,
      byteSize: input.body.byteLength,
      width: input.width ?? null,
      height: input.height ?? null,
      isPublic: input.isPublic ?? false,
      createdAt: now().toISOString(),
    };

    await storage.putObject({
      key: objectKey,
      body: input.body,
      contentType: input.contentType,
    });
    input.storedObjectKeys?.push(objectKey);
    await database.db.insert(schema.mediaVariants).values(row);

    return mediaVariantFromRow({
      ...row,
      width: row.width ?? null,
      height: row.height ?? null,
      isPublic: row.isPublic ?? false,
    });
  }

  async function rollbackCreatedMedia(
    assetId: string,
    assetInserted: boolean,
    storedObjectKeys: string[],
  ): Promise<void> {
    if (assetInserted) {
      await Promise.allSettled([
        database.db.delete(schema.mediaVariants).where(eq(schema.mediaVariants.assetId, assetId)),
      ]);
      await Promise.allSettled([
        database.db.delete(schema.mediaAssets).where(eq(schema.mediaAssets.id, assetId)),
      ]);
    }

    if (storage.deleteObject) {
      await Promise.allSettled(
        storedObjectKeys.reverse().map((key) => storage.deleteObject!(key)),
      );
    }
  }
}

export function extractMediaVariantRefsFromContentBlocks(
  blocks: ContentBlock[],
): MediaVariantRef[] {
  const refs = new Map<string, MediaVariantRef>();

  for (const block of blocks) {
    if (block.type !== 'image') {
      continue;
    }

    const ref = mediaVariantRefFromUrl(block.url);
    if (ref) {
      refs.set(`${ref.assetId}:${ref.variantKey}`, ref);
    }
  }

  return [...refs.values()];
}

export async function markMediaVariantRefsPublic(
  database: ContentDatabase,
  blocks: ContentBlock[],
): Promise<MediaVariant[]> {
  const published: MediaVariant[] = [];

  for (const ref of extractMediaVariantRefsFromContentBlocks(blocks)) {
    const [row] = await database.db
      .update(schema.mediaVariants)
      .set({ isPublic: true })
      .where(
        and(
          eq(schema.mediaVariants.assetId, ref.assetId),
          eq(schema.mediaVariants.variantKey, ref.variantKey),
          eq(schema.mediaVariants.isPublic, false),
        ),
      )
      .returning();

    if (row) {
      published.push(mediaVariantFromRow(row));
    }
  }

  return published;
}

export async function markMediaVariantRefsPrivate(
  database: ContentDatabase,
  refs: MediaVariantRef[],
  storage?: MediaStorage,
): Promise<MediaVariant[]> {
  const revoked: MediaVariant[] = [];

  for (const ref of refs) {
    const [row] = await database.db
      .update(schema.mediaVariants)
      .set({ isPublic: false })
      .where(
        and(
          eq(schema.mediaVariants.assetId, ref.assetId),
          eq(schema.mediaVariants.variantKey, ref.variantKey),
          eq(schema.mediaVariants.isPublic, true),
        ),
      )
      .returning();

    if (row) {
      if (storage?.deleteObject) {
        await storage.deleteObject(row.objectKey);
      }

      revoked.push(mediaVariantFromRow(row));
    }
  }

  return revoked;
}

function mediaVariantRefFromUrl(value: string): MediaVariantRef | undefined {
  let pathname: string;

  try {
    pathname = new URL(value, 'https://corvine.local').pathname;
  } catch {
    return undefined;
  }

  const match = pathname.match(/^\/media\/([^/]+)\/([^/]+)$/);
  if (!match) {
    return undefined;
  }

  const assetId = decodeURIComponent(match[1] ?? '');
  const variantKey = decodeURIComponent(match[2] ?? '');
  if (!assetId || !variantKey) {
    return undefined;
  }

  return {
    assetId,
    variantKey,
    publicPath: createMediaVariantPublicPath(assetId, variantKey),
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
    visibility: row.visibility as MediaVisibility,
    ownerContentId: row.ownerContentId ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function verifySignedAccessToken(
  token: string,
  signature: string,
  secret: string,
): { assetId: string; variantKey: string; expiresAt: number } | null {
  try {
    const expectedSignature = createHmac('sha256', secret).update(token).digest('base64url');
    if (signature !== expectedSignature) {
      return null;
    }
    const payload = Buffer.from(token, 'base64url').toString('utf-8');
    const parts = payload.split('.');
    if (parts.length !== 3) {
      return null;
    }
    const [assetId, variantKey, expiresAtStr] = parts;
    const expiresAt = Number(expiresAtStr);
    if (!assetId || !variantKey || !Number.isFinite(expiresAt)) {
      return null;
    }
    if (expiresAt < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return { assetId, variantKey, expiresAt };
  } catch {
    return null;
  }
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
    isPublic: row.isPublic,
    createdAt: row.createdAt,
  };
}
