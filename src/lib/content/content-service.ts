import { createHash } from 'node:crypto';
import { desc, eq, sql } from 'drizzle-orm';
import { createCacheInvalidationEventService } from '../cache/cache-invalidation-events.ts';
import { createContentUpdateGuardService } from '../cache/content-update-guards.ts';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import {
  extractMediaVariantRefsFromContentBlocks,
  markMediaVariantRefsPublic,
  markMediaVariantRefsPrivate,
} from '../media/media-service.ts';
import type { MediaStorage } from '../media/storage.ts';
import { serializeContentBlocksToMarkdown } from './markdown-serializer.ts';
import { resolvePublishedPublicTagNames } from './tag-service.ts';
import { createPublicTagIndexEntries } from './tags.ts';
import type { ContentBlock, ContentItem, PublicContentType } from './types.ts';

export interface ContentServiceOptions {
  now?: () => Date;
  createId?: (prefix: string) => string;
  cacheInvalidationEvents?: ReturnType<typeof createCacheInvalidationEventService>;
  contentUpdateGuards?: ReturnType<typeof createContentUpdateGuardService>;
  mediaStorage?: MediaStorage;
  autosaveRevisionLimit?: number;
}

export interface CreateDraftInput {
  type: PublicContentType;
  slug: string;
  title: string;
  excerpt: string;
  readingMinutes: number;
  tags: string[];
  body: ContentBlock[];
  subtitle?: string;
  category?: string;
  series?: string;
  location?: string;
}

export interface UpdateDraftInput {
  slug?: string;
  title?: string;
  excerpt?: string;
  readingMinutes?: number;
  tags?: string[];
  body?: ContentBlock[];
  subtitle?: string;
  category?: string;
  series?: string;
  location?: string;
}

export interface PublishOptions {
  slug?: string;
}

export interface ContentRevision {
  id: string;
  contentId: string;
  revisionNo: number;
  slug: string;
  title: string;
  excerpt: string;
  body: ContentBlock[];
  readingMinutes: number;
  tags: string[];
  reason: 'publish' | 'manual_save' | 'ai_rewrite' | 'restore' | 'autosave';
  contentHash: string;
  createdAt: string;
}

export interface ContentRedirect {
  fromPath: string;
  toPath: string;
  status: number;
}

export function computeContentHash(bodyJson: string): string {
  return createHash('sha256').update(bodyJson).digest('hex');
}

export function createContentService(
  database: ContentDatabase,
  options: ContentServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? ((prefix: string) => `${prefix}-${crypto.randomUUID()}`);
  const cacheInvalidationEvents =
    options.cacheInvalidationEvents ?? createCacheInvalidationEventService(database, { now });
  const contentUpdateGuards =
    options.contentUpdateGuards ?? createContentUpdateGuardService(database, { now });
  const mediaStorage = options.mediaStorage;
  const autosaveRevisionLimit = options.autosaveRevisionLimit ?? 5;

  return {
    async getContent(id: string): Promise<ContentItem | undefined> {
      const row = await database.db.query.contentItems.findFirst({
        where: eq(schema.contentItems.id, id),
      });
      return row ? contentItemFromRow(row) : undefined;
    },

    async listAdminContent(): Promise<ContentItem[]> {
      const rows = await database.db
        .select()
        .from(schema.contentItems)
        .orderBy(
          desc(sql`coalesce(${schema.contentItems.publishedAt}, ${schema.contentItems.updatedAt})`),
          desc(schema.contentItems.id),
        );

      return rows.map(contentItemFromRow);
    },

    async createDraft(input: CreateDraftInput): Promise<ContentItem> {
      const timestamp = now().toISOString();
      const draft: typeof schema.contentItems.$inferInsert = {
        id: createId('content'),
        type: input.type,
        slug: input.slug,
        title: input.title,
        subtitle: input.subtitle,
        status: 'draft',
        visibility: 'private',
        listed: false,
        publishedRevisionId: undefined,
        updatedAt: timestamp,
        createdAt: timestamp,
        excerpt: input.excerpt,
        readingMinutes: input.readingMinutes,
        tagsJson: JSON.stringify(input.tags),
        bodyJson: JSON.stringify(input.body),
        category: input.category,
        series: input.series,
        location: input.location,
      };

      await database.db.insert(schema.contentItems).values(draft);
      return contentItemFromRow(draft);
    },

    async updateDraft(id: string, input: UpdateDraftInput): Promise<ContentItem> {
      const existing = await getRequiredContent(database, id);
      const update = {
        slug: existing.status === 'published' ? existing.slug : input.slug ?? existing.slug,
        title: input.title ?? existing.title,
        subtitle: input.subtitle ?? existing.subtitle,
        updatedAt: now().toISOString(),
        excerpt: input.excerpt ?? existing.excerpt,
        readingMinutes: input.readingMinutes ?? existing.readingMinutes,
        tagsJson: JSON.stringify(input.tags ?? JSON.parse(existing.tagsJson)),
        bodyJson: JSON.stringify(input.body ?? JSON.parse(existing.bodyJson)),
        category: input.category ?? existing.category,
        series: input.series ?? existing.series,
        location: input.location ?? existing.location,
      };

      await database.db
        .update(schema.contentItems)
        .set(update)
        .where(eq(schema.contentItems.id, id));

      return contentItemFromRow({ ...existing, ...update });
    },

    async autosaveDraft(id: string, input: UpdateDraftInput): Promise<ContentItem> {
      const existing = await getRequiredContent(database, id);
      const timestamp = now().toISOString();
      const update = {
        slug: existing.status === 'published' ? existing.slug : input.slug ?? existing.slug,
        title: input.title ?? existing.title,
        subtitle: input.subtitle ?? existing.subtitle,
        updatedAt: timestamp,
        excerpt: input.excerpt ?? existing.excerpt,
        readingMinutes: input.readingMinutes ?? existing.readingMinutes,
        tagsJson: JSON.stringify(input.tags ?? JSON.parse(existing.tagsJson)),
        bodyJson: JSON.stringify(input.body ?? JSON.parse(existing.bodyJson)),
        category: input.category ?? existing.category,
        series: input.series ?? existing.series,
        location: input.location ?? existing.location,
      };

      await database.db
        .update(schema.contentItems)
        .set(update)
        .where(eq(schema.contentItems.id, id));

      const updated = { ...existing, ...update };
      const revisionNo = await nextRevisionNo(database, id);
      const body = JSON.parse(updated.bodyJson) as ContentBlock[];
      await database.db.insert(schema.contentRevisions).values({
        id: createId(`revision-${id}-${revisionNo}`),
        contentId: id,
        revisionNo,
        slug: updated.slug,
        title: updated.title,
        contentMd: serializeContentBlocksToMarkdown(body),
        bodyJson: updated.bodyJson,
        excerpt: updated.excerpt,
        readingMinutes: updated.readingMinutes,
        tagsJson: updated.tagsJson,
        reason: 'autosave',
        contentHash: computeContentHash(updated.bodyJson),
        createdAt: timestamp,
      });
      await pruneAutosaveRevisions(database, id, autosaveRevisionLimit);

      return contentItemFromRow(updated);
    },

    async archiveContent(id: string): Promise<ContentItem> {
      const existing = await getRequiredContent(database, id);
      const timestamp = now().toISOString();
      const activeShareCodes = await listActiveShareCodesForContent(
        database,
        id,
        new Date(timestamp),
      );
      const update = {
        status: 'archived',
        visibility: 'private',
        listed: false,
        updatedAt: timestamp,
      };

      await database.db
        .update(schema.contentItems)
        .set(update)
        .where(eq(schema.contentItems.id, id));
      await database.db
        .delete(schema.publicTagIndex)
        .where(eq(schema.publicTagIndex.contentId, id));
      const path = getPublicPath(existing.type as PublicContentType, existing.slug);
      const cacheTags = contentInvalidationCacheTags({
        contentId: id,
        type: existing.type as PublicContentType,
        slug: existing.slug,
        shareCodes: activeShareCodes,
      });
      await cacheInvalidationEvents.recordEvent({
        type: 'content_update',
        contentId: id,
        path,
        cacheTags,
        payload: {
          operation: 'archive',
          type: existing.type,
          slug: existing.slug,
        },
      });
      await contentUpdateGuards.recordGuard({
        reason: 'archive',
        contentId: id,
        path,
        cacheTags,
        version: `archive:${update.updatedAt}`,
      });
      await revokePublicMediaVariantsForArchivedContent(
        database,
        cacheInvalidationEvents,
        {
          contentId: id,
          body: JSON.parse(existing.bodyJson) as ContentBlock[],
        },
        mediaStorage,
      );

      return contentItemFromRow({ ...existing, ...update });
    },

    async publishContent(id: string, publishOptions: PublishOptions = {}) {
      const existing = await getRequiredContent(database, id);
      const oldPath =
        existing.status === 'published' ? getPublicPath(existing.type as PublicContentType, existing.slug) : undefined;
      const slug = publishOptions.slug ?? existing.slug;
      const timestamp = now().toISOString();
      const revisionNo = await nextRevisionNo(database, id);
      const revision = {
        id: createId(`revision-${id}-${revisionNo}`),
        contentId: id,
        revisionNo,
        slug,
        title: existing.title,
        contentMd: serializeContentBlocksToMarkdown(JSON.parse(existing.bodyJson) as ContentBlock[]),
        bodyJson: existing.bodyJson,
        excerpt: existing.excerpt,
        readingMinutes: existing.readingMinutes,
        tagsJson: existing.tagsJson,
        reason: 'publish',
        contentHash: computeContentHash(existing.bodyJson),
        createdAt: timestamp,
      } satisfies typeof schema.contentRevisions.$inferInsert;
      const newPath = getPublicPath(existing.type as PublicContentType, slug);

      await database.db.insert(schema.contentRevisions).values(revision);
      await database.db
        .update(schema.contentItems)
        .set({
          slug,
          status: 'published',
          visibility: 'public',
          listed: true,
          publishedRevisionId: revision.id,
          publishedAt: existing.publishedAt ?? timestamp,
          updatedAt: timestamp,
        })
        .where(eq(schema.contentItems.id, id));

      const publicTags = await resolvePublishedPublicTagNames(
        database,
        id,
        JSON.parse(revision.tagsJson) as string[],
      );
      await refreshPublicTagIndex(database, {
        contentId: id,
        contentType: existing.type,
        contentSlug: slug,
        publishedRevisionId: revision.id,
        publishedAt: existing.publishedAt ?? timestamp,
        tags: publicTags,
      });
      await markMediaVariantRefsPublic(
        database,
        JSON.parse(revision.bodyJson) as ContentBlock[],
      );

      if (oldPath && oldPath !== newPath) {
        await database.db
          .insert(schema.contentRedirects)
          .values({
            id: createId(`redirect-${id}-${revisionNo}`),
            contentId: id,
            fromPath: oldPath,
            toPath: newPath,
            status: 301,
            createdAt: timestamp,
          })
          .onConflictDoUpdate({
            target: schema.contentRedirects.fromPath,
            set: {
              toPath: newPath,
              status: 301,
              createdAt: timestamp,
            },
          });
      }

      const cacheTags = contentInvalidationCacheTags({
        contentId: id,
        type: existing.type as PublicContentType,
        slug,
        previousSlug: oldPath && oldPath !== newPath ? existing.slug : undefined,
      });
      await cacheInvalidationEvents.recordEvent({
        type: 'content_update',
        contentId: id,
        path: newPath,
        cacheTags,
        payload: {
          operation: 'publish',
          type: existing.type,
          slug,
        },
      });
      await contentUpdateGuards.recordGuard({
        reason: 'publish',
        contentId: id,
        path: newPath,
        cacheTags,
        version: revision.id,
      });

      return {
        ...contentItemFromRow(existing),
        slug,
        status: 'published' as const,
        visibility: 'public' as const,
        listed: true,
        publishedRevisionId: revision.id,
        publishedAt: existing.publishedAt ?? timestamp,
        updatedAt: timestamp,
      };
    },

    async listRevisions(contentId: string): Promise<ContentRevision[]> {
      const rows = await database.db
        .select()
        .from(schema.contentRevisions)
        .where(eq(schema.contentRevisions.contentId, contentId))
        .orderBy(desc(schema.contentRevisions.revisionNo));

      return rows.map((row) => ({
        id: row.id,
        contentId: row.contentId,
        revisionNo: row.revisionNo,
        slug: row.slug,
        title: row.title,
        excerpt: row.excerpt,
        body: JSON.parse(row.bodyJson) as ContentBlock[],
        readingMinutes: row.readingMinutes,
        tags: JSON.parse(row.tagsJson) as string[],
        reason: row.reason as ContentRevision['reason'],
        contentHash: row.contentHash,
        createdAt: row.createdAt,
      }));
    },

    async restoreRevision(contentId: string, revisionId: string): Promise<ContentItem> {
      const existing = await getRequiredContent(database, contentId);
      const revision = await database.db.query.contentRevisions.findFirst({
        where: eq(schema.contentRevisions.id, revisionId),
      });

      if (!revision || revision.contentId !== contentId) {
        throw new Error(`Revision not found: ${revisionId}`);
      }

      const timestamp = now().toISOString();
      const revisionNo = await nextRevisionNo(database, contentId);
      const snapshot = {
        id: createId(`revision-${contentId}-${revisionNo}`),
        contentId,
        revisionNo,
        slug: existing.slug,
        title: existing.title,
        contentMd: serializeContentBlocksToMarkdown(JSON.parse(existing.bodyJson) as ContentBlock[]),
        bodyJson: existing.bodyJson,
        excerpt: existing.excerpt,
        readingMinutes: existing.readingMinutes,
        tagsJson: existing.tagsJson,
        reason: 'restore',
        contentHash: computeContentHash(existing.bodyJson),
        createdAt: timestamp,
      } satisfies typeof schema.contentRevisions.$inferInsert;
      const update = {
        slug: existing.status === 'published' ? existing.slug : revision.slug,
        title: revision.title,
        updatedAt: timestamp,
        excerpt: revision.excerpt,
        readingMinutes: revision.readingMinutes,
        tagsJson: revision.tagsJson,
        bodyJson: revision.bodyJson,
      };

      await database.db.insert(schema.contentRevisions).values(snapshot);
      await database.db
        .update(schema.contentItems)
        .set(update)
        .where(eq(schema.contentItems.id, contentId));

      return contentItemFromRow({ ...existing, ...update });
    },

    async resolveRedirect(path: string): Promise<ContentRedirect | undefined> {
      const row = await database.db.query.contentRedirects.findFirst({
        where: eq(schema.contentRedirects.fromPath, path),
      });

      if (!row) {
        return undefined;
      }

      return {
        fromPath: row.fromPath,
        toPath: row.toPath,
        status: row.status,
      };
    },
  };
}

async function refreshPublicTagIndex(
  database: ContentDatabase,
  input: {
    contentId: string;
    contentType: string;
    contentSlug: string;
    publishedRevisionId: string;
    publishedAt: string;
    tags: string[];
  },
): Promise<void> {
  await database.db
    .delete(schema.publicTagIndex)
    .where(eq(schema.publicTagIndex.contentId, input.contentId));

  const entries = createPublicTagIndexEntries(input).map((entry) => ({
    id: `${entry.contentId}:${entry.tagSlug}`,
    tagSlug: entry.tagSlug,
    tagName: entry.tagName,
    contentId: entry.contentId,
    contentType: entry.contentType,
    contentSlug: entry.contentSlug,
    publishedRevisionId: entry.publishedRevisionId,
    publishedAt: entry.publishedAt,
  }));

  if (entries.length === 0) {
    return;
  }

  await database.db.insert(schema.publicTagIndex).values(entries);
}

async function getRequiredContent(database: ContentDatabase, id: string) {
  const content = await database.db.query.contentItems.findFirst({
    where: eq(schema.contentItems.id, id),
  });

  if (!content) {
    throw new Error(`Content not found: ${id}`);
  }

  return content;
}

async function nextRevisionNo(database: ContentDatabase, contentId: string): Promise<number> {
  const latest = await database.db
    .select({ revisionNo: schema.contentRevisions.revisionNo })
    .from(schema.contentRevisions)
    .where(eq(schema.contentRevisions.contentId, contentId))
    .orderBy(desc(schema.contentRevisions.revisionNo))
    .limit(1);

  return (latest[0]?.revisionNo ?? 0) + 1;
}

async function pruneAutosaveRevisions(
  database: ContentDatabase,
  contentId: string,
  limit: number,
): Promise<void> {
  const autosaves = (await database.db
    .select()
    .from(schema.contentRevisions)
    .where(eq(schema.contentRevisions.contentId, contentId)))
    .filter((revision) => revision.reason === 'autosave')
    .sort((left, right) => right.revisionNo - left.revisionNo);
  const staleAutosaves = autosaves.slice(Math.max(0, limit));

  for (const revision of staleAutosaves) {
    await database.db
      .delete(schema.contentRevisions)
      .where(eq(schema.contentRevisions.id, revision.id));
  }
}

function contentItemFromRow(row: typeof schema.contentItems.$inferInsert): ContentItem {
  return {
    id: row.id,
    type: row.type as PublicContentType,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle ?? undefined,
    status: row.status as ContentItem['status'],
    visibility: row.visibility as ContentItem['visibility'],
    listed: row.listed ?? false,
    publishedRevisionId: row.publishedRevisionId ?? undefined,
    publishedAt: row.publishedAt ?? undefined,
    updatedAt: row.updatedAt,
    createdAt: row.createdAt,
    excerpt: row.excerpt,
    readingMinutes: row.readingMinutes,
    tags: JSON.parse(row.tagsJson) as string[],
    body: JSON.parse(row.bodyJson) as ContentBlock[],
    category: row.category ?? undefined,
    series: row.series ?? undefined,
    location: row.location ?? undefined,
  };
}

function getPublicPath(type: PublicContentType, slug: string): string {
  switch (type) {
    case 'post':
      return `/blog/${slug}/`;
    case 'knowledge':
      return `/kb/p/${slug}/`;
    case 'dynamic':
      return `/dynamics/${slug}/`;
  }
}

function contentInvalidationCacheTags({
  contentId,
  type,
  slug,
  previousSlug,
  shareCodes = [],
}: {
  contentId: string;
  type: PublicContentType;
  slug: string;
  previousSlug?: string;
  shareCodes?: string[];
}): string[] {
  return [
    `content:${contentId}`,
    `content-type:${type}`,
    `slug:${type}:${slug}`,
    previousSlug ? `slug:${type}:${previousSlug}` : undefined,
    ...shareCodes.map((shareCode) => `share:${shareCode}`),
    'search',
    'rss',
    'sitemap',
  ].filter((tag): tag is string => Boolean(tag));
}

async function listActiveShareCodesForContent(
  database: ContentDatabase,
  contentId: string,
  at: Date,
): Promise<string[]> {
  const rows = await database.db
    .select()
    .from(schema.contentShares)
    .where(eq(schema.contentShares.contentId, contentId));

  return rows
    .filter((share) => {
      if (!share.enabled || share.revokedAt) {
        return false;
      }

      return !share.expiresAt || Date.parse(share.expiresAt) > at.getTime();
    })
    .map((share) => share.shareCode);
}

async function revokePublicMediaVariantsForArchivedContent(
  database: ContentDatabase,
  cacheInvalidationEvents: ReturnType<typeof createCacheInvalidationEventService>,
  input: {
    contentId: string;
    body: ContentBlock[];
  },
  mediaStorage?: MediaStorage,
): Promise<void> {
  const refs = extractMediaVariantRefsFromContentBlocks(input.body);
  const revokedVariants = await markMediaVariantRefsPrivate(database, refs, mediaStorage);
  const revokedKeys = new Set(
    revokedVariants.map((variant) => `${variant.assetId}:${variant.variantKey}`),
  );

  for (const ref of refs) {
    if (!revokedKeys.has(`${ref.assetId}:${ref.variantKey}`)) {
      continue;
    }

    await cacheInvalidationEvents.recordEvent({
      type: 'media_update',
      contentId: input.contentId,
      path: ref.publicPath,
      cacheTags: [
        `content:${input.contentId}`,
        `media:${ref.assetId}`,
        `media-variant:${ref.assetId}:${ref.variantKey}`,
      ],
      payload: {
        operation: 'revoke_public_variant',
        assetId: ref.assetId,
        variantKey: ref.variantKey,
      },
    });
  }
}
