import { asc, eq } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createJobQueue, type JobQueue } from '../jobs/job-queue.ts';

export type CacheInvalidationEventType = 'content_update' | 'share_update';
export type CacheInvalidationEventStatus = 'pending' | 'processed' | 'failed';

export interface CacheInvalidationEvent {
  id: string;
  type: CacheInvalidationEventType;
  status: CacheInvalidationEventStatus;
  contentId?: string;
  shareCode?: string;
  path?: string;
  cacheTags: string[];
  payload: Record<string, unknown>;
  createdAt: string;
  processedAt?: string;
  error?: string;
}

export interface CreateCacheInvalidationEventInput {
  type: CacheInvalidationEventType;
  contentId?: string;
  shareCode?: string;
  path?: string;
  cacheTags?: string[];
  payload?: Record<string, unknown>;
}

export interface CacheInvalidationEventServiceOptions {
  now?: () => Date;
  createId?: () => string;
  jobQueue?: JobQueue;
}

type CacheInvalidationEventRow = typeof schema.cacheInvalidationEvents.$inferSelect;

export function createCacheInvalidationEventService(
  database: ContentDatabase,
  options: CacheInvalidationEventServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? (() => `cache-event-${crypto.randomUUID()}`);
  const jobQueue = options.jobQueue ?? createJobQueue(database, { now });

  return {
    async recordEvent(input: CreateCacheInvalidationEventInput): Promise<CacheInvalidationEvent> {
      const event = {
        id: createId(),
        type: input.type,
        status: 'pending',
        contentId: input.contentId ?? null,
        shareCode: input.shareCode ?? null,
        path: input.path ?? null,
        cacheTagsJson: JSON.stringify(input.cacheTags ?? []),
        payloadJson: JSON.stringify(input.payload ?? {}),
        createdAt: now().toISOString(),
        processedAt: null,
        error: null,
      } satisfies typeof schema.cacheInvalidationEvents.$inferInsert;

      await database.db.insert(schema.cacheInvalidationEvents).values(event);
      const cacheInvalidationEvent = cacheInvalidationEventFromRow(event);
      await jobQueue.enqueueJob({
        type: 'cache_purge',
        dedupeKey: cacheInvalidationEvent.path
          ? `cache-purge:path:${cacheInvalidationEvent.path}`
          : `cache-purge:event:${cacheInvalidationEvent.id}`,
        payload: {
          cacheInvalidationEventId: cacheInvalidationEvent.id,
          eventType: cacheInvalidationEvent.type,
          contentId: cacheInvalidationEvent.contentId,
          shareCode: cacheInvalidationEvent.shareCode,
          path: cacheInvalidationEvent.path,
          cacheTags: cacheInvalidationEvent.cacheTags,
          eventPayload: cacheInvalidationEvent.payload,
        },
      });

      return cacheInvalidationEvent;
    },

    async listPendingEvents(): Promise<CacheInvalidationEvent[]> {
      const rows = await database.db
        .select()
        .from(schema.cacheInvalidationEvents)
        .where(eq(schema.cacheInvalidationEvents.status, 'pending'))
        .orderBy(
          asc(schema.cacheInvalidationEvents.createdAt),
          asc(schema.cacheInvalidationEvents.id),
        );

      return rows.map(cacheInvalidationEventFromRow);
    },
  };
}

function cacheInvalidationEventFromRow(
  row: CacheInvalidationEventRow,
): CacheInvalidationEvent {
  return {
    id: row.id,
    type: row.type as CacheInvalidationEventType,
    status: row.status as CacheInvalidationEventStatus,
    contentId: row.contentId ?? undefined,
    shareCode: row.shareCode ?? undefined,
    path: row.path ?? undefined,
    cacheTags: JSON.parse(row.cacheTagsJson) as string[],
    payload: JSON.parse(row.payloadJson) as Record<string, unknown>,
    createdAt: row.createdAt,
    processedAt: row.processedAt ?? undefined,
    error: row.error ?? undefined,
  };
}
