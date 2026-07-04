# Phase 4 Job Queue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a SQLite-backed job queue foundation and enqueue `cache_purge` jobs from cache invalidation events.

**Architecture:** Add a generic `jobs` table to the existing Drizzle/libSQL content database, then expose all queue operations through `src/lib/jobs/job-queue.ts`. Cache invalidation events remain the source-of-truth audit records; recording one also enqueues a deduped `cache_purge` job.

**Tech Stack:** Astro 7, TypeScript, Node test runner, `@libsql/client`, Drizzle ORM, SQLite/libSQL.

## Global Constraints

- Scope is Phase 4 Scope B: generic jobs table/service plus cache invalidation to purge job integration.
- Do not add a worker daemon, scheduler, UI, Redis/KV, or CDN purge implementation.
- Use strict TDD: write failing tests, verify RED, implement minimal code, verify GREEN.
- Prefer existing service factory style with `ContentDatabase`, injectable `now`, and injectable `createId`.
- Keep public/admin route behavior unchanged except that cache invalidation writes also create queued purge jobs.
- Rebuild codebase-memory index after implementation.

---

## File Structure

- Create `src/lib/jobs/job-queue.ts`: queue types, service factory, row mapping, enqueue/claim/complete/fail/list methods.
- Create `src/lib/jobs/job-queue.test.ts`: focused queue behavior tests.
- Modify `src/lib/db/schema.ts`: add `jobs` Drizzle table.
- Modify `src/lib/db/client.ts`: add `jobs` migration SQL and indexes.
- Modify `src/lib/cache/cache-invalidation-events.ts`: inject or create a job queue and enqueue `cache_purge` jobs after event insert.
- Modify `src/lib/cache/cache-invalidation-events.test.ts`: assert event recording creates and dedupes purge jobs.
- Modify `src/lib/content/content-service.test.ts`: assert publish/archive flows create purge jobs.
- Modify `src/lib/content/share-service.test.ts`: assert create/revoke share flows create purge jobs.
- Modify `src/lib/content/admin-content-api.test.ts`: assert admin publish API creates purge jobs.

## Task 1: Jobs Schema And Queue Service

**Files:**
- Create: `src/lib/jobs/job-queue.test.ts`
- Create: `src/lib/jobs/job-queue.ts`
- Modify: `src/lib/db/schema.ts`
- Modify: `src/lib/db/client.ts`

**Interfaces:**
- Consumes: `ContentDatabase` from `src/lib/db/client.ts`; `schema.jobs` from `src/lib/db/schema.ts`.
- Produces: `createJobQueue(database, options)`, `Job`, `JobStatus`, `JobType`, `JobQueue`.

- [ ] **Step 1: Write the failing queue service tests**

Add `src/lib/jobs/job-queue.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { createContentDatabase, migrateContentDatabase } from '../db/client.ts';
import { createJobQueue } from './job-queue.ts';

async function createQueueFixture(initialNow = '2026-07-04T10:00:00.000Z') {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let id = 0;
  let currentNow = initialNow;
  const queue = createJobQueue(database, {
    now: () => new Date(currentNow),
    createId: () => {
      id += 1;
      return `job-${id}`;
    },
  });

  return {
    database,
    queue,
    setNow(value: string) {
      currentNow = value;
    },
  };
}

test('job queue enqueues pending jobs with default scheduling fields', async () => {
  const { queue } = await createQueueFixture();

  const job = await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/one/',
    payload: { path: '/blog/one/', cacheTags: ['content:1'] },
  });

  assert.deepEqual(job, {
    id: 'job-1',
    type: 'cache_purge',
    status: 'pending',
    priority: 0,
    dedupeKey: 'cache-purge:path:/blog/one/',
    payload: { path: '/blog/one/', cacheTags: ['content:1'] },
    attempts: 0,
    maxAttempts: 3,
    runAt: '2026-07-04T10:00:00.000Z',
    leaseOwner: undefined,
    leaseExpiresAt: undefined,
    createdAt: '2026-07-04T10:00:00.000Z',
    updatedAt: '2026-07-04T10:00:00.000Z',
    completedAt: undefined,
    failedAt: undefined,
    lastError: undefined,
  });
});

test('job queue dedupes active jobs but allows a fresh job after completion', async () => {
  const { queue, setNow } = await createQueueFixture();

  const first = await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/one/',
    payload: { path: '/blog/one/' },
  });
  const duplicate = await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/one/',
    payload: { path: '/blog/one/', later: true },
  });
  const claimed = await queue.claimNextJob({ workerId: 'worker-a', leaseSeconds: 30 });
  assert.ok(claimed);
  await queue.completeJob(claimed.id, { workerId: 'worker-a' });

  setNow('2026-07-04T10:01:00.000Z');
  const fresh = await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/one/',
    payload: { path: '/blog/one/', later: true },
  });

  assert.equal(duplicate.id, first.id);
  assert.equal(fresh.id, 'job-2');
  assert.equal(fresh.status, 'pending');
});

test('job queue atomically claims the highest-priority eligible job once', async () => {
  const { queue } = await createQueueFixture();

  await queue.enqueueJob({
    type: 'cache_purge',
    priority: 0,
    dedupeKey: 'cache-purge:path:/blog/low/',
    payload: { path: '/blog/low/' },
  });
  await queue.enqueueJob({
    type: 'cache_purge',
    priority: 10,
    dedupeKey: 'cache-purge:path:/blog/high/',
    payload: { path: '/blog/high/' },
  });

  const firstClaim = await queue.claimNextJob({ workerId: 'worker-a', leaseSeconds: 30 });
  const secondWorkerClaim = await queue.claimNextJob({ workerId: 'worker-b', leaseSeconds: 30 });

  assert.equal(firstClaim?.id, 'job-2');
  assert.equal(firstClaim?.status, 'leased');
  assert.equal(firstClaim?.attempts, 1);
  assert.equal(firstClaim?.leaseOwner, 'worker-a');
  assert.equal(firstClaim?.leaseExpiresAt, '2026-07-04T10:00:30.000Z');
  assert.equal(secondWorkerClaim?.id, 'job-1');
});

test('job queue lets expired leases be claimed again', async () => {
  const { queue, setNow } = await createQueueFixture();

  await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/lease/',
    payload: { path: '/blog/lease/' },
  });
  await queue.claimNextJob({ workerId: 'worker-a', leaseSeconds: 30 });
  assert.equal(await queue.claimNextJob({ workerId: 'worker-b', leaseSeconds: 30 }), undefined);

  setNow('2026-07-04T10:00:31.000Z');
  const reclaimed = await queue.claimNextJob({ workerId: 'worker-b', leaseSeconds: 30 });

  assert.equal(reclaimed?.id, 'job-1');
  assert.equal(reclaimed?.attempts, 2);
  assert.equal(reclaimed?.leaseOwner, 'worker-b');
  assert.equal(reclaimed?.leaseExpiresAt, '2026-07-04T10:01:01.000Z');
});

test('job queue only completes jobs for the lease owner', async () => {
  const { queue } = await createQueueFixture();

  await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/complete/',
    payload: { path: '/blog/complete/' },
  });
  const claimed = await queue.claimNextJob({ workerId: 'worker-a', leaseSeconds: 30 });
  assert.ok(claimed);

  const staleComplete = await queue.completeJob(claimed.id, { workerId: 'worker-b' });
  const completed = await queue.completeJob(claimed.id, { workerId: 'worker-a' });

  assert.equal(staleComplete, undefined);
  assert.equal(completed?.status, 'succeeded');
  assert.equal(completed?.leaseOwner, undefined);
  assert.equal(completed?.leaseExpiresAt, undefined);
  assert.equal(completed?.completedAt, '2026-07-04T10:00:00.000Z');
});

test('job queue retries failed jobs before max attempts and fails terminally at max attempts', async () => {
  const { queue, setNow } = await createQueueFixture();

  await queue.enqueueJob({
    type: 'cache_purge',
    dedupeKey: 'cache-purge:path:/blog/retry/',
    payload: { path: '/blog/retry/' },
    maxAttempts: 2,
  });
  const firstClaim = await queue.claimNextJob({ workerId: 'worker-a', leaseSeconds: 30 });
  assert.ok(firstClaim);

  const retry = await queue.failJob(firstClaim.id, {
    workerId: 'worker-a',
    error: 'temporary failure',
    retryDelaySeconds: 60,
  });
  assert.equal(retry?.status, 'pending');
  assert.equal(retry?.attempts, 1);
  assert.equal(retry?.runAt, '2026-07-04T10:01:00.000Z');
  assert.equal(retry?.lastError, 'temporary failure');

  setNow('2026-07-04T10:01:00.000Z');
  const secondClaim = await queue.claimNextJob({ workerId: 'worker-b', leaseSeconds: 30 });
  assert.ok(secondClaim);
  const terminal = await queue.failJob(secondClaim.id, {
    workerId: 'worker-b',
    error: 'permanent failure',
    retryDelaySeconds: 60,
  });

  assert.equal(terminal?.status, 'failed');
  assert.equal(terminal?.attempts, 2);
  assert.equal(terminal?.failedAt, '2026-07-04T10:01:00.000Z');
  assert.equal(terminal?.lastError, 'permanent failure');
});
```

- [ ] **Step 2: Run queue service tests to verify RED**

Run:

```bash
npm test src/lib/jobs/job-queue.test.ts
```

Expected: FAIL because `src/lib/jobs/job-queue.ts` does not exist.

- [ ] **Step 3: Add jobs schema and migration**

In `src/lib/db/schema.ts`, add after `cacheInvalidationEvents`:

```ts
export const jobs = sqliteTable('jobs', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  status: text('status').notNull(),
  priority: integer('priority').notNull().default(0),
  dedupeKey: text('dedupe_key'),
  payloadJson: text('payload_json').notNull(),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(3),
  runAt: text('run_at').notNull(),
  leaseOwner: text('lease_owner'),
  leaseExpiresAt: text('lease_expires_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  completedAt: text('completed_at'),
  failedAt: text('failed_at'),
  lastError: text('last_error'),
});
```

In `src/lib/db/client.ts`, add migration SQL immediately after the cache invalidation event indexes:

```ts
`CREATE TABLE IF NOT EXISTS jobs (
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
)`,
`CREATE UNIQUE INDEX IF NOT EXISTS jobs_active_dedupe_key_idx
  ON jobs(dedupe_key)
  WHERE dedupe_key IS NOT NULL AND status IN ('pending', 'leased')`,
`CREATE INDEX IF NOT EXISTS jobs_status_run_priority_idx
  ON jobs(status, run_at, priority, created_at, id)`,
`CREATE INDEX IF NOT EXISTS jobs_lease_expires_idx
  ON jobs(status, lease_expires_at)`,
```

- [ ] **Step 4: Implement minimal job queue service**

Create `src/lib/jobs/job-queue.ts`:

```ts
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';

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

export interface EnqueueJobInput {
  type: JobType;
  priority?: number;
  dedupeKey?: string;
  payload?: Record<string, unknown>;
  maxAttempts?: number;
  runAt?: string;
}

export interface ClaimNextJobInput {
  workerId: string;
  leaseSeconds: number;
  type?: JobType;
}

export interface CompleteJobInput {
  workerId: string;
}

export interface FailJobInput {
  workerId: string;
  error: string;
  retryDelaySeconds: number;
}

export interface ListJobsFilter {
  status?: JobStatus;
  type?: JobType;
}

export interface JobQueue {
  enqueueJob(input: EnqueueJobInput): Promise<Job>;
  claimNextJob(input: ClaimNextJobInput): Promise<Job | undefined>;
  completeJob(id: string, input: CompleteJobInput): Promise<Job | undefined>;
  failJob(id: string, input: FailJobInput): Promise<Job | undefined>;
  listJobs(filter?: ListJobsFilter): Promise<Job[]>;
}

export interface JobQueueOptions {
  now?: () => Date;
  createId?: () => string;
}

type JobRow = typeof schema.jobs.$inferSelect;

export function createJobQueue(
  database: ContentDatabase,
  options: JobQueueOptions = {},
): JobQueue {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? (() => `job-${crypto.randomUUID()}`);

  return {
    async enqueueJob(input) {
      if (input.dedupeKey) {
        const existing = await database.db.query.jobs.findFirst({
          where: and(
            eq(schema.jobs.dedupeKey, input.dedupeKey),
            inArray(schema.jobs.status, ['pending', 'leased']),
          ),
        });

        if (existing) {
          return jobFromRow(existing);
        }
      }

      const timestamp = now().toISOString();
      const row = {
        id: createId(),
        type: input.type,
        status: 'pending',
        priority: input.priority ?? 0,
        dedupeKey: input.dedupeKey ?? null,
        payloadJson: JSON.stringify(input.payload ?? {}),
        attempts: 0,
        maxAttempts: input.maxAttempts ?? 3,
        runAt: input.runAt ?? timestamp,
        leaseOwner: null,
        leaseExpiresAt: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        completedAt: null,
        failedAt: null,
        lastError: null,
      } satisfies typeof schema.jobs.$inferInsert;

      await database.db.insert(schema.jobs).values(row);
      return jobFromRow(row);
    },

    async claimNextJob(input) {
      const timestamp = now().toISOString();
      const leaseExpiresAt = new Date(
        now().getTime() + input.leaseSeconds * 1000,
      ).toISOString();
      const result = await database.client.execute({
        sql: `UPDATE jobs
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
                (
                  status = 'pending'
                  AND run_at <= ?
                )
                OR (
                  status = 'leased'
                  AND lease_expires_at <= ?
                )
              )
              ${input.type ? 'AND type = ?' : ''}
            ORDER BY priority DESC, run_at ASC, created_at ASC, id ASC
            LIMIT 1
          )
          RETURNING *`,
        args: input.type
          ? [input.workerId, leaseExpiresAt, timestamp, timestamp, timestamp, input.type]
          : [input.workerId, leaseExpiresAt, timestamp, timestamp, timestamp],
      });

      const row = result.rows[0];
      return row ? jobFromRawRow(row) : undefined;
    },

    async completeJob(id, input) {
      const timestamp = now().toISOString();
      const rows = await database.db
        .update(schema.jobs)
        .set({
          status: 'succeeded',
          leaseOwner: null,
          leaseExpiresAt: null,
          completedAt: timestamp,
          updatedAt: timestamp,
        })
        .where(
          and(
            eq(schema.jobs.id, id),
            eq(schema.jobs.status, 'leased'),
            eq(schema.jobs.leaseOwner, input.workerId),
          ),
        )
        .returning();

      return rows[0] ? jobFromRow(rows[0]) : undefined;
    },

    async failJob(id, input) {
      const existing = await database.db.query.jobs.findFirst({
        where: and(
          eq(schema.jobs.id, id),
          eq(schema.jobs.status, 'leased'),
          eq(schema.jobs.leaseOwner, input.workerId),
        ),
      });

      if (!existing) {
        return undefined;
      }

      const timestamp = now().toISOString();
      const terminal = existing.attempts >= existing.maxAttempts;
      const rows = await database.db
        .update(schema.jobs)
        .set({
          status: terminal ? 'failed' : 'pending',
          leaseOwner: null,
          leaseExpiresAt: null,
          runAt: terminal
            ? existing.runAt
            : new Date(now().getTime() + input.retryDelaySeconds * 1000).toISOString(),
          updatedAt: timestamp,
          failedAt: terminal ? timestamp : null,
          lastError: input.error,
        })
        .where(
          and(
            eq(schema.jobs.id, id),
            eq(schema.jobs.status, 'leased'),
            eq(schema.jobs.leaseOwner, input.workerId),
          ),
        )
        .returning();

      return rows[0] ? jobFromRow(rows[0]) : undefined;
    },

    async listJobs(filter = {}) {
      const rows = await database.db
        .select()
        .from(schema.jobs)
        .where(
          and(
            filter.status ? eq(schema.jobs.status, filter.status) : undefined,
            filter.type ? eq(schema.jobs.type, filter.type) : undefined,
          ),
        )
        .orderBy(
          desc(schema.jobs.priority),
          asc(schema.jobs.runAt),
          asc(schema.jobs.createdAt),
          asc(schema.jobs.id),
        );

      return rows.map(jobFromRow);
    },
  };
}

function jobFromRow(row: JobRow): Job {
  return {
    id: row.id,
    type: row.type,
    status: row.status as JobStatus,
    priority: row.priority,
    dedupeKey: row.dedupeKey ?? undefined,
    payload: JSON.parse(row.payloadJson) as Record<string, unknown>,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    runAt: row.runAt,
    leaseOwner: row.leaseOwner ?? undefined,
    leaseExpiresAt: row.leaseExpiresAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt ?? undefined,
    failedAt: row.failedAt ?? undefined,
    lastError: row.lastError ?? undefined,
  };
}

function jobFromRawRow(row: Record<string, unknown>): Job {
  return jobFromRow({
    id: String(row.id),
    type: String(row.type),
    status: String(row.status),
    priority: Number(row.priority),
    dedupeKey: typeof row.dedupe_key === 'string' ? row.dedupe_key : null,
    payloadJson: String(row.payload_json),
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    runAt: String(row.run_at),
    leaseOwner: typeof row.lease_owner === 'string' ? row.lease_owner : null,
    leaseExpiresAt:
      typeof row.lease_expires_at === 'string' ? row.lease_expires_at : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    completedAt: typeof row.completed_at === 'string' ? row.completed_at : null,
    failedAt: typeof row.failed_at === 'string' ? row.failed_at : null,
    lastError: typeof row.last_error === 'string' ? row.last_error : null,
  });
}
```

- [ ] **Step 5: Run queue service tests to verify GREEN**

Run:

```bash
npm test src/lib/jobs/job-queue.test.ts
```

Expected: PASS for `src/lib/jobs/job-queue.test.ts`.

- [ ] **Step 6: Commit Task 1**

Run:

```bash
git add src/lib/jobs/job-queue.test.ts src/lib/jobs/job-queue.ts src/lib/db/schema.ts src/lib/db/client.ts
git commit -m "feat: add job queue service"
```

Expected: commit succeeds with only Task 1 files.

## Task 2: Cache Invalidation Event To Purge Job Integration

**Files:**
- Modify: `src/lib/cache/cache-invalidation-events.test.ts`
- Modify: `src/lib/cache/cache-invalidation-events.ts`

**Interfaces:**
- Consumes: `createJobQueue(database, options)` and `JobQueue.enqueueJob()`.
- Produces: every cache invalidation event records a deduped `cache_purge` job.

- [ ] **Step 1: Write failing cache integration tests**

Modify `src/lib/cache/cache-invalidation-events.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import { createJobQueue } from '../jobs/job-queue.ts';
import { createCacheInvalidationEventService } from './cache-invalidation-events.ts';

async function createEventFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let eventId = 0;
  let jobId = 0;
  const jobQueue = createJobQueue(database, {
    now: () => new Date('2026-07-04T09:00:00.000Z'),
    createId: () => {
      jobId += 1;
      return `job-${jobId}`;
    },
  });

  return {
    jobQueue,
    service: createCacheInvalidationEventService(database, {
      now: () => new Date('2026-07-04T09:00:00.000Z'),
      createId: () => {
        eventId += 1;
        return `cache-event-${eventId}`;
      },
      jobQueue,
    }),
  };
}

test('cache invalidation event service records pending events with cache tags', async () => {
  const { service } = await createEventFixture();

  const event = await service.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
    path: '/blog/cache-events/',
    cacheTags: [
      'content:content-1',
      'content-type:post',
      'slug:post:cache-events',
      'search',
      'rss',
      'sitemap',
    ],
    payload: {
      operation: 'publish',
      type: 'post',
      slug: 'cache-events',
    },
  });
  const pending = await service.listPendingEvents();

  assert.deepEqual(event, {
    id: 'cache-event-1',
    type: 'content_update',
    status: 'pending',
    contentId: 'content-1',
    shareCode: undefined,
    path: '/blog/cache-events/',
    cacheTags: [
      'content:content-1',
      'content-type:post',
      'slug:post:cache-events',
      'search',
      'rss',
      'sitemap',
    ],
    payload: {
      operation: 'publish',
      type: 'post',
      slug: 'cache-events',
    },
    createdAt: '2026-07-04T09:00:00.000Z',
    processedAt: undefined,
    error: undefined,
  });
  assert.deepEqual(pending, [event]);
});

test('cache invalidation event service enqueues a cache purge job for an event', async () => {
  const { jobQueue, service } = await createEventFixture();

  const event = await service.recordEvent({
    type: 'share_update',
    contentId: 'content-1',
    shareCode: 'share-code-1',
    path: '/p/share-code-1/',
    cacheTags: ['share:share-code-1', 'content:content-1'],
    payload: {
      operation: 'create',
      contentId: 'content-1',
    },
  });

  const jobs = await jobQueue.listJobs({ type: 'cache_purge' });

  assert.deepEqual(
    jobs.map(({ type, status, dedupeKey, payload }) => ({
      type,
      status,
      dedupeKey,
      payload,
    })),
    [
      {
        type: 'cache_purge',
        status: 'pending',
        dedupeKey: 'cache-purge:path:/p/share-code-1/',
        payload: {
          cacheInvalidationEventId: event.id,
          eventType: 'share_update',
          contentId: 'content-1',
          shareCode: 'share-code-1',
          path: '/p/share-code-1/',
          cacheTags: ['share:share-code-1', 'content:content-1'],
          eventPayload: {
            operation: 'create',
            contentId: 'content-1',
          },
        },
      },
    ],
  );
});

test('cache invalidation event service dedupes active cache purge jobs by path', async () => {
  const { jobQueue, service } = await createEventFixture();

  await service.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
    path: '/blog/cache-events/',
    cacheTags: ['content:content-1'],
    payload: { operation: 'publish' },
  });
  await service.recordEvent({
    type: 'content_update',
    contentId: 'content-1',
    path: '/blog/cache-events/',
    cacheTags: ['content:content-1'],
    payload: { operation: 'publish-again' },
  });

  const jobs = await jobQueue.listJobs({ type: 'cache_purge' });

  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.dedupeKey, 'cache-purge:path:/blog/cache-events/');
});
```

- [ ] **Step 2: Run cache integration tests to verify RED**

Run:

```bash
npm test src/lib/cache/cache-invalidation-events.test.ts
```

Expected: FAIL because `CacheInvalidationEventServiceOptions` does not accept `jobQueue` and `recordEvent()` does not enqueue purge jobs yet.

- [ ] **Step 3: Implement cache invalidation to job queue integration**

Modify `src/lib/cache/cache-invalidation-events.ts`:

```ts
import { asc, eq } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createJobQueue, type JobQueue } from '../jobs/job-queue.ts';
```

Extend options:

```ts
export interface CacheInvalidationEventServiceOptions {
  now?: () => Date;
  createId?: () => string;
  jobQueue?: JobQueue;
}
```

Inside `createCacheInvalidationEventService()` after `createId`:

```ts
const jobQueue = options.jobQueue ?? createJobQueue(database, { now });
```

Inside `recordEvent()`, after inserting the event and before returning:

```ts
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
```

Remove the old direct `return cacheInvalidationEventFromRow(event);`.

- [ ] **Step 4: Run cache integration tests to verify GREEN**

Run:

```bash
npm test src/lib/cache/cache-invalidation-events.test.ts
```

Expected: PASS for cache invalidation event tests.

- [ ] **Step 5: Commit Task 2**

Run:

```bash
git add src/lib/cache/cache-invalidation-events.test.ts src/lib/cache/cache-invalidation-events.ts
git commit -m "feat: enqueue cache purge jobs"
```

Expected: commit succeeds with only Task 2 files.

## Task 3: Content, Share, And Admin Flow Job Assertions

**Files:**
- Modify: `src/lib/content/content-service.test.ts`
- Modify: `src/lib/content/share-service.test.ts`
- Modify: `src/lib/content/admin-content-api.test.ts`

**Interfaces:**
- Consumes: `createJobQueue(database).listJobs({ type: 'cache_purge' })`.
- Produces: regression coverage proving published content, archived content, shares, and admin publish API enqueue purge jobs.

- [ ] **Step 1: Write failing content flow job assertions**

In `src/lib/content/content-service.test.ts`, add:

```ts
import { createJobQueue } from '../jobs/job-queue.ts';
```

Inside `publishing content records a cache invalidation event for the public path and feeds`, after the existing event assertion:

```ts
const jobs = await createJobQueue(database).listJobs({ type: 'cache_purge' });
const publishJob = jobs.find(
  (job) => job.payload.cacheInvalidationEventId === events[0]?.id,
);

assert.deepEqual(
  publishJob && {
    type: publishJob.type,
    status: publishJob.status,
    dedupeKey: publishJob.dedupeKey,
    payload: publishJob.payload,
  },
  {
    type: 'cache_purge',
    status: 'pending',
    dedupeKey: 'cache-purge:path:/blog/publish-cache-event/',
    payload: {
      cacheInvalidationEventId: events[0]?.id,
      eventType: 'content_update',
      contentId: draft.id,
      shareCode: undefined,
      path: '/blog/publish-cache-event/',
      cacheTags: [
        `content:${draft.id}`,
        'content-type:post',
        'slug:post:publish-cache-event',
        'search',
        'rss',
        'sitemap',
      ],
      eventPayload: {
        operation: 'publish',
        type: 'post',
        slug: 'publish-cache-event',
      },
    },
  },
);
```

Inside `archiving published content records a cache invalidation event for the old public path`, after the existing event assertion:

```ts
const jobs = await createJobQueue(database).listJobs({ type: 'cache_purge' });
const archiveJob = jobs.find(
  (job) => job.payload.cacheInvalidationEventId === archiveEvent?.id,
);

assert.deepEqual(
  archiveJob && {
    type: archiveJob.type,
    status: archiveJob.status,
    dedupeKey: archiveJob.dedupeKey,
    payload: archiveJob.payload,
  },
  {
    type: 'cache_purge',
    status: 'pending',
    dedupeKey: 'cache-purge:path:/dynamics/archive-cache-event/',
    payload: {
      cacheInvalidationEventId: archiveEvent?.id,
      eventType: 'content_update',
      contentId: draft.id,
      shareCode: undefined,
      path: '/dynamics/archive-cache-event/',
      cacheTags: [
        `content:${draft.id}`,
        'content-type:dynamic',
        'slug:dynamic:archive-cache-event',
        'search',
        'rss',
        'sitemap',
      ],
      eventPayload: {
        operation: 'archive',
        type: 'dynamic',
        slug: 'archive-cache-event',
      },
    },
  },
);
```

- [ ] **Step 2: Write failing share flow job assertions**

In `src/lib/content/share-service.test.ts`, add:

```ts
import { createJobQueue } from '../jobs/job-queue.ts';
```

Inside `share service records cache invalidation events when shares are created and revoked`, after the existing event assertion:

```ts
const jobs = await createJobQueue(fixture.database).listJobs({ type: 'cache_purge' });

assert.deepEqual(
  jobs
    .filter((job) =>
      [createEvent?.id, revokeEvent?.id].includes(
        job.payload.cacheInvalidationEventId as string,
      ),
    )
    .map(({ type, status, dedupeKey, payload }) => ({
      type,
      status,
      dedupeKey,
      payload,
    })),
  [
    {
      type: 'cache_purge',
      status: 'pending',
      dedupeKey: `cache-purge:path:/p/${share.shareCode}/`,
      payload: {
        cacheInvalidationEventId: createEvent?.id,
        eventType: 'share_update',
        contentId,
        shareCode: share.shareCode,
        path: `/p/${share.shareCode}/`,
        cacheTags: [`share:${share.shareCode}`, `content:${contentId}`],
        eventPayload: {
          operation: 'create',
          contentId,
        },
      },
    },
  ],
);
```

The expected array has one job because create and revoke use the same share path and dedupe key while the first job is still pending.

- [ ] **Step 3: Write failing admin API job assertion**

In `src/lib/content/admin-content-api.test.ts`, add:

```ts
import { createJobQueue } from '../jobs/job-queue.ts';
```

Inside `admin content publish API records a cache invalidation event`, after the existing event assertion:

```ts
const jobs = await createJobQueue(fixture.database).listJobs({ type: 'cache_purge' });
const publishJob = jobs.find(
  (job) => job.payload.cacheInvalidationEventId === publishEvent?.id,
);

assert.equal(publishJob?.type, 'cache_purge');
assert.equal(publishJob?.status, 'pending');
assert.equal(publishJob?.dedupeKey, 'cache-purge:path:/blog/api-publish-cache-event/');
assert.deepEqual(publishJob?.payload, {
  cacheInvalidationEventId: publishEvent?.id,
  eventType: 'content_update',
  contentId: draft.id,
  shareCode: undefined,
  path: '/blog/api-publish-cache-event/',
  cacheTags: [
    `content:${draft.id}`,
    'content-type:post',
    'slug:post:api-publish-cache-event',
    'search',
    'rss',
    'sitemap',
  ],
  eventPayload: {
    operation: 'publish',
    type: 'post',
    slug: 'api-publish-cache-event',
  },
});
```

- [ ] **Step 4: Run flow tests to verify RED if Task 2 was not implemented, then GREEN after Task 2**

Run:

```bash
npm test src/lib/content/content-service.test.ts src/lib/content/share-service.test.ts src/lib/content/admin-content-api.test.ts
```

Expected after Task 2: PASS. If these tests fail, fix only assertion ordering or job filtering issues; do not change queue behavior unless the failure exposes a real mismatch with the spec.

- [ ] **Step 5: Commit Task 3**

Run:

```bash
git add src/lib/content/content-service.test.ts src/lib/content/share-service.test.ts src/lib/content/admin-content-api.test.ts
git commit -m "test: cover cache purge jobs in content flows"
```

Expected: commit succeeds with only Task 3 test files.

## Task 4: Full Verification, Index, And Integration

**Files:**
- No source edits expected.
- Generated/ignored folders must stay untracked.

**Interfaces:**
- Consumes: all previous task commits.
- Produces: verified feature branch ready for no-ff merge to `main`.

- [ ] **Step 1: Run full tests**

Run:

```bash
npm test
```

Expected: all tests pass.

- [ ] **Step 2: Run Astro check**

Run:

```bash
npm run check
```

Expected: 0 errors, 0 warnings, 0 hints.

- [ ] **Step 3: Run production build**

Run:

```bash
npm run build
```

Expected: build completes successfully.

- [ ] **Step 4: Rebuild codebase-memory index**

Run the MCP index tool:

```text
index_repository(repo_path="/Users/yhw/Code/Github/Corvine", mode="moderate")
```

Expected: index status returns `ready`.

- [ ] **Step 5: Confirm final git state**

Run:

```bash
git status --short
git branch --show-current
git log --oneline -5
```

Expected: worktree is clean on the feature branch, with Task 1 through Task 3 commits present.

- [ ] **Step 6: Merge back to main with no-ff**

Run:

```bash
git switch main
git merge --no-ff <feature-branch-name> -m "merge: phase4 job queue"
```

Expected: merge commit is created on `main`.

- [ ] **Step 7: Verify main after merge**

Run:

```bash
npm test
npm run check
npm run build
```

Expected: all three commands pass on `main`.

- [ ] **Step 8: Rebuild codebase-memory index on main**

Run the MCP index tool:

```text
index_repository(repo_path="/Users/yhw/Code/Github/Corvine", mode="moderate")
```

Expected: index status returns `ready`.

## Self-Review

- Spec coverage: `jobs` table, queue service, lease claim, retry/fail, dedupe, cache invalidation integration, flow tests, verification, and index rebuild are all represented.
- Placeholder scan: no `TBD`, `TODO`, `implement later`, or vague "add tests" steps are present.
- Type consistency: `createJobQueue`, `JobQueue`, `enqueueJob`, `claimNextJob`, `completeJob`, `failJob`, and `listJobs` use the same names across tasks.
