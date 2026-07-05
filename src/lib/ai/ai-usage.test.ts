import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import { createAuditLogService } from '../audit/audit-log.ts';
import { createAiUsageService } from './ai-usage.ts';

async function createUsageFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let usageId = 0;
  let auditId = 0;
  const auditLogs = createAuditLogService(database, {
    now: () => new Date('2026-07-05T10:00:00.000Z'),
    createId: () => {
      auditId += 1;
      return `audit-${auditId}`;
    },
  });
  const usage = createAiUsageService(database, {
    now: () => new Date('2026-07-05T10:00:00.000Z'),
    createId: () => {
      usageId += 1;
      return `usage-${usageId}`;
    },
    auditLogs,
  });

  return { auditLogs, usage };
}

test('AI usage service records successful token usage and an audit log', async () => {
  const { auditLogs, usage } = await createUsageFixture();

  const log = await usage.recordUsage({
    operation: 'content_analysis.generate',
    provider: 'openai-compatible',
    model: 'corvine-small',
    usage: {
      inputTokens: 12,
      outputTokens: 8,
      totalTokens: 20,
    },
    actorEmail: 'admin@corvine.app',
    entityType: 'content',
    entityId: 'content-1',
    metadata: { kind: 'summary' },
  });
  const usageLogs = await usage.listUsageLogs();
  const audits = await auditLogs.listAuditLogs();

  assert.deepEqual(log, {
    id: 'usage-1',
    operation: 'content_analysis.generate',
    provider: 'openai-compatible',
    model: 'corvine-small',
    inputTokens: 12,
    outputTokens: 8,
    totalTokens: 20,
    actorId: undefined,
    actorEmail: 'admin@corvine.app',
    entityType: 'content',
    entityId: 'content-1',
    auditLogId: 'audit-1',
    metadata: { kind: 'summary' },
    createdAt: '2026-07-05T10:00:00.000Z',
  });
  assert.deepEqual(usageLogs, [log]);
  assert.deepEqual(audits[0]?.metadata, {
    usageLogId: 'usage-1',
    operation: 'content_analysis.generate',
    provider: 'openai-compatible',
    model: 'corvine-small',
    inputTokens: 12,
    outputTokens: 8,
    totalTokens: 20,
    kind: 'summary',
  });
});

test('AI usage service records zero tokens when provider usage is missing', async () => {
  const { usage } = await createUsageFixture();

  const log = await usage.recordUsage({
    operation: 'admin_ai.write',
    provider: 'fake',
    model: 'fake-ai',
  });

  assert.equal(log.inputTokens, 0);
  assert.equal(log.outputTokens, 0);
  assert.equal(log.totalTokens, 0);
});

test('AI usage service aggregates usage across a time range with stable operation sorting', async () => {
  const { usage } = await createUsageFixture();

  await usage.recordUsage({
    operation: 'zeta.operation',
    provider: 'fake',
    model: 'fake-ai',
    usage: { inputTokens: 4, outputTokens: 6, totalTokens: 10 },
  });
  await usage.recordUsage({
    operation: 'alpha.operation',
    provider: 'fake',
    model: 'fake-ai',
    usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 },
  });

  const summary = await usage.aggregateUsage({
    from: '2026-07-05T00:00:00.000Z',
    to: '2026-07-06T00:00:00.000Z',
  });

  assert.deepEqual(summary, {
    from: '2026-07-05T00:00:00.000Z',
    to: '2026-07-06T00:00:00.000Z',
    totals: {
      inputTokens: 6,
      outputTokens: 9,
      totalTokens: 15,
      requests: 2,
    },
    operations: [
      {
        operation: 'alpha.operation',
        inputTokens: 2,
        outputTokens: 3,
        totalTokens: 5,
        requests: 1,
      },
      {
        operation: 'zeta.operation',
        inputTokens: 4,
        outputTokens: 6,
        totalTokens: 10,
        requests: 1,
      },
    ],
  });
});
