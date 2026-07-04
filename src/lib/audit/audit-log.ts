import { desc } from 'drizzle-orm';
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

    async listAuditLogs(): Promise<AuditLog[]> {
      const rows = await database.db
        .select()
        .from(schema.auditLogs)
        .orderBy(desc(schema.auditLogs.createdAt), desc(schema.auditLogs.id));

      return rows.map(auditLogFromRow);
    },
  };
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
