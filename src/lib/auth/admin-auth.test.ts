import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import { createAdminAuth } from './admin-auth.ts';

test('admin auth stores hashed passwords and verifies sessions', async () => {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  const auth = createAdminAuth(database, {
    now: () => new Date('2026-07-03T00:00:00.000Z'),
    sessionTtlMs: 60_000,
  });

  const admin = await auth.bootstrapAdmin({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  const login = await auth.login({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  const rejected = await auth.login({
    email: 'admin@corvine.app',
    password: 'wrong password',
  });
  const session = login ? await auth.getSession(login.token) : undefined;

  assert.ok(admin.passwordHash.startsWith('pbkdf2$'));
  assert.notEqual(admin.passwordHash, 'correct horse battery staple');
  assert.ok(login);
  assert.equal(rejected, undefined);
  assert.equal(session?.user.email, 'admin@corvine.app');
});

test('admin auth expires sessions by database timestamp', async () => {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  let now = new Date('2026-07-03T00:00:00.000Z');
  const auth = createAdminAuth(database, {
    now: () => now,
    sessionTtlMs: 1_000,
  });

  await auth.bootstrapAdmin({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  const login = await auth.login({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  assert.ok(login);

  now = new Date('2026-07-03T00:00:02.000Z');
  const expiredSession = await auth.getSession(login.token);

  assert.equal(expiredSession, undefined);
});
