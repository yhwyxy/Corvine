import { and, desc, eq, gte, lte, or } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';

export type AuditOutcome = 'success' | 'failure';

export interface AuditLog {
  id: string;
  action: string;
  outcome: AuditOutcome;
  actorId?: string;
  actorEmail?: string;
  entityType?: string;
  entityId?: string;
  ipAddress?: string;
  userAgent?: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface RecordAuditLogInput {
  action: string;
  outcome: AuditOutcome;
  actorId?: string;
  actorEmail?: string;
  entityType?: string;
  entityId?: string;
  ipAddress?: string;
  userAgent?: string;
  metadata?: Record<string, unknown>;
}

export interface AuditRequestContext {
  ipAddress?: string;
  userAgent?: string;
}

interface AuditLogServiceOptions {
  now?: () => Date;
  createId?: () => string;
}

export interface ListAuditLogsFilter {
  action?: string;
  target?: string;
  actor?: string;
  entityType?: string;
  entityId?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface AuditRetentionInput {
  before: string;
  dryRun: boolean;
}

export interface AuditRetentionResult {
  matched: number;
  deleted: number;
  dryRun: boolean;
}

export function createAuditLogService(
  database: ContentDatabase,
  options: AuditLogServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? (() => crypto.randomUUID());

  return {
    async recordAuditLog(input: RecordAuditLogInput): Promise<AuditLog> {
      const log: AuditLog = {
        id: createId(),
        action: input.action,
        outcome: input.outcome,
        actorId: input.actorId,
        actorEmail: input.actorEmail,
        entityType: input.entityType,
        entityId: input.entityId,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
        metadata: input.metadata ?? {},
        createdAt: now().toISOString(),
      };

      await database.db.insert(schema.auditLogs).values({
        id: log.id,
        action: log.action,
        outcome: log.outcome,
        actorId: log.actorId,
        actorEmail: log.actorEmail,
        entityType: log.entityType,
        entityId: log.entityId,
        ipAddress: log.ipAddress,
        userAgent: log.userAgent,
        metadataJson: JSON.stringify(log.metadata),
        createdAt: log.createdAt,
      });

      return log;
    },

    async listAuditLogs(filter: ListAuditLogsFilter = {}): Promise<AuditLog[]> {
      const rows = await database.db
        .select()
        .from(schema.auditLogs)
        .where(createAuditWhere(filter))
        .orderBy(desc(schema.auditLogs.createdAt), desc(schema.auditLogs.id));

      return rows
        .slice(filter.offset ?? 0, (filter.offset ?? 0) + (filter.limit ?? rows.length))
        .map(auditLogFromRow);
    },

    async applyRetention(input: AuditRetentionInput): Promise<AuditRetentionResult> {
      const where = and(
        lte(schema.auditLogs.createdAt, input.before),
        eq(schema.auditLogs.action, 'auth.login.success'),
        eq(schema.auditLogs.outcome, 'success'),
      );
      const matchedRows = await database.db
        .select({ id: schema.auditLogs.id })
        .from(schema.auditLogs)
        .where(where);

      if (!input.dryRun && matchedRows.length > 0) {
        await database.db.delete(schema.auditLogs).where(where);
      }

      return {
        matched: matchedRows.length,
        deleted: input.dryRun ? 0 : matchedRows.length,
        dryRun: input.dryRun,
      };
    },
  };
}

export function sanitizeAuditMetadata(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      if (/password|secret|token|key/i.test(key)) {
        return [key, '[redacted]'];
      }

      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        return [key, sanitizeAuditMetadata(entry as Record<string, unknown>)];
      }

      return [key, entry];
    }),
  );
}

export function exportAuditLogs(logs: AuditLog[], format: 'json' | 'csv'): string {
  const sanitized = logs.map((log) => ({
    ...log,
    metadata: sanitizeAuditMetadata(log.metadata),
  }));

  if (format === 'json') {
    return JSON.stringify({ auditLogs: sanitized }, null, 2);
  }

  const header = [
    'id',
    'createdAt',
    'action',
    'outcome',
    'actorEmail',
    'entityType',
    'entityId',
    'metadata',
  ];
  return [
    header.join(','),
    ...sanitized.map((log) => [
      log.id,
      log.createdAt,
      log.action,
      log.outcome,
      log.actorEmail ?? '',
      log.entityType ?? '',
      log.entityId ?? '',
      JSON.stringify(log.metadata),
    ].map(csvCell).join(',')),
  ].join('\n');
}

function createAuditWhere(filter: ListAuditLogsFilter) {
  return and(
    filter.action ? eq(schema.auditLogs.action, filter.action) : undefined,
    filter.entityType ? eq(schema.auditLogs.entityType, filter.entityType) : undefined,
    filter.entityId ? eq(schema.auditLogs.entityId, filter.entityId) : undefined,
    filter.target
      ? or(
          eq(schema.auditLogs.entityType, filter.target),
          eq(schema.auditLogs.entityId, filter.target),
        )
      : undefined,
    filter.actor
      ? or(
          eq(schema.auditLogs.actorId, filter.actor),
          eq(schema.auditLogs.actorEmail, filter.actor),
        )
      : undefined,
    filter.from ? gte(schema.auditLogs.createdAt, filter.from) : undefined,
    filter.to ? lte(schema.auditLogs.createdAt, filter.to) : undefined,
  );
}

function csvCell(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

export function getAuditRequestContext(request: Request | undefined): AuditRequestContext {
  if (!request) {
    return {};
  }

  return {
    ipAddress: getClientAddress(request),
    userAgent: request.headers.get('user-agent') ?? undefined,
  };
}

function auditLogFromRow(row: typeof schema.auditLogs.$inferSelect): AuditLog {
  return {
    id: row.id,
    action: row.action,
    outcome: row.outcome as AuditOutcome,
    actorId: row.actorId ?? undefined,
    actorEmail: row.actorEmail ?? undefined,
    entityType: row.entityType ?? undefined,
    entityId: row.entityId ?? undefined,
    ipAddress: row.ipAddress ?? undefined,
    userAgent: row.userAgent ?? undefined,
    metadata: parseMetadata(row.metadataJson),
    createdAt: row.createdAt,
  };
}

function getClientAddress(request: Request): string | undefined {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-real-ip') ||
    undefined
  );
}

function parseMetadata(value: string): Record<string, unknown> {
  const parsed = JSON.parse(value) as unknown;

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }

  return parsed as Record<string, unknown>;
}
