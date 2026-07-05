import type { APIRoute } from 'astro';
import { and, asc, desc, eq } from 'drizzle-orm';
import { requireAdminSession } from '../../../lib/auth/require-admin.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';
import * as schema from '../../../lib/db/schema.ts';
import { privateCacheHeaders } from '../../../lib/http/cache.ts';

type JobRow = typeof schema.jobs.$inferSelect;

export const GET: APIRoute = async ({ cookies, request }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const url = new URL(request.url);
  const limit = parseLimit(url.searchParams.get('limit'));
  const type = url.searchParams.get('type');
  const status = url.searchParams.get('status');
  const database = await getContentDatabase();
  const rows = await database.db
    .select()
    .from(schema.jobs)
    .where(
      and(
        type ? eq(schema.jobs.type, type) : undefined,
        status ? eq(schema.jobs.status, status) : undefined,
      ),
    )
    .orderBy(desc(schema.jobs.updatedAt), desc(schema.jobs.id))
    .limit(limit);

  const summary = await getJobSummary(database);

  return Response.json({ jobs: rows.map(serializeJob), summary }, {
    headers: privateCacheHeaders(),
  });
};

function serializeJob(row: JobRow) {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    priority: row.priority,
    dedupeKey: row.dedupeKey,
    payload: JSON.parse(row.payloadJson) as Record<string, unknown>,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    runAt: row.runAt,
    leaseOwner: row.leaseOwner,
    leaseExpiresAt: row.leaseExpiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt,
    failedAt: row.failedAt,
    lastError: row.lastError,
  };
}

function parseLimit(value: string | null): number {
  const parsed = value ? Number.parseInt(value, 10) : 20;

  if (!Number.isFinite(parsed)) {
    return 20;
  }

  return Math.min(Math.max(parsed, 1), 100);
}

async function getJobSummary(database: Awaited<ReturnType<typeof getContentDatabase>>) {
  const rows = await database.db
    .select({
      status: schema.jobs.status,
      runAt: schema.jobs.runAt,
      leaseExpiresAt: schema.jobs.leaseExpiresAt,
      lastError: schema.jobs.lastError,
    })
    .from(schema.jobs)
    .orderBy(asc(schema.jobs.leaseExpiresAt));
  const now = new Date().toISOString();
  const leasedRows = rows.filter((row) => row.status === 'leased');

  return {
    total: rows.length,
    pending: rows.filter((row) => row.status === 'pending').length,
    running: leasedRows.filter(
      (row) => row.leaseExpiresAt && row.leaseExpiresAt > now,
    ).length,
    leased: leasedRows.length,
    failed: rows.filter((row) => row.status === 'failed').length,
    retryable: rows.filter((row) => row.status === 'pending' && row.lastError).length,
    oldestLeaseExpiresAt: leasedRows
      .map((row) => row.leaseExpiresAt)
      .filter((value): value is string => Boolean(value))
      .sort()[0],
  };
}
