import { and, desc, eq, gt, or } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import {
  defaultContentUpdateGuardIndex,
  recordGuardToIndex,
  type ContentUpdateGuardIndex,
} from './content-update-guard-index.ts';

export type ContentUpdateGuardReason =
  | 'publish'
  | 'archive'
  | 'share_create'
  | 'share_revoke';

export interface ContentUpdateGuard {
  id: string;
  reason: ContentUpdateGuardReason;
  contentId?: string;
  shareCode?: string;
  path?: string;
  cacheTags: string[];
  version: string;
  createdAt: string;
  expiresAt: string;
}

export interface RecordContentUpdateGuardInput {
  reason: ContentUpdateGuardReason;
  contentId?: string;
  shareCode?: string;
  path?: string;
  cacheTags?: string[];
  version: string;
  ttlSeconds?: number;
}

export interface FindActiveContentUpdateGuardInput {
  contentId?: string;
  shareCode?: string;
  path?: string;
}

export interface ContentUpdateGuardService {
  recordGuard(input: RecordContentUpdateGuardInput): Promise<ContentUpdateGuard>;
  findActiveGuard(
    input: FindActiveContentUpdateGuardInput,
  ): Promise<ContentUpdateGuard | undefined>;
  listActiveGuards(): Promise<ContentUpdateGuard[]>;
}

export interface ContentUpdateGuardServiceOptions {
  now?: () => Date;
  createId?: () => string;
  defaultTtlSeconds?: number;
  index?: ContentUpdateGuardIndex;
}

type ContentUpdateGuardRow = typeof schema.contentUpdateGuards.$inferSelect;

export function createContentUpdateGuardService(
  database: ContentDatabase,
  options: ContentUpdateGuardServiceOptions = {},
): ContentUpdateGuardService {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? (() => `content-guard-${crypto.randomUUID()}`);
  const defaultTtlSeconds = options.defaultTtlSeconds ?? 30;
  const index = options.index ?? defaultContentUpdateGuardIndex;

  return {
    async recordGuard(input) {
      const timestamp = now().toISOString();
      const expiresAt = new Date(
        now().getTime() + (input.ttlSeconds ?? defaultTtlSeconds) * 1000,
      ).toISOString();
      const row = {
        id: createId(),
        reason: input.reason,
        contentId: input.contentId ?? null,
        shareCode: input.shareCode ?? null,
        path: input.path ?? null,
        cacheTagsJson: JSON.stringify(input.cacheTags ?? []),
        version: input.version,
        createdAt: timestamp,
        expiresAt,
      } satisfies typeof schema.contentUpdateGuards.$inferInsert;

      await database.db.insert(schema.contentUpdateGuards).values(row);
      const guard = contentUpdateGuardFromRow(row);
      await recordGuardToIndex(index, guard);
      return guard;
    },

    async findActiveGuard(input) {
      const match = or(
        input.contentId
          ? eq(schema.contentUpdateGuards.contentId, input.contentId)
          : undefined,
        input.shareCode
          ? eq(schema.contentUpdateGuards.shareCode, input.shareCode)
          : undefined,
        input.path ? eq(schema.contentUpdateGuards.path, input.path) : undefined,
      );

      if (!match) {
        return undefined;
      }

      const row = await database.db.query.contentUpdateGuards.findFirst({
        where: and(gt(schema.contentUpdateGuards.expiresAt, now().toISOString()), match),
        orderBy: [
          desc(schema.contentUpdateGuards.createdAt),
          desc(schema.contentUpdateGuards.id),
        ],
      });

      return row ? contentUpdateGuardFromRow(row) : undefined;
    },

    async listActiveGuards() {
      const rows = await database.db
        .select()
        .from(schema.contentUpdateGuards)
        .where(gt(schema.contentUpdateGuards.expiresAt, now().toISOString()))
        .orderBy(
          desc(schema.contentUpdateGuards.createdAt),
          desc(schema.contentUpdateGuards.id),
        );

      return rows.map(contentUpdateGuardFromRow);
    },
  };
}

function contentUpdateGuardFromRow(row: ContentUpdateGuardRow): ContentUpdateGuard {
  return {
    id: row.id,
    reason: row.reason as ContentUpdateGuardReason,
    contentId: row.contentId ?? undefined,
    shareCode: row.shareCode ?? undefined,
    path: row.path ?? undefined,
    cacheTags: JSON.parse(row.cacheTagsJson) as string[],
    version: row.version,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  };
}
