import { and, desc, eq, gte, lte } from 'drizzle-orm';
import type { createAuditLogService } from '../audit/audit-log.ts';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import type { AiTokenUsage } from './ai-provider.ts';

export interface AiUsageLog {
  id: string;
  operation: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  actorId?: string;
  actorEmail?: string;
  entityType?: string;
  entityId?: string;
  auditLogId?: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface RecordAiUsageInput {
  operation: string;
  provider: string;
  model: string;
  usage?: Partial<AiTokenUsage>;
  actorId?: string;
  actorEmail?: string;
  entityType?: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
}

export interface ListAiUsageLogsFilter {
  operation?: string;
  entityType?: string;
  entityId?: string;
  limit?: number;
}

export interface AggregateAiUsageFilter {
  from?: string;
  to?: string;
}

export interface AggregateAiUsageResult {
  from?: string;
  to?: string;
  totals: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    requests: number;
  };
  operations: Array<{
    operation: string;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    requests: number;
  }>;
}

export interface AiUsageService {
  recordUsage(input: RecordAiUsageInput): Promise<AiUsageLog>;
  listUsageLogs(filter?: ListAiUsageLogsFilter): Promise<AiUsageLog[]>;
  aggregateUsage(filter?: AggregateAiUsageFilter): Promise<AggregateAiUsageResult>;
}

export interface AiUsageServiceOptions {
  now?: () => Date;
  createId?: () => string;
  auditLogs?: Pick<ReturnType<typeof createAuditLogService>, 'recordAuditLog'>;
}

type AiUsageLogRow = typeof schema.aiUsageLogs.$inferSelect;

export function createAiUsageService(
  database: ContentDatabase,
  options: AiUsageServiceOptions = {},
): AiUsageService {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? (() => `usage-${crypto.randomUUID()}`);

  return {
    async recordUsage(input) {
      const timestamp = now().toISOString();
      const usage = normalizeUsage(input.usage);
      const row = {
        id: createId(),
        operation: input.operation,
        provider: input.provider,
        model: input.model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        actorId: input.actorId ?? null,
        actorEmail: input.actorEmail ?? null,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        auditLogId: null,
        metadataJson: JSON.stringify(input.metadata ?? {}),
        createdAt: timestamp,
      } satisfies typeof schema.aiUsageLogs.$inferInsert;

      await database.db.insert(schema.aiUsageLogs).values(row);

      if (!options.auditLogs) {
        return aiUsageLogFromRow(row);
      }

      const audit = await options.auditLogs.recordAuditLog({
        action: 'ai.usage.record',
        outcome: 'success',
        actorId: input.actorId,
        actorEmail: input.actorEmail,
        entityType: input.entityType,
        entityId: input.entityId,
        metadata: {
          usageLogId: row.id,
          operation: row.operation,
          provider: row.provider,
          model: row.model,
          inputTokens: row.inputTokens,
          outputTokens: row.outputTokens,
          totalTokens: row.totalTokens,
          ...(input.metadata ?? {}),
        },
      });

      const rows = await database.db
        .update(schema.aiUsageLogs)
        .set({ auditLogId: audit.id })
        .where(eq(schema.aiUsageLogs.id, row.id))
        .returning();

      return aiUsageLogFromRow(rows[0] ?? { ...row, auditLogId: audit.id });
    },

    async listUsageLogs(filter = {}) {
      const rows = await database.db
        .select()
        .from(schema.aiUsageLogs)
        .where(
          and(
            filter.operation ? eq(schema.aiUsageLogs.operation, filter.operation) : undefined,
            filter.entityType ? eq(schema.aiUsageLogs.entityType, filter.entityType) : undefined,
            filter.entityId ? eq(schema.aiUsageLogs.entityId, filter.entityId) : undefined,
          ),
        )
        .orderBy(desc(schema.aiUsageLogs.createdAt), desc(schema.aiUsageLogs.id))
        .limit(filter.limit ?? 50);

      return rows.map(aiUsageLogFromRow);
    },

    async aggregateUsage(filter = {}) {
      const rows = await database.db
        .select()
        .from(schema.aiUsageLogs)
        .where(
          and(
            filter.from ? gte(schema.aiUsageLogs.createdAt, filter.from) : undefined,
            filter.to ? lte(schema.aiUsageLogs.createdAt, filter.to) : undefined,
          ),
        );
      const byOperation = new Map<string, AggregateAiUsageResult['operations'][number]>();
      const totals = {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        requests: 0,
      };

      for (const row of rows) {
        totals.inputTokens += row.inputTokens;
        totals.outputTokens += row.outputTokens;
        totals.totalTokens += row.totalTokens;
        totals.requests += 1;

        const operation = byOperation.get(row.operation) ?? {
          operation: row.operation,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          requests: 0,
        };
        operation.inputTokens += row.inputTokens;
        operation.outputTokens += row.outputTokens;
        operation.totalTokens += row.totalTokens;
        operation.requests += 1;
        byOperation.set(row.operation, operation);
      }

      return {
        from: filter.from,
        to: filter.to,
        totals,
        operations: [...byOperation.values()]
          .sort((left, right) => left.operation.localeCompare(right.operation)),
      };
    },
  };
}

function normalizeUsage(usage: Partial<AiTokenUsage> | undefined): AiTokenUsage {
  const inputTokens = usage?.inputTokens ?? 0;
  const outputTokens = usage?.outputTokens ?? 0;

  return {
    inputTokens,
    outputTokens,
    totalTokens: usage?.totalTokens ?? inputTokens + outputTokens,
  };
}

function aiUsageLogFromRow(row: AiUsageLogRow): AiUsageLog {
  return {
    id: row.id,
    operation: row.operation,
    provider: row.provider,
    model: row.model,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    totalTokens: row.totalTokens,
    actorId: row.actorId ?? undefined,
    actorEmail: row.actorEmail ?? undefined,
    entityType: row.entityType ?? undefined,
    entityId: row.entityId ?? undefined,
    auditLogId: row.auditLogId ?? undefined,
    metadata: JSON.parse(row.metadataJson) as Record<string, unknown>,
    createdAt: row.createdAt,
  };
}
