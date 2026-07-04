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
  };
}
