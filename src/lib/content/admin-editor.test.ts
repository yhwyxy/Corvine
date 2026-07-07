import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminEditorDraftPayload } from './admin-editor.ts';
import { createRevisionHistoryItems } from './admin-revisions.ts';

test('admin editor creates a normalized draft payload from metadata fields', () => {
  assert.deepEqual(
    createAdminEditorDraftPayload({
      slug: ' phase-2-closeout ',
      title: ' Phase 2 Closeout ',
      subtitle: ' ',
      excerpt: ' Complete the admin loop. ',
      readingMinutes: '6',
      tagsText: 'Admin, Phase 2\nWorkbench',
      category: ' Notes ',
      series: '',
      location: ' Shanghai ',
      body: [{ type: 'paragraph', text: 'Body.' }],
    }),
    {
      slug: 'phase-2-closeout',
      title: 'Phase 2 Closeout',
      subtitle: undefined,
      excerpt: 'Complete the admin loop.',
      readingMinutes: 6,
      tags: ['Admin', 'Phase 2', 'Workbench'],
      category: 'Notes',
      series: undefined,
      location: 'Shanghai',
      body: [{ type: 'paragraph', text: 'Body.' }],
    },
  );
});

test('admin editor keeps invalid reading time within a useful draft default', () => {
  const payload = createAdminEditorDraftPayload({
    slug: 'draft',
    title: 'Draft',
    subtitle: '',
    excerpt: 'Draft excerpt.',
    readingMinutes: 'not a number',
    tagsText: '',
    category: '',
    series: '',
    location: '',
    body: [],
  });

  assert.equal(payload.readingMinutes, 1);
  assert.deepEqual(payload.tags, []);
});

test('admin editor revision model exposes restore actions for revision history', () => {
  assert.deepEqual(
    createRevisionHistoryItems('content-1', [
      {
        id: 'revision-2',
        contentId: 'content-1',
        revisionNo: 2,
        slug: 'draft',
        title: 'Draft autosave',
        excerpt: 'Autosaved.',
        body: [{ type: 'paragraph', text: 'Autosaved body.' }],
        readingMinutes: 2,
        tags: ['Draft'],
        reason: 'autosave',
        contentHash: 'a'.repeat(64),
        createdAt: '2026-07-04T08:00:00.000Z',
      },
      {
        id: 'revision-1',
        contentId: 'content-1',
        revisionNo: 1,
        slug: 'published',
        title: 'Published',
        excerpt: 'Published.',
        body: [{ type: 'paragraph', text: 'Published body.' }],
        readingMinutes: 2,
        tags: ['Published'],
        reason: 'publish',
        contentHash: 'b'.repeat(64),
        createdAt: '2026-07-03T08:00:00.000Z',
      },
    ]),
    [
      {
        id: 'revision-2',
        revisionNo: 2,
        title: 'Draft autosave',
        reasonLabel: 'Autosave',
        createdAt: '2026-07-04T08:00:00.000Z',
        restorePath: '/api/admin/content/content-1/revisions/revision-2/restore',
        canRestore: true,
      },
      {
        id: 'revision-1',
        revisionNo: 1,
        title: 'Published',
        reasonLabel: 'Published',
        createdAt: '2026-07-03T08:00:00.000Z',
        restorePath: '/api/admin/content/content-1/revisions/revision-1/restore',
        canRestore: true,
      },
    ],
  );
});
