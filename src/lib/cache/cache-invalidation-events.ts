import { and, asc, eq, inArray } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createJobQueue, type JobQueue } from '../jobs/job-queue.ts';

export type CacheInvalidationEventType = 'content_update' | 'share_update' | 'media_update';
export type CacheInvalidationEventStatus = 'pending' | 'processing' | 'done' | 'failed';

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

export interface CacheInvalidationEventService {
  recordEvent(input: CreateCacheInvalidationEventInput): Promise<CacheInvalidationEvent>;
  listPendingEvents(): Promise<CacheInvalidationEvent[]>;
  getEvent(id: string): Promise<CacheInvalidationEvent | undefined>;
  markProcessing(id: string): Promise<CacheInvalidationEvent | undefined>;
  markDone(id: string): Promise<CacheInvalidationEvent | undefined>;
  markFailed(id: string, error: string): Promise<CacheInvalidationEvent | undefined>;
}

type CacheInvalidationEventRow = typeof schema.cacheInvalidationEvents.$inferSelect;

export function createCacheInvalidationEventService(
  database: ContentDatabase,
  options: CacheInvalidationEventServiceOptions = {},
): CacheInvalidationEventService {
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

    async getEvent(id: string): Promise<CacheInvalidationEvent | undefined> {
      const row = await database.db.query.cacheInvalidationEvents.findFirst({
        where: eq(schema.cacheInvalidationEvents.id, id),
      });

      return row ? cacheInvalidationEventFromRow(row) : undefined;
    },

    async markProcessing(id: string): Promise<CacheInvalidationEvent | undefined> {
      const [row] = await database.db
        .update(schema.cacheInvalidationEvents)
        .set({
          status: 'processing',
          processedAt: null,
          error: null,
        })
        .where(
          and(
            eq(schema.cacheInvalidationEvents.id, id),
            inArray(schema.cacheInvalidationEvents.status, ['pending', 'processing']),
          ),
        )
        .returning();

      return row ? cacheInvalidationEventFromRow(row) : undefined;
    },

    async markDone(id: string): Promise<CacheInvalidationEvent | undefined> {
      const [row] = await database.db
        .update(schema.cacheInvalidationEvents)
        .set({
          status: 'done',
          processedAt: now().toISOString(),
          error: null,
        })
        .where(
          and(
            eq(schema.cacheInvalidationEvents.id, id),
            eq(schema.cacheInvalidationEvents.status, 'processing'),
          ),
        )
        .returning();

      return row ? cacheInvalidationEventFromRow(row) : undefined;
    },

    async markFailed(id: string, error: string): Promise<CacheInvalidationEvent | undefined> {
      const [row] = await database.db
        .update(schema.cacheInvalidationEvents)
        .set({
          status: 'failed',
          processedAt: now().toISOString(),
          error,
        })
        .where(
          and(
            eq(schema.cacheInvalidationEvents.id, id),
            eq(schema.cacheInvalidationEvents.status, 'processing'),
          ),
        )
        .returning();

      return row ? cacheInvalidationEventFromRow(row) : undefined;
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
