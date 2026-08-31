import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import {
  createAuditLogService,
  exportAuditLogs,
  getAuditRequestContext,
  sanitizeAuditMetadata,
} from './audit-log.ts';

test('audit request context ignores untrusted forwarded addresses', () => {
  const request = new Request('https://corvine.example.test', {
    headers: { 'x-forwarded-for': '203.0.113.10', 'user-agent': 'test-agent' },
  });

  assert.deepEqual(getAuditRequestContext(request, '127.0.0.1', {}), {
    ipAddress: '127.0.0.1',
    userAgent: 'test-agent',
  });
  assert.deepEqual(
    getAuditRequestContext(request, '127.0.0.1', { CORVINE_TRUST_PROXY: 'true' }),
    { ipAddress: '203.0.113.10', userAgent: 'test-agent' },
  );
});

test('audit log service records structured admin events', async () => {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  const service = createAuditLogService(database, {
    now: () => new Date('2026-07-04T18:00:00.000Z'),
    createId: () => 'audit-fixed',
  });

  await service.recordAuditLog({
    action: 'content.publish',
    outcome: 'success',
    actorEmail: 'admin@corvine.app',
    entityType: 'content',
    entityId: 'content-1',
    ipAddress: '203.0.113.90',
    userAgent: 'node-test',
    metadata: {
      type: 'post',
      slug: 'audit-log',
    },
  });
  const logs = await service.listAuditLogs();

  assert.deepEqual(logs, [
    {
      id: 'audit-fixed',
      action: 'content.publish',
      outcome: 'success',
      actorId: undefined,
      actorEmail: 'admin@corvine.app',
      entityType: 'content',
      entityId: 'content-1',
      ipAddress: '203.0.113.90',
      userAgent: 'node-test',
      metadata: {
        type: 'post',
        slug: 'audit-log',
      },
      createdAt: '2026-07-04T18:00:00.000Z',
    },
  ]);
});

test('audit log service filters with stable sorting and pagination', async () => {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  let minute = 0;
  let id = 0;
  const service = createAuditLogService(database, {
    now: () => {
      minute += 1;
      return new Date(`2026-07-04T18:0${minute}:00.000Z`);
    },
    createId: () => {
      id += 1;
      return `audit-${id}`;
    },
  });

  await service.recordAuditLog({
    action: 'content.publish',
    outcome: 'success',
    actorEmail: 'admin@corvine.app',
    entityType: 'content',
    entityId: 'content-1',
  });
  await service.recordAuditLog({
    action: 'content.archive',
    outcome: 'success',
    actorEmail: 'admin@corvine.app',
    entityType: 'content',
    entityId: 'content-1',
  });
  await service.recordAuditLog({
    action: 'content.publish',
    outcome: 'success',
    actorEmail: 'other@corvine.app',
    entityType: 'content',
    entityId: 'content-2',
  });

  const logs = await service.listAuditLogs({
    action: 'content.publish',
    target: 'content',
    actor: 'admin@corvine.app',
    from: '2026-07-04T18:00:00.000Z',
    to: '2026-07-04T18:03:00.000Z',
    limit: 10,
    offset: 0,
  });

  assert.deepEqual(logs.map((log) => log.id), ['audit-1']);
});

test('audit log export redacts sensitive metadata', async () => {
  const logs = [{
    id: 'audit-1',
    action: 'admin_ai.write',
    outcome: 'success' as const,
    actorEmail: 'admin@corvine.app',
    entityType: 'content',
    entityId: 'content-1',
    metadata: {
      prompt: 'Improve title',
      apiToken: 'secret-token',
      nested: {
        password: 'secret-password',
      },
    },
    createdAt: '2026-07-04T18:00:00.000Z',
  }];

  assert.deepEqual(sanitizeAuditMetadata(logs[0].metadata), {
    prompt: 'Improve title',
    apiToken: '[redacted]',
    nested: {
      password: '[redacted]',
    },
  });
  assert.doesNotMatch(exportAuditLogs(logs, 'json'), /secret-token|secret-password/);
  assert.match(exportAuditLogs(logs, 'csv'), /admin_ai.write/);
  assert.doesNotMatch(exportAuditLogs(logs, 'csv'), /secret-token|secret-password/);
});

test('audit retention dry-run reports deletions and apply removes old low-value logs', async () => {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  const createdAt = [
    '2026-06-01T00:00:00.000Z',
    '2026-06-02T00:00:00.000Z',
    '2026-07-01T00:00:00.000Z',
  ];
  let id = 0;
  let time = 0;
  const service = createAuditLogService(database, {
    now: () => {
      const value = createdAt[time] ?? '2026-07-01T00:00:00.000Z';
      time += 1;
      return new Date(value);
    },
    createId: () => {
      id += 1;
      return `audit-${id}`;
    },
  });

  await service.recordAuditLog({ action: 'auth.login.success', outcome: 'success' });
  await service.recordAuditLog({ action: 'auth.login.failure', outcome: 'failure' });
  await service.recordAuditLog({ action: 'content.publish', outcome: 'success' });

  const dryRun = await service.applyRetention({
    before: '2026-06-15T00:00:00.000Z',
    dryRun: true,
  });
  const applied = await service.applyRetention({
    before: '2026-06-15T00:00:00.000Z',
    dryRun: false,
  });
  const remaining = await service.listAuditLogs({ limit: 10 });

  assert.deepEqual(dryRun, { matched: 1, deleted: 0, dryRun: true });
  assert.deepEqual(applied, { matched: 1, deleted: 1, dryRun: false });
  assert.deepEqual(remaining.map((log) => log.id), ['audit-3', 'audit-2']);
});
