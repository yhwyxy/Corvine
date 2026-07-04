import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { ResultSet } from '@libsql/client';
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

      return jobFromResult(result);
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

function jobFromResult(result: ResultSet): Job | undefined {
  const row = result.rows[0];

  if (!row) {
    return undefined;
  }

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
