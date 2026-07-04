import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import { createAuditLogService } from './audit-log.ts';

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
