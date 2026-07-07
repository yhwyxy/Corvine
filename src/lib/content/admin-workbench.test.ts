import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAdminWorkbenchCreateActions,
  createAdminWorkbenchRows,
  createAdminWorkbenchSummary,
  filterAdminWorkbenchRows,
} from './admin-workbench.ts';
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
  createdAt: '2026-07-03T12:00:00.000Z',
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
        edit: '/admin/content/content-1/',
        publish: '/api/admin/content/content-1/publish',
        revisions: '/admin/content/content-1/revisions/',
        export: '/api/admin/content/content-1/export',
        share: '/admin/content/content-1/shares/',
        archive: '/api/admin/content/content-1/archive',
        knowledgeTree: '/api/admin/knowledge/tree',
      },
    },
  ]);
});

test('admin workbench exposes create actions for each public content type', () => {
  assert.deepEqual(createAdminWorkbenchCreateActions(), [
    {
      type: 'post',
      label: '新建长文',
      action: '/api/admin/content',
    },
    {
      type: 'dynamic',
      label: '新建动态',
      action: '/api/admin/content',
    },
    {
      type: 'knowledge',
      label: '新建知识',
      action: '/api/admin/content',
    },
  ]);
});

test('admin workbench summarizes content for React filters', () => {
  const publishedKnowledge = {
    ...content,
    id: 'content-2',
    type: 'knowledge',
    status: 'published',
    visibility: 'public',
    listed: true,
  } satisfies ContentItem;
  const archivedDynamic = {
    ...content,
    id: 'content-3',
    type: 'dynamic',
    status: 'archived',
  } satisfies ContentItem;

  assert.deepEqual(createAdminWorkbenchSummary([content, publishedKnowledge, archivedDynamic]), {
    total: 3,
    byStatus: {
      draft: 1,
      published: 1,
      archived: 1,
    },
    byType: {
      post: 1,
      knowledge: 1,
      dynamic: 1,
    },
  });
});

test('admin workbench filters rows by status type and search query', () => {
  const rows = createAdminWorkbenchRows([
    content,
    {
      ...content,
      id: 'content-2',
      type: 'knowledge',
      slug: 'tree-notes',
      title: 'Knowledge Tree Notes',
      status: 'published',
      visibility: 'public',
      listed: true,
      excerpt: 'Published knowledge article.',
      tags: ['Tree'],
    },
    {
      ...content,
      id: 'content-3',
      type: 'dynamic',
      slug: 'daily-log',
      title: 'Daily Log',
      status: 'archived',
      excerpt: 'A short archived update.',
      tags: ['Log'],
    },
  ]);

  assert.deepEqual(
    filterAdminWorkbenchRows(rows, {
      status: 'published',
      type: 'knowledge',
      query: 'tree',
    }).map((row) => row.content.id),
    ['content-2'],
  );
});
