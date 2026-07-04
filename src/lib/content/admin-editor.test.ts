import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminEditorDraftPayload } from './admin-editor.ts';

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
