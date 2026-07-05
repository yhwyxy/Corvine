import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminOperationsModel } from './admin-operations.ts';

test('admin operations model exposes design routes for jobs audit settings and tags', () => {
  const model = createAdminOperationsModel();

  assert.deepEqual(model.routes.map((route) => route.href), [
    '/admin/jobs/',
    '/admin/audit/',
    '/admin/settings/',
    '/admin/tags/',
  ]);
});

test('admin operations model marks every route as private admin surface', () => {
  const model = createAdminOperationsModel();

  assert.deepEqual(
    model.routes.map((route) => ({
      key: route.key,
      requiresAdmin: route.requiresAdmin,
      cacheControl: route.cacheControl,
    })),
    [
      { key: 'jobs', requiresAdmin: true, cacheControl: 'private, no-store' },
      { key: 'audit', requiresAdmin: true, cacheControl: 'private, no-store' },
      { key: 'settings', requiresAdmin: true, cacheControl: 'private, no-store' },
      { key: 'tags', requiresAdmin: true, cacheControl: 'private, no-store' },
    ],
  );
});
