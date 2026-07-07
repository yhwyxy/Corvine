import test from 'node:test';
import assert from 'node:assert/strict';
import type { ContentItem } from '../content/types.ts';
import { selectFreshContentInsights } from './public-content-insights.ts';

function createContent(overrides: Partial<ContentItem> = {}): ContentItem {
  return {
    id: 'content-1',
    type: 'post',
    slug: 'public-insights',
    title: 'Public Insights',
    status: 'published',
    visibility: 'public',
    listed: true,
    publishedRevisionId: 'revision-1',
    publishedAt: '2026-07-05T14:00:00.000Z',
    updatedAt: '2026-07-05T14:00:00.000Z',
    createdAt: '2026-07-05T14:00:00.000Z',
    excerpt: 'Public insight fixture.',
    readingMinutes: 2,
    tags: ['AI'],
    body: [{ type: 'paragraph', text: 'Public body.' }],
    ...overrides,
  };
}

test('public content insights select only fresh generated analyses', () => {
  const insights = selectFreshContentInsights({
    content: createContent(),
    analyses: [
      {
        id: 'analysis-1',
        contentId: 'content-1',
        kind: 'summary',
        sourceHash: 'fresh',
        result: { text: 'Fresh summary.' },
        generatedAt: '2026-07-05T14:01:00.000Z',
        createdAt: '2026-07-05T14:01:00.000Z',
        updatedAt: '2026-07-05T14:01:00.000Z',
        stale: false,
      },
      {
        id: 'analysis-2',
        contentId: 'content-1',
        kind: 'mindmap',
        sourceHash: 'stale',
        result: { root: { title: 'Old map', children: [] } },
        generatedAt: '2026-07-05T14:02:00.000Z',
        createdAt: '2026-07-05T14:02:00.000Z',
        updatedAt: '2026-07-05T14:02:00.000Z',
        stale: true,
      },
      null,
    ],
  });

  assert.deepEqual(insights, [
    {
      kind: 'summary',
      result: { text: 'Fresh summary.' },
      generatedAt: '2026-07-05T14:01:00.000Z',
    },
  ]);
});

test('public content insights hide analyses for private or draft content', () => {
  const analysis = {
    id: 'analysis-1',
    contentId: 'content-1',
    kind: 'summary' as const,
    sourceHash: 'fresh',
    result: { text: 'Fresh summary.' },
    generatedAt: '2026-07-05T14:01:00.000Z',
    createdAt: '2026-07-05T14:01:00.000Z',
    updatedAt: '2026-07-05T14:01:00.000Z',
    stale: false,
  };

  assert.deepEqual(
    selectFreshContentInsights({
      content: createContent({ status: 'draft', visibility: 'private', listed: false }),
      analyses: [analysis],
    }),
    [],
  );
  assert.deepEqual(
    selectFreshContentInsights({
      content: createContent({ visibility: 'private', listed: false }),
      analyses: [analysis],
    }),
    [],
  );
});
