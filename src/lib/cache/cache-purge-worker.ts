import { eq } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createJobQueue, type JobQueue } from '../jobs/job-queue.ts';
import {
  createCacheInvalidationEventService,
  type CacheInvalidationEventService,
} from './cache-invalidation-events.ts';
import {
  createConfiguredCacheInvalidator,
  type CacheInvalidator,
} from './cache-invalidator.ts';

export type CachePurgeWorkerRunResult =
  | {
      status: 'idle';
    }
  | {
      status: 'succeeded';
      jobId: string;
      cacheInvalidationEventId: string;
    }
  | {
      status: 'failed_retryable' | 'failed_terminal';
      jobId: string;
      cacheInvalidationEventId?: string;
      error: string;
    };

export interface CachePurgeWorkerOptions {
  workerId?: string;
  leaseSeconds?: number;
  retryDelaySeconds?: number;
  invalidator?: CacheInvalidator;
  jobQueue?: JobQueue;
  cacheInvalidationEvents?: CacheInvalidationEventService;
  now?: () => Date;
}

export interface CachePurgeWorker {
  runOnce(): Promise<CachePurgeWorkerRunResult>;
}

export function createCachePurgeWorker(
  database: ContentDatabase,
  options: CachePurgeWorkerOptions = {},
): CachePurgeWorker {
  const now = options.now ?? (() => new Date());
  const workerId = options.workerId ?? `cache-purge-worker-${crypto.randomUUID()}`;
  const leaseSeconds = options.leaseSeconds ?? 30;
  const retryDelaySeconds = options.retryDelaySeconds ?? 60;
  const jobQueue = options.jobQueue ?? createJobQueue(database, { now });
  const cacheInvalidationEvents =
    options.cacheInvalidationEvents ??
    createCacheInvalidationEventService(database, { now, jobQueue });
  const invalidator = options.invalidator ?? createConfiguredCacheInvalidator();

  return {
    async runOnce(): Promise<CachePurgeWorkerRunResult> {
      const job = await jobQueue.claimNextJob({
        type: 'cache_purge',
        workerId,
        leaseSeconds,
      });

      if (!job) {
        return { status: 'idle' };
      }

      const eventId = readCacheInvalidationEventId(job.payload);

      try {
        if (!eventId) {
          throw new Error('cache purge job is missing cacheInvalidationEventId');
        }

        const event = await cacheInvalidationEvents.getEvent(eventId);
        if (!event) {
          throw new Error(`cache invalidation event not found: ${eventId}`);
        }

        await cacheInvalidationEvents.markProcessing(event.id);

        if (event.path) {
          await invalidator.purgeByPath(event.path);
        }
        if (event.cacheTags.length > 0) {
          await invalidator.purgeByTags(event.cacheTags);
        }

        await cacheInvalidationEvents.markDone(event.id);
        await jobQueue.completeJob(job.id, { workerId });

        return {
          status: 'succeeded',
          jobId: job.id,
          cacheInvalidationEventId: event.id,
        };
      } catch (error) {
        const message = errorMessage(error);
        const failedJob = await jobQueue.failJob(job.id, {
          workerId,
          error: message,
          retryDelaySeconds,
        });

        if (eventId) {
          if (failedJob?.status === 'failed') {
            await cacheInvalidationEvents.markFailed(eventId, message);
          } else {
            await markEventRetryable(database, eventId, message);
          }
        }

        return {
          status: failedJob?.status === 'failed' ? 'failed_terminal' : 'failed_retryable',
          jobId: job.id,
          cacheInvalidationEventId: eventId,
          error: message,
        };
      }
    },
  };
}

function readCacheInvalidationEventId(payload: Record<string, unknown>): string | undefined {
  return typeof payload.cacheInvalidationEventId === 'string'
    ? payload.cacheInvalidationEventId
    : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function markEventRetryable(
  database: ContentDatabase,
  id: string,
  error: string,
): Promise<void> {
  await database.db
    .update(schema.cacheInvalidationEvents)
    .set({
      status: 'pending',
      processedAt: null,
      error,
    })
    .where(eq(schema.cacheInvalidationEvents.id, id));
}
