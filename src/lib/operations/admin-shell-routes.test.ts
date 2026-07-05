import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const catchAllPath = 'src/pages/admin/[...slug].astro';
const removedAstroEntrypoints = [
  'src/pages/admin/content/index.astro',
  'src/pages/admin/content/[id]/edit.astro',
  'src/pages/admin/content/[id]/revisions.astro',
  'src/pages/admin/content/[id]/shares.astro',
  'src/pages/admin/media/index.astro',
  'src/pages/admin/jobs.astro',
  'src/pages/admin/audit.astro',
  'src/pages/admin/settings.astro',
  'src/pages/admin/tags.astro',
];

test('admin backend is mounted through one catch-all React SPA shell', () => {
  assert.equal(existsSync(catchAllPath), true, 'admin catch-all shell should exist');

  const catchAll = readFileSync(catchAllPath, 'utf8');
  assert.match(catchAll, /AdminAppShell/);
  assert.match(catchAll, /client:load/);
  assert.match(catchAll, /loadAdminShellPageData/);

  for (const oldPath of removedAstroEntrypoints) {
    assert.equal(existsSync(oldPath), false, `${oldPath} should not shadow the catch-all route`);
  }
});
