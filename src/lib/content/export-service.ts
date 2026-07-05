import { eq } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import type { ContentBlock, PublicContentType } from './types.ts';
import { serializeContentBlocksToMarkdown } from './markdown-serializer.ts';

export interface ContentExportServiceOptions {
  now?: () => Date;
}

export interface ContentExportMetadata {
  id: string;
  type: PublicContentType;
  slug: string;
  title: string;
  tags: string[];
  publishedAt: string;
  revisionId: string;
}

export interface ContentExportManifest {
  schemaVersion: 1;
  exportedAt: string;
  contentId: string;
  revisionId: string;
  files: Array<{
    role: 'markdown' | 'metadata';
    path: string;
    mediaType: string;
  }>;
}

export interface ContentExportFile<T> {
  path: string;
  mediaType: string;
  content: T;
}

export interface ContentExportPackage {
  manifest: ContentExportFile<ContentExportManifest>;
  markdown: ContentExportFile<string>;
  metadata: ContentExportFile<ContentExportMetadata>;
}

export interface SiteExportManifest {
  schemaVersion: 1;
  exportedAt: string;
  files: Array<{
    role: 'json-backup' | 'markdown' | 'media-manifest';
    path: string;
    mediaType: string;
  }>;
}

export interface SiteJsonBackup {
  schemaVersion: 1;
  exportedAt: string;
  rowCounts: Record<SiteJsonBackupTableName, number>;
  tables: {
    contentAnalysis: Array<typeof schema.contentAnalysis.$inferSelect>;
    contentItems: Array<typeof schema.contentItems.$inferSelect>;
    contentRedirects: Array<typeof schema.contentRedirects.$inferSelect>;
    contentRevisions: Array<typeof schema.contentRevisions.$inferSelect>;
    contentShares: Array<SiteJsonBackupContentShare>;
    knowledgeNodes: Array<typeof schema.knowledgeNodes.$inferSelect>;
    mediaAssets: Array<typeof schema.mediaAssets.$inferSelect>;
    mediaVariants: Array<typeof schema.mediaVariants.$inferSelect>;
    publicTagIndex: Array<typeof schema.publicTagIndex.$inferSelect>;
  };
  contentItems: Array<typeof schema.contentItems.$inferSelect>;
  contentRevisions: Array<typeof schema.contentRevisions.$inferSelect>;
  contentRedirects: Array<typeof schema.contentRedirects.$inferSelect>;
  contentShares: Array<SiteJsonBackupContentShare>;
  knowledgeNodes: Array<typeof schema.knowledgeNodes.$inferSelect>;
}

export type SiteJsonBackupTableName =
  | 'contentAnalysis'
  | 'contentItems'
  | 'contentRedirects'
  | 'contentRevisions'
  | 'contentShares'
  | 'knowledgeNodes'
  | 'mediaAssets'
  | 'mediaVariants'
  | 'publicTagIndex';

export type SiteJsonBackupContentShare = Omit<
  typeof schema.contentShares.$inferSelect,
  'passwordHash'
>;

export interface MediaManifest {
  assets: Array<{
    id: string;
    filename: string;
    contentType: string;
    byteSize: number;
    sha256: string;
    sourceObjectKey: string;
    attachmentPath: string;
    variants: Array<{
      id: string;
      variantKey: string;
      objectKey: string;
      contentType: string;
      byteSize: number;
      width?: number;
      height?: number;
      attachmentPath: string;
    }>;
  }>;
}

export interface SiteExportPackage {
  manifest: ContentExportFile<SiteExportManifest>;
  jsonBackup: ContentExportFile<SiteJsonBackup>;
  markdownFiles: Array<ContentExportFile<string>>;
  mediaManifest: ContentExportFile<MediaManifest>;
}

export function createContentExportService(
  database: ContentDatabase,
  options: ContentExportServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());

  return {
    async exportPublishedContentPackage(
      contentId: string,
    ): Promise<ContentExportPackage | undefined> {
      const content = await database.db.query.contentItems.findFirst({
        where: eq(schema.contentItems.id, contentId),
      });

      if (
        !content ||
        content.status !== 'published' ||
        !content.publishedRevisionId ||
        !content.publishedAt
      ) {
        return undefined;
      }

      const revision = await database.db.query.contentRevisions.findFirst({
        where: eq(schema.contentRevisions.id, content.publishedRevisionId),
      });

      if (!revision || revision.contentId !== content.id) {
        return undefined;
      }

      const metadata: ContentExportMetadata = {
        id: content.id,
        type: content.type as PublicContentType,
        slug: revision.slug,
        title: revision.title,
        tags: JSON.parse(revision.tagsJson) as string[],
        publishedAt: content.publishedAt,
        revisionId: revision.id,
      };
      const markdownPath = `content/${metadata.type}/${metadata.slug}.md`;
      const metadataPath = `content/${metadata.type}/${metadata.slug}.meta.json`;
      const markdownFile = {
        path: markdownPath,
        mediaType: 'text/markdown; charset=utf-8',
        content: revision.contentMd,
      };
      const metadataFile = {
        path: metadataPath,
        mediaType: 'application/json',
        content: metadata,
      };

      return {
        manifest: {
          path: 'manifest.json',
          mediaType: 'application/json',
          content: {
            schemaVersion: 1,
            exportedAt: now().toISOString(),
            contentId: content.id,
            revisionId: revision.id,
            files: [
              {
                role: 'markdown',
                path: markdownPath,
                mediaType: markdownFile.mediaType,
              },
              {
                role: 'metadata',
                path: metadataPath,
                mediaType: metadataFile.mediaType,
              },
            ],
          },
        },
        markdown: markdownFile,
        metadata: metadataFile,
      };
    },

    async exportSiteBackup(): Promise<SiteExportPackage> {
      const exportedAt = now().toISOString();
      const [
        contentAnalysis,
        contentItems,
        contentRevisions,
        contentRedirects,
        contentShares,
        knowledgeNodes,
        mediaAssets,
        mediaVariants,
        publicTagIndex,
      ] = await Promise.all([
        database.db.select().from(schema.contentAnalysis),
        database.db.select().from(schema.contentItems),
        database.db.select().from(schema.contentRevisions),
        database.db.select().from(schema.contentRedirects),
        database.db.select().from(schema.contentShares),
        database.db.select().from(schema.knowledgeNodes),
        database.db.select().from(schema.mediaAssets),
        database.db.select().from(schema.mediaVariants),
        database.db.select().from(schema.publicTagIndex),
      ]);
      const sortedContentAnalysis = sortRowsBy(contentAnalysis, (row) => row.id);
      const sortedContentItems = sortRowsBy(contentItems, (row) => row.id);
      const sortedContentRevisions = sortRowsBy(
        contentRevisions,
        (row) => `${row.contentId}:${row.revisionNo}:${row.id}`,
      );
      const sortedContentRedirects = sortRowsBy(contentRedirects, (row) => row.fromPath);
      const sortedContentShares = sortRowsBy(
        contentShares.map(stripContentShareSecrets),
        (row) => row.shareCode,
      );
      const sortedKnowledgeNodes = sortRowsBy(knowledgeNodes, (row) => row.id);
      const sortedMediaAssets = sortRowsBy(
        mediaAssets,
        (row) => `${row.filename}:${row.id}`,
      );
      const sortedMediaVariants = sortRowsBy(
        mediaVariants,
        (row) => `${row.assetId}:${row.variantKey}:${row.id}`,
      );
      const sortedPublicTagIndex = sortRowsBy(
        publicTagIndex,
        (row) => `${row.tagSlug}:${row.contentId}:${row.id}`,
      );
      const mediaAttachmentPlanner = createMediaAttachmentPlanner(
        sortedMediaAssets,
        sortedMediaVariants,
      );
      const markdownFiles = sortRowsBy(sortedContentItems.map((content) => {
        const path = `content/${content.type}/${content.slug}.md`;
        const revisions = sortedContentRevisions.filter(
          (revision) => revision.contentId === content.id,
        );
        const publishedRevision = content.publishedRevisionId
          ? revisions.find((revision) => revision.id === content.publishedRevisionId)
          : undefined;
        const body = parseContentBlocks(content.bodyJson);
        const markdown = serializeContentBlocksForExport(
          body,
          path,
          mediaAttachmentPlanner.publicVariantAttachmentPaths,
        );

        return {
          path,
          mediaType: 'text/markdown; charset=utf-8',
          content: [
            createMarkdownFrontmatter({
              id: content.id,
              type: content.type,
              slug: content.slug,
              title: content.title,
              status: content.status,
              visibility: content.visibility,
              listed: content.listed,
              revision: content.publishedRevisionId,
              tags: parseTags(content.tagsJson),
              createdAt: revisions[0]?.createdAt ?? content.updatedAt,
              updatedAt: content.updatedAt,
              publishedAt: content.publishedAt,
            }),
            markdown,
          ].filter(Boolean).join('\n\n'),
        };
      }), (file) => file.path);
      const jsonBackup = {
        path: 'backup/content.json',
        mediaType: 'application/json',
        content: {
          schemaVersion: 1 as const,
          exportedAt,
          rowCounts: {
            contentAnalysis: sortedContentAnalysis.length,
            contentItems: sortedContentItems.length,
            contentRedirects: sortedContentRedirects.length,
            contentRevisions: sortedContentRevisions.length,
            contentShares: sortedContentShares.length,
            knowledgeNodes: sortedKnowledgeNodes.length,
            mediaAssets: sortedMediaAssets.length,
            mediaVariants: sortedMediaVariants.length,
            publicTagIndex: sortedPublicTagIndex.length,
          },
          tables: {
            contentAnalysis: sortedContentAnalysis,
            contentItems: sortedContentItems,
            contentRedirects: sortedContentRedirects,
            contentRevisions: sortedContentRevisions,
            contentShares: sortedContentShares,
            knowledgeNodes: sortedKnowledgeNodes,
            mediaAssets: sortedMediaAssets,
            mediaVariants: sortedMediaVariants,
            publicTagIndex: sortedPublicTagIndex,
          },
          contentItems: sortedContentItems,
          contentRevisions: sortedContentRevisions,
          contentRedirects: sortedContentRedirects,
          contentShares: sortedContentShares,
          knowledgeNodes: sortedKnowledgeNodes,
        },
      };
      const mediaManifest = {
        path: 'media/manifest.json',
        mediaType: 'application/json',
        content: {
          assets: sortedMediaAssets.map((asset) => ({
            id: asset.id,
            filename: asset.filename,
            contentType: asset.contentType,
            byteSize: asset.byteSize,
            sha256: asset.sha256,
            sourceObjectKey: asset.sourceObjectKey,
            attachmentPath: mediaAttachmentPlanner.sourceAttachmentPaths.get(asset.id) ??
              createSourceAttachmentPath(asset),
            variants: sortedMediaVariants
              .filter((variant) => variant.assetId === asset.id)
              .map((variant) => ({
                id: variant.id,
                variantKey: variant.variantKey,
                objectKey: variant.objectKey,
                contentType: variant.contentType,
                byteSize: variant.byteSize,
                width: variant.width ?? undefined,
                height: variant.height ?? undefined,
                attachmentPath: mediaAttachmentPlanner.variantAttachmentPaths.get(variant.id) ??
                  createVariantAttachmentPath(asset, variant),
              })),
          })),
        },
      };
      const files: SiteExportManifest['files'] = [
        {
          role: 'json-backup',
          path: jsonBackup.path,
          mediaType: jsonBackup.mediaType,
        },
        ...markdownFiles.map((file) => ({
          role: 'markdown' as const,
          path: file.path,
          mediaType: file.mediaType,
        })),
        {
          role: 'media-manifest',
          path: mediaManifest.path,
          mediaType: mediaManifest.mediaType,
        },
      ];

      return {
        manifest: {
          path: 'manifest.json',
          mediaType: 'application/json',
          content: {
            schemaVersion: 1,
            exportedAt,
            files,
          },
        },
        jsonBackup,
        markdownFiles,
        mediaManifest,
      };
    },
  };
}

function sortRowsBy<T>(rows: T[], getKey: (row: T) => string): T[] {
  return [...rows].sort((left, right) => getKey(left).localeCompare(getKey(right)));
}

function stripContentShareSecrets(
  row: typeof schema.contentShares.$inferSelect,
): SiteJsonBackupContentShare {
  const { passwordHash: _passwordHash, ...share } = row;

  return share;
}

interface MarkdownFrontmatterInput {
  id: string;
  type: string;
  slug: string;
  title: string;
  status: string;
  visibility: string;
  listed: boolean;
  revision?: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  publishedAt?: string | null;
}

function createMarkdownFrontmatter(input: MarkdownFrontmatterInput): string {
  return [
    '---',
    `id: ${formatFrontmatterScalar(input.id)}`,
    `type: ${formatFrontmatterScalar(input.type)}`,
    `slug: ${formatFrontmatterScalar(input.slug)}`,
    `title: ${formatFrontmatterScalar(input.title)}`,
    `status: ${formatFrontmatterScalar(input.status)}`,
    `visibility: ${formatFrontmatterScalar(input.visibility)}`,
    `listed: ${input.listed ? 'true' : 'false'}`,
    `revision: ${input.revision ? formatFrontmatterScalar(input.revision) : 'null'}`,
    'tags:',
    ...input.tags.map((tag) => `  - ${formatFrontmatterScalar(tag)}`),
    `createdAt: ${formatFrontmatterScalar(input.createdAt)}`,
    `updatedAt: ${formatFrontmatterScalar(input.updatedAt)}`,
    `publishedAt: ${input.publishedAt ? formatFrontmatterScalar(input.publishedAt) : 'null'}`,
    '---',
  ].join('\n');
}

function formatFrontmatterScalar(value: string): string {
  return /^[A-Za-z0-9_.:/-]+$/.test(value) ? value : JSON.stringify(value);
}

function parseTags(tagsJson: string): string[] {
  const parsed = JSON.parse(tagsJson) as unknown;
  return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === 'string') : [];
}

function parseContentBlocks(bodyJson: string): ContentBlock[] {
  const parsed = JSON.parse(bodyJson) as unknown;
  return Array.isArray(parsed) ? parsed as ContentBlock[] : [];
}

function serializeContentBlocksForExport(
  blocks: ContentBlock[],
  markdownPath: string,
  publicVariantAttachmentPaths: Map<string, string>,
): string {
  return blocks.map((block) => {
    if (block.type !== 'image') {
      return serializeContentBlocksToMarkdown([block]);
    }

    const attachmentPath = publicVariantAttachmentPaths.get(block.url);
    if (!attachmentPath) {
      return serializeContentBlocksToMarkdown([block]);
    }

    return `![${escapeMarkdownLinkText(block.alt ?? '')}](${
      escapeMarkdownUrl(createRelativePath(markdownPath, attachmentPath))
    })`;
  }).filter(Boolean).join('\n\n');
}

function createMediaAttachmentPlanner(
  mediaAssets: Array<typeof schema.mediaAssets.$inferSelect>,
  mediaVariants: Array<typeof schema.mediaVariants.$inferSelect>,
) {
  const assetsById = new Map(mediaAssets.map((asset) => [asset.id, asset]));
  const sourceAttachmentPaths = new Map<string, string>();
  const variantAttachmentPaths = new Map<string, string>();
  const publicVariantAttachmentPaths = new Map<string, string>();

  for (const asset of mediaAssets) {
    sourceAttachmentPaths.set(asset.id, createSourceAttachmentPath(asset));
  }

  for (const variant of mediaVariants) {
    const asset = assetsById.get(variant.assetId);
    if (!asset) {
      continue;
    }

    const attachmentPath = createVariantAttachmentPath(asset, variant);
    variantAttachmentPaths.set(variant.id, attachmentPath);
    publicVariantAttachmentPaths.set(
      `/media/${variant.assetId}/${variant.variantKey}`,
      attachmentPath,
    );
  }

  return { publicVariantAttachmentPaths, sourceAttachmentPaths, variantAttachmentPaths };
}

function createSourceAttachmentPath(asset: typeof schema.mediaAssets.$inferSelect): string {
  return `attachments/${asset.id}/source/${encodePathSegment(asset.filename)}`;
}

function createVariantAttachmentPath(
  asset: typeof schema.mediaAssets.$inferSelect,
  variant: typeof schema.mediaVariants.$inferSelect,
): string {
  return `attachments/${asset.id}/${encodePathSegment(variant.variantKey)}${
    extensionForContentType(variant.contentType || asset.contentType)
  }`;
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

function createRelativePath(fromFile: string, toFile: string): string {
  const depth = fromFile.split('/').slice(0, -1).filter(Boolean).length;
  return `${'../'.repeat(depth)}${toFile}`;
}

function encodePathSegment(value: string): string {
  return encodeURIComponent(value).replaceAll('%2F', '-');
}

function escapeMarkdownLinkText(text: string): string {
  return text.replaceAll(/([\\\[\]])/g, '\\$1');
}

function escapeMarkdownUrl(url: string): string {
  return url.replaceAll(')', '%29').replaceAll(' ', '%20');
}
