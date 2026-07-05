import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminTagsPanelProps } from './admin-tags.ts';

test('admin tags panel props summarize public and internal tags', () => {
  const props = createAdminTagsPanelProps({
    tags: [
      { name: 'Architecture', slug: 'architecture', visibility: 'public', contentCount: 2 },
      { name: 'Draft Workflow', slug: 'draft-workflow', visibility: 'internal', contentCount: 1 },
    ],
    filters: { visibility: 'all', query: '' },
  });

  assert.deepEqual(props.summary, {
    total: 2,
    public: 1,
    internal: 1,
    assignedContent: 3,
  });
  assert.deepEqual(props.filters, { visibility: 'all', query: '' });
  assert.deepEqual(props.endpoints, {
    list: '/api/admin/tags',
    create: '/api/admin/tags',
  });
});
