import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { canIndexContent, canViewContent } from '../content/policy.ts';
import { resolvePublishedPublicTagNames } from '../content/tag-service.ts';
import { tagSlugFromName } from '../content/tags.ts';
import type {
  ContentBlock,
  ContentItem,
  ContentShare,
  PublicContentType,
} from '../content/types.ts';
import type { ContentDatabase } from './client.ts';
import * as schema from './schema.ts';

type ContentRow = typeof schema.contentItems.$inferSelect;
type ShareRow = typeof schema.contentShares.$inferSelect;

export interface PublicTag {
  slug: string;
  name: string;
  contentCount: number;
}

export interface ContentRepository {
  listContent(type?: PublicContentType): Promise<ContentItem[]>;
  listPublicTags(): Promise<PublicTag[]>;
  listContentByTag(tagSlug: string): Promise<ContentItem[]>;
  getContentByTypeAndSlug(
    type: PublicContentType,
    slug: string,
  ): Promise<ContentItem | undefined>;
  getContentByShareCode(shareCode: string, now?: Date): Promise<ContentItem | undefined>;
  getStaticContentPaths(type: PublicContentType): Promise<Array<{ params: { slug: string } }>>;
}

export function createContentRepository(database: ContentDatabase): ContentRepository {
  return {
    async listContent(type) {
      const rows = await database.db
        .select()
        .from(schema.contentItems)
        .where(
          and(
            eq(schema.contentItems.status, 'published'),
            eq(schema.contentItems.visibility, 'public'),
            eq(schema.contentItems.listed, true),
            type ? eq(schema.contentItems.type, type) : undefined,
          ),
        )
        .orderBy(
          desc(sql`coalesce(${schema.contentItems.publishedAt}, ${schema.contentItems.updatedAt})`),
        );

      const content = await Promise.all(rows.map((row) => publicContentFromRow(database, row)));
      return content.filter(canIndexContent);
    },

    async listPublicTags() {
      const rows = await database.db
        .select({
          slug: schema.publicTagIndex.tagSlug,
          name: schema.publicTagIndex.tagName,
          contentCount: sql<number>`count(*)`,
        })
        .from(schema.publicTagIndex)
        .groupBy(schema.publicTagIndex.tagSlug, schema.publicTagIndex.tagName)
        .orderBy(asc(schema.publicTagIndex.tagSlug));

      return rows.map((row) => ({
        slug: row.slug,
        name: row.name,
        contentCount: Number(row.contentCount),
      }));
    },

    async listContentByTag(tagSlug) {
      const rows = await database.db
        .select({ contentId: schema.publicTagIndex.contentId })
        .from(schema.publicTagIndex)
        .where(eq(schema.publicTagIndex.tagSlug, tagSlugFromName(tagSlug)))
        .orderBy(desc(schema.publicTagIndex.publishedAt));
      const content = await Promise.all(
        rows.map(async (tagged) => {
          const row = await database.db.query.contentItems.findFirst({
            where: eq(schema.contentItems.id, tagged.contentId),
          });

          return row ? publicContentFromRow(database, row) : undefined;
        }),
      );

      return content.filter((item): item is ContentItem => Boolean(item)).filter(canIndexContent);
    },

    async getContentByTypeAndSlug(type, slug) {
      const row = await database.db.query.contentItems.findFirst({
        where: and(eq(schema.contentItems.type, type), eq(schema.contentItems.slug, slug)),
      });

      if (!row) {
        return undefined;
      }

      const content = await publicContentFromRow(database, row);
      return canViewContent({ content }) ? content : undefined;
    },

    async getContentByShareCode(shareCode, now = new Date()) {
      const share = await database.db.query.contentShares.findFirst({
        where: eq(schema.contentShares.shareCode, shareCode),
      });

      if (!share) {
        return undefined;
      }

      const row = await database.db.query.contentItems.findFirst({
        where: eq(schema.contentItems.id, share.contentId),
      });

      if (!row) {
        return undefined;
      }

      const content = await publicContentFromRow(database, row);
      const contentShare = contentShareFromRow(share);
      return canViewContent({ content, share: contentShare, now }) ? content : undefined;
    },

    async getStaticContentPaths(type) {
      const rows = await database.db
        .select()
        .from(schema.contentItems)
        .where(
          and(
            eq(schema.contentItems.type, type),
            eq(schema.contentItems.status, 'published'),
            eq(schema.contentItems.visibility, 'public'),
          ),
        );

      return rows.map((content) => ({
        params: { slug: content.slug },
      }));
    },
  };
}

async function publicContentFromRow(
  database: ContentDatabase,
  row: ContentRow,
): Promise<ContentItem> {
  if (!row.publishedRevisionId) {
    return contentItemFromRow(row);
  }

  const revision = await database.db.query.contentRevisions.findFirst({
    where: eq(schema.contentRevisions.id, row.publishedRevisionId),
  });

  if (!revision) {
    return withPublicTags(database, contentItemFromRow(row));
  }

  return withPublicTags(database, contentItemFromRow(row, revision));
}

async function withPublicTags(
  database: ContentDatabase,
  content: ContentItem,
): Promise<ContentItem> {
  return {
    ...content,
    tags: await resolvePublishedPublicTagNames(database, content.id, content.tags),
  };
}

function contentItemFromRow(
  row: ContentRow,
  revision?: typeof schema.contentRevisions.$inferSelect,
): ContentItem {
  return {
    id: row.id,
    type: row.type as PublicContentType,
    slug: revision?.slug ?? row.slug,
    title: revision?.title ?? row.title,
    subtitle: row.subtitle ?? undefined,
    status: row.status as ContentItem['status'],
    visibility: row.visibility as ContentItem['visibility'],
    listed: row.listed,
    publishedRevisionId: row.publishedRevisionId ?? undefined,
    publishedAt: row.publishedAt ?? undefined,
    updatedAt: row.updatedAt,
    createdAt: row.createdAt,
    excerpt: revision?.excerpt ?? row.excerpt,
    readingMinutes: revision?.readingMinutes ?? row.readingMinutes,
    tags: JSON.parse(revision?.tagsJson ?? row.tagsJson) as string[],
    body: JSON.parse(revision?.bodyJson ?? row.bodyJson) as ContentBlock[],
    category: row.category ?? undefined,
    series: row.series ?? undefined,
    location: row.location ?? undefined,
  };
}

function contentShareFromRow(row: ShareRow): ContentShare {
  return {
    id: row.id,
    contentId: row.contentId,
    shareCode: row.shareCode,
    enabled: row.enabled,
    listed: row.listed,
    passwordProtected: row.passwordProtected,
    expiresAt: row.expiresAt ?? undefined,
    revokedAt: row.revokedAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
