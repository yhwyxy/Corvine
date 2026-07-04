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
  contentItems: Array<typeof schema.contentItems.$inferSelect>;
  contentRevisions: Array<typeof schema.contentRevisions.$inferSelect>;
  contentRedirects: Array<typeof schema.contentRedirects.$inferSelect>;
  contentShares: Array<typeof schema.contentShares.$inferSelect>;
  knowledgeNodes: Array<typeof schema.knowledgeNodes.$inferSelect>;
}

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
        contentItems,
        contentRevisions,
        contentRedirects,
        contentShares,
        knowledgeNodes,
        mediaAssets,
        mediaVariants,
      ] = await Promise.all([
        database.db.select().from(schema.contentItems),
        database.db.select().from(schema.contentRevisions),
        database.db.select().from(schema.contentRedirects),
        database.db.select().from(schema.contentShares),
        database.db.select().from(schema.knowledgeNodes),
        database.db.select().from(schema.mediaAssets),
        database.db.select().from(schema.mediaVariants),
      ]);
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
          contentItems,
          contentRevisions,
          contentRedirects,
          contentShares,
          knowledgeNodes,
        },
      };
      const mediaManifest = {
        path: 'media/manifest.json',
        mediaType: 'application/json',
        content: {
          assets: mediaAssets.map((asset) => ({
            id: asset.id,
            filename: asset.filename,
            contentType: asset.contentType,
            byteSize: asset.byteSize,
            sha256: asset.sha256,
            sourceObjectKey: asset.sourceObjectKey,
            variants: mediaVariants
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
