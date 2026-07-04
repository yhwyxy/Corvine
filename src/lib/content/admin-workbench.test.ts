import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminWorkbenchRows } from './admin-workbench.ts';
import type { ContentItem } from './types.ts';

const content = {
  id: 'content-1',
  type: 'post',
  slug: 'workbench-row',
  title: 'Workbench Row',
  status: 'draft',
  visibility: 'private',
  listed: false,
  updatedAt: '2026-07-03T12:00:00.000Z',
  excerpt: 'A row used by the admin workbench.',
  readingMinutes: 2,
  tags: ['Admin'],
  body: [{ type: 'paragraph', text: 'Body.' }],
} satisfies ContentItem;

test('admin workbench rows expose every existing content operation entry', () => {
  const rows = createAdminWorkbenchRows([content]);

  assert.deepEqual(rows, [
    {
      content,
      publicPath: undefined,
      actions: {
        edit: '/admin/content/content-1/edit/',
        publish: '/api/admin/content/content-1/publish',
        revisions: '/api/admin/content/content-1/revisions',
        export: '/api/admin/content/content-1/export',
        share: '/api/admin/content/content-1/shares',
        knowledgeTree: '/api/admin/knowledge/tree',
      },
    },
  ]);
});
