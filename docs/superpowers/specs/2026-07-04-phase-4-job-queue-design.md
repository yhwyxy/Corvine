# Phase 4 Job Queue Design

## Goal

Build the Phase 4 job queue foundation and connect cache invalidation events to cache purge jobs. The deliverable is a durable SQLite-backed queue with dedupe keys, lease-based atomic claiming, retry state, and tests proving that content/share changes enqueue purge work. It does not run a worker process or purge a real CDN.

## Scope

This spec covers Scope B:

- Add a generic `jobs` table.
- Add a focused job queue service for enqueueing, claiming, completing, and failing jobs.
- Add lease semantics so only one worker can claim an eligible job at a time.
- Add dedupe behavior so duplicate pending or leased purge work is not inserted repeatedly.
- Make `cache_invalidation_events.recordEvent()` enqueue a `cache_purge` job.
- Keep existing cache invalidation event records as the audit/source-of-truth layer for purge intent.

## Non-Goals

- No background daemon, scheduler, or Astro dev-server runner.
- No real CDN purge implementation.
- No Redis, KV, external broker, or extra dependency.
- No UI for inspecting jobs.
- No media variant worker yet, although the schema and service should support future job types.

## Existing Context

The project uses `@libsql/client` with Drizzle schema definitions in `src/lib/db/schema.ts` and migration SQL in `src/lib/db/client.ts`. Current services use factory functions that accept `ContentDatabase`, injectable clocks, and injectable ID generation. Cache invalidation events are recorded in `src/lib/cache/cache-invalidation-events.ts` and currently support `recordEvent()` plus `listPendingEvents()`.

The new queue should follow that local style: plain TypeScript modules, small service factories, JSON payload columns, deterministic tests against `file::memory:`, and no new dependencies.

## Data Model

Create a `jobs` table with these columns:

```sql
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  dedupe_key TEXT,
  payload_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_at TEXT NOT NULL,
  lease_owner TEXT,
  lease_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  failed_at TEXT,
  last_error TEXT
)
```

Add indexes:

```sql
CREATE UNIQUE INDEX IF NOT EXISTS jobs_active_dedupe_key_idx
  ON jobs(dedupe_key)
  WHERE dedupe_key IS NOT NULL AND status IN ('pending', 'leased');

CREATE INDEX IF NOT EXISTS jobs_status_run_priority_idx
  ON jobs(status, run_at, priority, created_at, id);

CREATE INDEX IF NOT EXISTS jobs_lease_expires_idx
  ON jobs(status, lease_expires_at);
```

`status` values are:

- `pending`: ready when `run_at <= now`.
- `leased`: currently claimed until `lease_expires_at`.
- `succeeded`: completed successfully.
- `failed`: permanently failed after max attempts or explicit terminal failure.

`type` starts with `cache_purge` and remains a string so later tasks can add `media_variant`, export, or backup jobs without changing the table.

## Service API

Add `src/lib/jobs/job-queue.ts`.

Public types:

```ts
export type JobStatus = 'pending' | 'leased' | 'succeeded' | 'failed';
export type JobType = 'cache_purge' | string;

export interface Job {
  id: string;
  type: JobType;
  status: JobStatus;
  priority: number;
  dedupeKey?: string;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
  runAt: string;
  leaseOwner?: string;
  leaseExpiresAt?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  failedAt?: string;
  lastError?: string;
}
```

Factory:

```ts
export function createJobQueue(
  database: ContentDatabase,
  options?: {
    now?: () => Date;
    createId?: () => string;
  },
): JobQueue
```

Methods:

- `enqueueJob(input)`: inserts a pending job. If an active `dedupeKey` already exists, returns the existing active job.
- `claimNextJob(input)`: atomically claims the highest-priority eligible job for a worker and returns `undefined` when no work is available.
- `completeJob(id, input)`: succeeds a job only when it is currently leased by `input.workerId`.
- `failJob(id, input)`: either requeues with a retry delay or marks permanently failed when attempts have reached `maxAttempts`.
- `listJobs(filter?)`: returns jobs for tests and future admin diagnostics.

The queue service owns all row-to-domain mapping and JSON parsing. Callers should not manipulate the `jobs` table directly.

## Enqueue Behavior

`enqueueJob()` defaults:

- `status`: `pending`
- `priority`: `0`
- `runAt`: `now`
- `attempts`: `0`
- `maxAttempts`: `3`
- `payload`: `{}`

If an active duplicate exists for the same `dedupeKey`, return that existing job. Active means `pending` or `leased`. Completed and permanently failed rows do not block future enqueue calls, because a later publish/archive/share event should be allowed to request fresh purge work.

## Claim Behavior

`claimNextJob()` must be atomic. Use a single SQLite/libSQL write statement that both selects and updates the eligible row:

```sql
UPDATE jobs
SET
  status = 'leased',
  lease_owner = ?,
  lease_expires_at = ?,
  attempts = attempts + 1,
  updated_at = ?
WHERE id = (
  SELECT id
  FROM jobs
  WHERE
    (
      status = 'pending'
      AND run_at <= ?
    )
    OR (
      status = 'leased'
      AND lease_expires_at <= ?
    )
  ORDER BY priority DESC, run_at ASC, created_at ASC, id ASC
  LIMIT 1
)
RETURNING *
```

This prevents two workers from successfully claiming the same unexpired lease. Expired leases are eligible for reclaim.

## Complete And Fail Behavior

`completeJob(id, { workerId })`:

- Only updates rows where `id` matches, `status = 'leased'`, and `lease_owner = workerId`.
- Sets `status = 'succeeded'`, clears lease fields, sets `completed_at`, and updates `updated_at`.
- Returns the updated job.
- Returns `undefined` for stale worker ownership so a future worker loop can handle races idempotently.

`failJob(id, { workerId, error, retryDelaySeconds })`:

- Only updates a currently leased row owned by `workerId`.
- If `attempts < maxAttempts`, sets `status = 'pending'`, clears lease fields, stores `last_error`, and sets `run_at = now + retryDelaySeconds`.
- If `attempts >= maxAttempts`, sets `status = 'failed'`, clears lease fields, stores `last_error`, and sets `failed_at`.
- Returns the updated job or `undefined` for stale worker ownership.

`attempts` is incremented at claim time. This means a job with `maxAttempts = 3` can be claimed at most three times before the third failure becomes terminal.

## Cache Invalidation Integration

`createCacheInvalidationEventService()` gains an optional `jobQueue` dependency. If omitted, it creates one with the same database and `now` clock via `createJobQueue(database, { now })`. Tests that need deterministic job ids should inject a job queue with its own `createId`.

After `recordEvent()` inserts a cache invalidation event, it enqueues:

```ts
{
  type: 'cache_purge',
  dedupeKey: input.path
    ? `cache-purge:path:${input.path}`
    : `cache-purge:event:${event.id}`,
  payload: {
    cacheInvalidationEventId: event.id,
    eventType: event.type,
    contentId: event.contentId,
    shareCode: event.shareCode,
    path: event.path,
    cacheTags: event.cacheTags,
    eventPayload: event.payload,
  },
}
```

Path-based dedupe keeps repeated writes to the same public path from flooding the queue while a purge is still pending or leased. Events without a path use the event id so they remain durable and distinct.

The service should return the same `CacheInvalidationEvent` shape as today. It should not expose the queued job in the return value unless a later UI/API needs it.

## Error Handling

If event insertion succeeds but job enqueue fails, `recordEvent()` should reject. This keeps tests and admin flows honest: a cache invalidation event without purge work is not a complete write for Scope B.

The implementation should insert the event before enqueueing the job. A later Phase 4 task may wrap event/job writes in a transaction, but this task should avoid broad transaction refactors unless tests expose a real need.

## Testing

Use strict TDD.

Job queue service tests:

- Enqueue creates a pending job with JSON payload and default scheduling fields.
- Active `dedupeKey` returns the existing pending or leased job.
- A completed job with the same `dedupeKey` does not block a fresh enqueue.
- `claimNextJob()` leases the highest-priority eligible job.
- A second worker cannot claim an unexpired leased job.
- An expired lease can be claimed again.
- `completeJob()` only succeeds for the lease owner.
- `failJob()` requeues before max attempts and permanently fails at max attempts.

Cache integration tests:

- Recording a cache invalidation event creates a `cache_purge` job with the expected payload.
- Repeated event writes for the same path dedupe into one active purge job.
- Existing content publish/archive/share tests assert the purge job exists in addition to the event.

Full verification:

- `npm test`
- `npm run check`
- `npm run build`

## Rollout

This is a schema and service-layer change only. Existing public routes and admin APIs keep their current behavior except that cache invalidation event writes also create queued purge jobs. There is no runtime worker, so no external service credentials or deployment changes are required.

After implementation, rebuild the codebase-memory index so the new `jobs` service and cache integration are discoverable.
