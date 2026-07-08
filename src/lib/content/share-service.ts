import { desc, eq } from 'drizzle-orm';
import { hashPassword, verifyPassword } from '../auth/password.ts';
import { createCacheInvalidationEventService } from '../cache/cache-invalidation-events.ts';
import { createContentUpdateGuardService } from '../cache/content-update-guards.ts';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { canViewContent } from './policy.ts';
import type { ContentBlock, ContentItem, ContentShare, PublicContentType } from './types.ts';

type ContentRow = typeof schema.contentItems.$inferSelect;
type RevisionRow = typeof schema.contentRevisions.$inferSelect;
type ShareRow = typeof schema.contentShares.$inferSelect;

export interface ContentShareServiceOptions {
  now?: () => Date;
  createId?: () => string;
  createShareCode?: () => string;
  cacheInvalidationEvents?: ReturnType<typeof createCacheInvalidationEventService>;
  contentUpdateGuards?: ReturnType<typeof createContentUpdateGuardService>;
}

export interface CreateShareInput {
  password?: string;
  expiresAt?: string;
  listed?: boolean;
}

export interface VerifyShareAccessInput {
  shareCode: string;
  password?: string;
  now?: Date;
}

export interface ShareAccess {
  content: ContentItem;
  share: ContentShare;
}

export function createContentShareService(
  database: ContentDatabase,
  options: ContentShareServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? (() => `share-${crypto.randomUUID()}`);
  const createShareCode = options.createShareCode ?? createRandomShareCode;
  const cacheInvalidationEvents =
    options.cacheInvalidationEvents ?? createCacheInvalidationEventService(database, { now });
  const contentUpdateGuards =
    options.contentUpdateGuards ?? createContentUpdateGuardService(database, { now });

  return {
    async createShare(contentId: string, input: CreateShareInput = {}): Promise<ContentShare> {
      const content = await database.db.query.contentItems.findFirst({
        where: eq(schema.contentItems.id, contentId),
      });

      if (!content) {
        throw new Error(`Content not found: ${contentId}`);
      }

      if (content.status !== 'published') {
        throw new Error('Only published content can be shared');
      }

      const passwordProtected = Boolean(input.password);
      const timestamp = now().toISOString();
      const share = {
        id: createId(),
        contentId,
        shareCode: createShareCode(),
        enabled: true,
        listed: input.listed ?? false,
        passwordProtected,
        passwordHash: input.password ? await hashPassword(input.password) : undefined,
        expiresAt: input.expiresAt,
        revokedAt: undefined,
        createdAt: timestamp,
        updatedAt: timestamp,
      } satisfies typeof schema.contentShares.$inferInsert;

      await database.client.batch([
        ...(content.visibility === 'private'
          ? [
              {
                sql: `UPDATE content_items
                  SET visibility = 'unlisted', listed = 0, updated_at = ?
                  WHERE id = ? AND status = 'published' AND visibility = 'private'`,
                args: [timestamp, contentId],
              },
            ]
          : []),
        {
          sql: `INSERT INTO content_shares (
            id,
            content_id,
            share_code,
            enabled,
            listed,
            password_protected,
            password_hash,
            expires_at,
            revoked_at,
            created_at,
            updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            share.id,
            share.contentId,
            share.shareCode,
            share.enabled ? 1 : 0,
            share.listed ? 1 : 0,
            share.passwordProtected ? 1 : 0,
            share.passwordHash ?? null,
            share.expiresAt ?? null,
            share.revokedAt ?? null,
            share.createdAt,
            share.updatedAt,
          ],
        },
      ], 'write');
      const path = getSharePath(share.shareCode);
      const cacheTags = shareInvalidationCacheTags(contentId, share.shareCode);
      await cacheInvalidationEvents.recordEvent({
        type: 'share_update',
        contentId,
        shareCode: share.shareCode,
        path,
        cacheTags,
        payload: {
          operation: 'create',
          contentId,
        },
      });
      await contentUpdateGuards.recordGuard({
        reason: 'share_create',
        contentId,
        shareCode: share.shareCode,
        path,
        cacheTags,
        version: `share:${share.shareCode}:create:${timestamp}`,
      });
      return contentShareFromRow(share);
    },

    async listContentShares(contentId: string): Promise<ContentShare[]> {
      const rows = await database.db
        .select()
        .from(schema.contentShares)
        .where(eq(schema.contentShares.contentId, contentId))
        .orderBy(desc(schema.contentShares.id));

      return rows.map(contentShareFromRow);
    },

    async getActiveShare(shareCode: string, at = now()): Promise<ContentShare | undefined> {
      const share = await database.db.query.contentShares.findFirst({
        where: eq(schema.contentShares.shareCode, shareCode),
      });

      if (!share) {
        return undefined;
      }

      if (!isActiveShare(share, at)) {
        return undefined;
      }

      return contentShareFromRow(share);
    },

    async verifyShareAccess(input: VerifyShareAccessInput): Promise<ShareAccess | undefined> {
      const at = input.now ?? now();
      const share = await database.db.query.contentShares.findFirst({
        where: eq(schema.contentShares.shareCode, input.shareCode),
      });

      if (!share || !isActiveShare(share, at)) {
        return undefined;
      }

      if (share.passwordProtected) {
        if (!input.password || !share.passwordHash) {
          return undefined;
        }

        const passwordMatches = await verifyPassword(input.password, share.passwordHash);
        if (!passwordMatches) {
          return undefined;
        }
      }

      const row = await database.db.query.contentItems.findFirst({
        where: eq(schema.contentItems.id, share.contentId),
      });

      if (!row) {
        return undefined;
      }

      const content = await publicContentFromRow(database, row);
      const contentShare = contentShareFromRow(share);

      if (!canViewContent({ content, share: contentShare, now: at })) {
        return undefined;
      }

      return { content, share: contentShare };
    },

    async revokeShare(shareCode: string): Promise<ContentShare | undefined> {
      const share = await database.db.query.contentShares.findFirst({
        where: eq(schema.contentShares.shareCode, shareCode),
      });

      if (!share) {
        return undefined;
      }

      const timestamp = now().toISOString();
      const revoked = {
        ...share,
        enabled: false,
        revokedAt: timestamp,
        updatedAt: timestamp,
      };

      await database.db
        .update(schema.contentShares)
        .set({
          enabled: false,
          revokedAt: timestamp,
          updatedAt: timestamp,
        })
        .where(eq(schema.contentShares.shareCode, shareCode));
      const path = getSharePath(share.shareCode);
      const cacheTags = shareInvalidationCacheTags(share.contentId, share.shareCode);
      await cacheInvalidationEvents.recordEvent({
        type: 'share_update',
        contentId: share.contentId,
        shareCode: share.shareCode,
        path,
        cacheTags,
        payload: {
          operation: 'revoke',
          contentId: share.contentId,
        },
      });
      await contentUpdateGuards.recordGuard({
        reason: 'share_revoke',
        contentId: share.contentId,
        shareCode: share.shareCode,
        path,
        cacheTags,
        version: `share:${share.shareCode}:revoke:${timestamp}`,
      });

      return contentShareFromRow(revoked);
    },
  };
}

function isActiveShare(share: ShareRow, now: Date): boolean {
  if (!share.enabled || share.revokedAt) {
    return false;
  }

  if (share.expiresAt && Date.parse(share.expiresAt) <= now.getTime()) {
    return false;
  }

  return true;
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
    return contentItemFromRow(row);
  }

  return contentItemFromRow(row, revision);
}

function contentItemFromRow(row: ContentRow, revision?: RevisionRow): ContentItem {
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

function contentShareFromRow(row: ShareRow | typeof schema.contentShares.$inferInsert): ContentShare {
  return {
    id: row.id,
    contentId: row.contentId,
    shareCode: row.shareCode,
    enabled: row.enabled ?? true,
    listed: row.listed ?? false,
    passwordProtected: row.passwordProtected ?? false,
    expiresAt: row.expiresAt ?? undefined,
    revokedAt: row.revokedAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function createRandomShareCode(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(12)))
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

function getSharePath(shareCode: string): string {
  return `/p/${shareCode}/`;
}

function shareInvalidationCacheTags(contentId: string, shareCode: string): string[] {
  return [`share:${shareCode}`, `content:${contentId}`];
}
