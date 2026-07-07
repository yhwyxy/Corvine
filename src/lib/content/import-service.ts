import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { InStatement, InValue } from '@libsql/core/api';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createSha256Digest } from '../media/object-key.ts';
import type { MediaStorage } from '../media/storage.ts';
import type { MediaManifest, SiteJsonBackup } from './export-service.ts';

export type ContentImportPlanAction = 'create' | 'update' | 'skip' | 'conflict';

export interface ContentImportPlanItem {
  action: ContentImportPlanAction;
  contentId: string;
  contentType: string;
  slug: string;
  reason: string;
}

export interface ContentImportDryRunPlan {
  schemaVersion: 1;
  mode: 'dry-run';
  counts: Record<ContentImportPlanAction, number>;
  items: ContentImportPlanItem[];
}

export type MediaImportPlanAction = 'create' | 'reuse' | 'conflict';

export interface MediaImportPlanAsset {
  action: MediaImportPlanAction;
  assetId: string;
  sourceObjectKey: string;
  reason: string;
  localAssetId?: string;
  plannedAssetId?: string;
  plannedSourceObjectKey?: string;
  plannedVariantObjectKeys?: Array<{
    variantKey: string;
    objectKey: string;
  }>;
}

export interface MediaImportMarkdownRewrite {
  path: string;
  replacements: Array<{
    from: string;
    to: string;
  }>;
}

export interface MediaImportDryRunPlan {
  mode: 'dry-run';
  counts: Record<MediaImportPlanAction, number>;
  assets: MediaImportPlanAsset[];
  markdownRewrites: MediaImportMarkdownRewrite[];
}

export interface MediaImportDryRunOptions {
  markdownFiles?: Array<{
    path: string;
    content: string;
  }>;
}

export interface BackupRestoreApplyOptions {
  confirmLocalRestore: boolean;
  databaseUrl: string;
}

export interface MediaManifestRestoreApplyOptions extends BackupRestoreApplyOptions {
  attachmentsRoot: string;
  mediaStorage: MediaStorage;
  now?: () => Date;
}

export interface BackupRestoreApplyResult {
  counts: {
    createdContent: number;
    createdRevisions: number;
    createdMediaAssets: number;
    createdMediaVariants: number;
    skippedContent: number;
  };
}

export interface MediaManifestRestoreApplyResult {
  counts: {
    createdMediaAssets: number;
    createdMediaVariants: number;
    reusedMediaAssets: number;
  };
}

type ContentItemRow = typeof schema.contentItems.$inferSelect;
type ContentRevisionRow = typeof schema.contentRevisions.$inferSelect;
type MediaAssetRow = typeof schema.mediaAssets.$inferSelect;
type MediaManifestAsset = MediaManifest['assets'][number];
type MediaManifestVariant = MediaManifestAsset['variants'][number];

export function createContentImportService(database: ContentDatabase) {
  return {
    async planJsonBackupImport(backup: SiteJsonBackup): Promise<ContentImportDryRunPlan> {
      validateBackupSchema(backup);

      const items = await Promise.all(
        [...backup.tables.contentItems]
          .sort((left, right) => contentSortKey(left).localeCompare(contentSortKey(right)))
          .map((content) => planContentImport(database, backup, content)),
      );

      return {
        schemaVersion: 1,
        mode: 'dry-run',
        counts: countPlanItems(items),
        items,
      };
    },

    async planMediaManifestImport(
      manifest: MediaManifest,
      options: MediaImportDryRunOptions = {},
    ): Promise<MediaImportDryRunPlan> {
      validateMediaManifest(manifest);

      const assets = await Promise.all(
        [...manifest.assets]
          .sort((left, right) => mediaAssetSortKey(left).localeCompare(mediaAssetSortKey(right)))
          .map((asset) => planMediaAssetImport(database, asset)),
      );

      return {
        mode: 'dry-run',
        counts: countMediaPlanAssets(assets),
        assets,
        markdownRewrites: createMarkdownRewritePlan(manifest, options.markdownFiles ?? []),
      };
    },

    async applyJsonBackupRestore(
      backup: SiteJsonBackup,
      options: BackupRestoreApplyOptions,
    ): Promise<BackupRestoreApplyResult> {
      assertLocalRestoreApplyAllowed(options);

      const plan = await this.planJsonBackupImport(backup);
      if (plan.counts.conflict > 0) {
        throw new Error('Cannot apply backup restore with conflicts');
      }

      const contentIdsToCreate = new Set(
        plan.items
          .filter((item) => item.action === 'create' || item.action === 'update')
          .map((item) => item.contentId),
      );
      const contentRows = backup.tables.contentItems.filter((content) =>
        contentIdsToCreate.has(content.id)
      );
      const revisionRows = backup.tables.contentRevisions.filter((revision) =>
        contentIdsToCreate.has(revision.contentId)
      );

      const statements = [
        ...contentRows.map(createContentItemInsertStatement),
        ...revisionRows.map(createContentRevisionInsertStatement),
        ...backup.tables.mediaAssets.map(createMediaAssetInsertStatement),
        ...backup.tables.mediaVariants.map(createMediaVariantInsertStatement),
      ];

      if (statements.length > 0) {
        await database.client.batch(statements, 'write');
      }

      return {
        counts: {
          createdContent: contentRows.length,
          createdRevisions: revisionRows.length,
          createdMediaAssets: backup.tables.mediaAssets.length,
          createdMediaVariants: backup.tables.mediaVariants.length,
          skippedContent: plan.counts.skip,
        },
      };
    },

    async applyMediaManifestRestore(
      manifest: MediaManifest,
      options: MediaManifestRestoreApplyOptions,
    ): Promise<MediaManifestRestoreApplyResult> {
      assertLocalRestoreApplyAllowed(options);

      const plan = await this.planMediaManifestImport(manifest);
      if (plan.counts.conflict > 0) {
        throw new Error('Cannot apply media restore with conflicts');
      }

      const plannedAssetsById = new Map(plan.assets.map((asset) => [asset.assetId, asset]));
      const assetsToApply = [...manifest.assets]
        .sort((left, right) => mediaAssetSortKey(left).localeCompare(mediaAssetSortKey(right)))
        .filter((asset) => {
          const planned = plannedAssetsById.get(asset.id);
          return planned?.action === 'create' || planned?.action === 'reuse';
        });
      const payloads = await Promise.all(
        assetsToApply.map((asset) => readMediaRestorePayload(asset, options.attachmentsRoot)),
      );
      const timestamp = (options.now ?? (() => new Date()))().toISOString();
      const statements: InStatement[] = [];

      for (const payload of payloads) {
        const planned = plannedAssetsById.get(payload.asset.id);
        if (planned?.action === 'create') {
          statements.push(
            createMediaAssetInsertStatement(mediaAssetRowFromManifest(payload.asset, timestamp)),
            ...payload.asset.variants.map((variant) =>
              createMediaVariantInsertStatement(
                mediaVariantRowFromManifest(payload.asset, variant, timestamp),
              )
            ),
          );
        }
      }

      for (const payload of payloads) {
        await options.mediaStorage.putObject({
          key: payload.asset.sourceObjectKey,
          body: payload.sourceBody,
          contentType: payload.asset.contentType,
        });

        for (const variant of payload.variants) {
          await options.mediaStorage.putObject({
            key: variant.variant.objectKey,
            body: variant.body,
            contentType: variant.variant.contentType,
          });
        }
      }

      if (statements.length > 0) {
        await database.client.batch(statements, 'write');
      }

      return {
        counts: {
          createdMediaAssets: plan.counts.create,
          createdMediaVariants: payloads.reduce(
            (count, payload) => (
              plannedAssetsById.get(payload.asset.id)?.action === 'create'
                ? count + payload.asset.variants.length
                : count
            ),
            0,
          ),
          reusedMediaAssets: plan.counts.reuse,
        },
      };
    },
  };
}

async function planContentImport(
  database: ContentDatabase,
  backup: SiteJsonBackup,
  content: ContentItemRow,
): Promise<ContentImportPlanItem> {
  validateContentForImport(backup, content);

  const [existingById, existingBySlug] = await Promise.all([
    database.db.query.contentItems.findFirst({
      where: eq(schema.contentItems.id, content.id),
    }),
    database.db.query.contentItems.findFirst({
      where: and(
        eq(schema.contentItems.type, content.type),
        eq(schema.contentItems.slug, content.slug),
      ),
    }),
  ]);

  const conflictReasons: string[] = [];

  if (existingById && !contentItemsMatch(existingById, content)) {
    conflictReasons.push('content id exists with different data');
  }

  if (existingBySlug && existingBySlug.id !== content.id) {
    conflictReasons.push(`slug is already used by ${existingBySlug.id}`);
  }

  if (conflictReasons.length > 0) {
    return planItem(content, 'conflict', conflictReasons.join('; '));
  }

  if (!existingById) {
    return planItem(content, 'create', 'content does not exist locally');
  }

  const localRevisions = await database.db
    .select()
    .from(schema.contentRevisions)
    .where(eq(schema.contentRevisions.contentId, content.id));
  const backupRevisions = revisionsForContent(backup, content.id);

  if (
    contentItemsMatch(existingById, content) &&
    revisionSetsMatch(localRevisions, backupRevisions)
  ) {
    return planItem(content, 'skip', 'local content and revisions already match backup');
  }

  return planItem(content, 'update', 'local content exists with older or different revisions');
}

function validateBackupSchema(backup: SiteJsonBackup): void {
  if (backup.schemaVersion !== 1) {
    throw new Error(`Unsupported backup schemaVersion: ${backup.schemaVersion}`);
  }

  const seenContentIds = new Set<string>();
  for (const content of backup.tables.contentItems) {
    if (seenContentIds.has(content.id)) {
      throw new Error(`Duplicate content id in backup: ${content.id}`);
    }
    seenContentIds.add(content.id);
  }
}

function validateContentForImport(backup: SiteJsonBackup, content: ContentItemRow): void {
  if (!content.bodyJson) {
    throw new Error(`${content.id} is missing content body`);
  }

  if (
    content.publishedRevisionId &&
    !backup.tables.contentRevisions.some((revision) => revision.id === content.publishedRevisionId)
  ) {
    throw new Error(`${content.id} is missing revision ${content.publishedRevisionId}`);
  }
}

function countPlanItems(
  items: ContentImportPlanItem[],
): Record<ContentImportPlanAction, number> {
  return {
    create: items.filter((item) => item.action === 'create').length,
    update: items.filter((item) => item.action === 'update').length,
    skip: items.filter((item) => item.action === 'skip').length,
    conflict: items.filter((item) => item.action === 'conflict').length,
  };
}

function planItem(
  content: ContentItemRow,
  action: ContentImportPlanAction,
  reason: string,
): ContentImportPlanItem {
  return {
    action,
    contentId: content.id,
    contentType: content.type,
    slug: content.slug,
    reason,
  };
}

function revisionsForContent(backup: SiteJsonBackup, contentId: string): ContentRevisionRow[] {
  return backup.tables.contentRevisions
    .filter((revision) => revision.contentId === contentId)
    .sort((left, right) => {
      const revisionNo = left.revisionNo - right.revisionNo;
      return revisionNo === 0 ? left.id.localeCompare(right.id) : revisionNo;
    });
}

function contentItemsMatch(left: ContentItemRow, right: ContentItemRow): boolean {
  return stableStringify(left) === stableStringify(right);
}

function revisionSetsMatch(left: ContentRevisionRow[], right: ContentRevisionRow[]): boolean {
  const sortedLeft = [...left].sort((a, b) => a.id.localeCompare(b.id));
  const sortedRight = [...right].sort((a, b) => a.id.localeCompare(b.id));
  return stableStringify(sortedLeft) === stableStringify(sortedRight);
}

function contentSortKey(content: ContentItemRow): string {
  return `${content.type}:${content.slug}:${content.id}`;
}

function stableStringify(value: unknown): string {
  return JSON.stringify(sortObject(value));
}

function sortObject(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortObject);
  }

  if (!value || typeof value !== 'object') {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, sortObject(entry)]),
  );
}

async function planMediaAssetImport(
  database: ContentDatabase,
  asset: MediaManifestAsset,
): Promise<MediaImportPlanAsset> {
  const existingByKey = await database.db.query.mediaAssets.findFirst({
    where: eq(schema.mediaAssets.sourceObjectKey, asset.sourceObjectKey),
  });

  if (existingByKey && mediaAssetMatches(existingByKey, asset)) {
    return {
      action: 'reuse',
      assetId: asset.id,
      sourceObjectKey: asset.sourceObjectKey,
      reason: 'source object key and sha256 already exist locally',
      localAssetId: existingByKey.id,
    };
  }

  if (existingByKey) {
    return {
      action: 'conflict',
      assetId: asset.id,
      sourceObjectKey: asset.sourceObjectKey,
      reason: 'source object key exists locally with a different sha256',
      localAssetId: existingByKey.id,
      plannedAssetId: `${asset.id}-import`,
      plannedSourceObjectKey: createPlannedSourceObjectKey(asset),
      plannedVariantObjectKeys: asset.variants
        .map((variant) => ({
          variantKey: variant.variantKey,
          objectKey: createPlannedVariantObjectKey(asset, variant),
        }))
        .sort((left, right) => left.variantKey.localeCompare(right.variantKey)),
    };
  }

  return {
    action: 'create',
    assetId: asset.id,
    sourceObjectKey: asset.sourceObjectKey,
    reason: 'media asset does not exist locally',
  };
}

function validateMediaManifest(manifest: MediaManifest): void {
  for (const asset of manifest.assets) {
    if (!asset.id) {
      throw new Error('media asset is missing id');
    }
    if (!asset.sourceObjectKey) {
      throw new Error(`${asset.id} is missing sourceObjectKey`);
    }
    if (!asset.sha256) {
      throw new Error(`${asset.id} is missing sha256`);
    }
    if (!asset.attachmentPath) {
      throw new Error(`${asset.id} is missing attachmentPath`);
    }

    for (const variant of asset.variants) {
      if (!variant.variantKey) {
        throw new Error(`${asset.id} has a variant missing variantKey`);
      }
      if (!variant.attachmentPath) {
        throw new Error(`${asset.id}:${variant.variantKey} is missing attachmentPath`);
      }
    }
  }
}

interface MediaRestorePayload {
  asset: MediaManifestAsset;
  sourceBody: Uint8Array;
  variants: Array<{
    variant: MediaManifestVariant;
    body: Uint8Array;
  }>;
}

async function readMediaRestorePayload(
  asset: MediaManifestAsset,
  attachmentsRoot: string,
): Promise<MediaRestorePayload> {
  const sourceBody = await readMediaAttachment(attachmentsRoot, asset.attachmentPath);
  const sourceSha256 = await createSha256Digest(sourceBody);

  if (sourceSha256 !== asset.sha256 || sourceBody.byteLength !== asset.byteSize) {
    throw new Error(`Media attachment checksum mismatch: ${asset.attachmentPath}`);
  }

  const variants = await Promise.all(
    asset.variants.map(async (variant) => {
      const body = await readMediaAttachment(attachmentsRoot, variant.attachmentPath);

      if (body.byteLength !== variant.byteSize) {
        throw new Error(`Media variant attachment size mismatch: ${variant.attachmentPath}`);
      }

      return { variant, body };
    }),
  );

  return { asset, sourceBody, variants };
}

async function readMediaAttachment(root: string, attachmentPath: string): Promise<Uint8Array> {
  const path = resolveAttachmentPath(root, attachmentPath);

  try {
    return new Uint8Array(await readFile(path));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new Error(`Missing media attachment: ${attachmentPath}`);
    }

    throw error;
  }
}

function resolveAttachmentPath(root: string, attachmentPath: string): string {
  if (
    attachmentPath.startsWith('/') ||
    attachmentPath.includes('\\') ||
    attachmentPath.split('/').some((segment) => segment === '..' || segment === '')
  ) {
    throw new Error(`Invalid media attachment path: ${attachmentPath}`);
  }

  const absoluteRoot = resolve(root);
  const path = resolve(absoluteRoot, attachmentPath);
  const rootPrefix = absoluteRoot.endsWith(sep) ? absoluteRoot : `${absoluteRoot}${sep}`;

  if (!path.startsWith(rootPrefix)) {
    throw new Error(`Invalid media attachment path: ${attachmentPath}`);
  }

  return path;
}

function mediaAssetRowFromManifest(
  asset: MediaManifestAsset,
  timestamp: string,
): typeof schema.mediaAssets.$inferSelect {
  return {
    id: asset.id,
    sourceObjectKey: asset.sourceObjectKey,
    filename: asset.filename,
    contentType: asset.contentType,
    byteSize: asset.byteSize,
    sha256: asset.sha256,
    width: null,
    height: null,
    altText: null,
    visibility: 'private',
    ownerContentId: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function mediaVariantRowFromManifest(
  asset: MediaManifestAsset,
  variant: MediaManifestVariant,
  timestamp: string,
): typeof schema.mediaVariants.$inferSelect {
  return {
    id: variant.id,
    assetId: asset.id,
    variantKey: variant.variantKey,
    objectKey: variant.objectKey,
    contentType: variant.contentType,
    byteSize: variant.byteSize,
    width: variant.width ?? null,
    height: variant.height ?? null,
    isPublic: true,
    createdAt: timestamp,
  };
}

function mediaAssetMatches(local: MediaAssetRow, manifestAsset: MediaManifestAsset): boolean {
  return local.sha256 === manifestAsset.sha256 && local.byteSize === manifestAsset.byteSize;
}

function countMediaPlanAssets(
  assets: MediaImportPlanAsset[],
): Record<MediaImportPlanAction, number> {
  return {
    create: assets.filter((asset) => asset.action === 'create').length,
    reuse: assets.filter((asset) => asset.action === 'reuse').length,
    conflict: assets.filter((asset) => asset.action === 'conflict').length,
  };
}

function createMarkdownRewritePlan(
  manifest: MediaManifest,
  markdownFiles: Array<{ path: string; content: string }>,
): MediaImportMarkdownRewrite[] {
  const replacementsByRelativePath = new Map<string, string>();

  for (const asset of manifest.assets) {
    for (const variant of asset.variants) {
      replacementsByRelativePath.set(
        variant.attachmentPath,
        `/media/${asset.id}/${variant.variantKey}`,
      );
    }
  }

  return [...markdownFiles]
    .sort((left, right) => left.path.localeCompare(right.path))
    .map((file) => {
      const replacements = [...replacementsByRelativePath]
        .map(([attachmentPath, publicPath]) => ({
          from: createRelativePath(file.path, attachmentPath),
          to: publicPath,
        }))
        .filter((replacement) => file.content.includes(replacement.from))
        .sort((left, right) => left.from.localeCompare(right.from));

      return {
        path: file.path,
        replacements,
      };
    })
    .filter((file) => file.replacements.length > 0);
}

function createPlannedSourceObjectKey(asset: MediaManifestAsset): string {
  return `imports/${asset.id}/source/${encodePathSegment(asset.filename)}`;
}

function createPlannedVariantObjectKey(
  asset: MediaManifestAsset,
  variant: MediaManifestVariant,
): string {
  return `imports/${asset.id}/variants/${encodePathSegment(variant.variantKey)}${
    extensionForContentType(variant.contentType)
  }`;
}

function mediaAssetSortKey(asset: MediaManifestAsset): string {
  return `${asset.sourceObjectKey}:${asset.id}`;
}

function createRelativePath(fromFile: string, toFile: string): string {
  const depth = fromFile.split('/').slice(0, -1).filter(Boolean).length;
  return `${'../'.repeat(depth)}${toFile}`;
}

function encodePathSegment(value: string): string {
  return encodeURIComponent(value).replaceAll('%2F', '-');
}

function extensionForContentType(contentType: string): string {
  switch (contentType) {
    case 'image/jpeg':
      return '.jpg';
    case 'image/png':
      return '.png';
    case 'image/webp':
      return '.webp';
    case 'image/gif':
      return '.gif';
    default:
      return '';
  }
}

function assertLocalRestoreApplyAllowed(options: BackupRestoreApplyOptions): void {
  if (!options.confirmLocalRestore) {
    throw new Error('Backup restore apply requires confirmLocalRestore=true');
  }

  if (process.env.NODE_ENV === 'production' || !options.databaseUrl.startsWith('file:')) {
    throw new Error('Backup restore apply is only allowed for local file databases');
  }
}

function createContentItemInsertStatement(row: typeof schema.contentItems.$inferSelect) {
  return createInsertOrIgnoreStatement('content_items', [
    ['id', row.id],
    ['type', row.type],
    ['slug', row.slug],
    ['title', row.title],
    ['subtitle', row.subtitle],
    ['status', row.status],
    ['visibility', row.visibility],
    ['listed', row.listed],
    ['published_revision_id', row.publishedRevisionId],
    ['published_at', row.publishedAt],
    ['updated_at', row.updatedAt],
    ['created_at', row.createdAt],
    ['excerpt', row.excerpt],
    ['reading_minutes', row.readingMinutes],
    ['tags_json', row.tagsJson],
    ['body_json', row.bodyJson],
    ['category', row.category],
    ['series', row.series],
    ['location', row.location],
  ]);
}

function createContentRevisionInsertStatement(row: typeof schema.contentRevisions.$inferSelect) {
  return createInsertOrIgnoreStatement('content_revisions', [
    ['id', row.id],
    ['content_id', row.contentId],
    ['revision_no', row.revisionNo],
    ['slug', row.slug],
    ['title', row.title],
    ['content_md', row.contentMd],
    ['body_json', row.bodyJson],
    ['excerpt', row.excerpt],
    ['reading_minutes', row.readingMinutes],
    ['tags_json', row.tagsJson],
    ['reason', row.reason],
    ['content_hash', row.contentHash],
    ['created_at', row.createdAt],
  ]);
}

function createMediaAssetInsertStatement(row: typeof schema.mediaAssets.$inferSelect) {
  return createInsertOrIgnoreStatement('media_assets', [
    ['id', row.id],
    ['source_object_key', row.sourceObjectKey],
    ['filename', row.filename],
    ['content_type', row.contentType],
    ['byte_size', row.byteSize],
    ['sha256', row.sha256],
    ['width', row.width],
    ['height', row.height],
    ['alt_text', row.altText],
    ['created_at', row.createdAt],
    ['updated_at', row.updatedAt],
  ]);
}

function createMediaVariantInsertStatement(row: typeof schema.mediaVariants.$inferSelect) {
  return createInsertOrIgnoreStatement('media_variants', [
    ['id', row.id],
    ['asset_id', row.assetId],
    ['variant_key', row.variantKey],
    ['object_key', row.objectKey],
    ['content_type', row.contentType],
    ['byte_size', row.byteSize],
    ['width', row.width],
    ['height', row.height],
    ['is_public', row.isPublic],
    ['created_at', row.createdAt],
  ]);
}

function createInsertOrIgnoreStatement(
  tableName: string,
  columns: Array<[string, InValue | null | undefined]>,
): InStatement {
  return {
    sql: `INSERT OR IGNORE INTO ${tableName} (${
      columns.map(([column]) => column).join(', ')
    }) VALUES (${columns.map(() => '?').join(', ')})`,
    args: columns.map(([, value]) => serializeSqlValue(value)),
  };
}

function serializeSqlValue(value: InValue | null | undefined): InValue {
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }

  return value ?? null;
}
