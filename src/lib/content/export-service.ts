import { eq } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import type { PublicContentType } from './types.ts';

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
    variants: Array<{
      id: string;
      variantKey: string;
      objectKey: string;
      contentType: string;
      byteSize: number;
      width?: number;
      height?: number;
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
      const markdownFiles = contentItems
        .filter(
          (content) =>
            content.status === 'published' &&
            Boolean(content.publishedRevisionId),
        )
        .flatMap((content) => {
          const revision = contentRevisions.find(
            (candidate) => candidate.id === content.publishedRevisionId,
          );

          if (!revision) {
            return [];
          }

          return [{
            path: `content/${content.type}/${revision.slug}.md`,
            mediaType: 'text/markdown; charset=utf-8',
            content: revision.contentMd,
          }];
        });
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
