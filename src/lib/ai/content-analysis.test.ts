import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContentDatabase,
  migrateContentDatabase,
  type ContentDatabase,
} from '../db/client.ts';
import type { ContentItem } from '../content/types.ts';
import * as schema from '../db/schema.ts';
import { createContentAnalysisService } from './content-analysis.ts';

function createContent(overrides: Partial<ContentItem> = {}): ContentItem {
  return {
    id: 'content-1',
    type: 'post',
    slug: 'phase-five-source',
    title: 'Phase Five Source',
    status: 'published',
    visibility: 'public',
    listed: true,
    publishedRevisionId: 'revision-1',
    publishedAt: '2026-07-05T08:00:00.000Z',
    updatedAt: '2026-07-05T08:00:00.000Z',
    createdAt: '2026-07-05T08:00:00.000Z',
    excerpt: 'A compact source for generated analysis.',
    readingMinutes: 4,
    tags: ['AI', 'Visualization'],
    body: [
      { type: 'heading', level: 2, text: 'AI Visualization' },
      { type: 'paragraph', text: 'Generated insight should track this body.' },
    ],
    ...overrides,
  };
}

async function createAnalysisFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let id = 0;
  const service = createContentAnalysisService(database, {
    now: () => new Date('2026-07-05T09:00:00.000Z'),
    createId: () => {
      id += 1;
      return `analysis-${id}`;
    },
  });

  return { database, service };
}

async function insertContent(database: ContentDatabase, content: ContentItem) {
  await database.db.insert(schema.contentItems).values({
    id: content.id,
    type: content.type,
    slug: content.slug,
    title: content.title,
    subtitle: content.subtitle,
    status: content.status,
    visibility: content.visibility,
    listed: content.listed,
    publishedRevisionId: content.publishedRevisionId,
    publishedAt: content.publishedAt,
    updatedAt: content.updatedAt,
    createdAt: content.createdAt,
    excerpt: content.excerpt,
    readingMinutes: content.readingMinutes,
    tagsJson: JSON.stringify(content.tags),
    bodyJson: JSON.stringify(content.body),
    category: content.category,
    series: content.series,
    location: content.location,
  });
}

test('content analysis stores generated summary, mindmap, and knowledge graph results', async () => {
  const { database, service } = await createAnalysisFixture();
  const content = createContent();
  await insertContent(database, content);

  const summary = await service.saveGeneratedAnalysis({
    content,
    kind: 'summary',
    result: { text: 'Short summary.' },
  });
  const mindmap = await service.saveGeneratedAnalysis({
    content,
    kind: 'mindmap',
    result: { root: { title: 'AI Visualization', children: [] } },
  });
  const graph = await service.saveGeneratedAnalysis({
    content,
    kind: 'knowledge_graph',
    result: { nodes: [{ id: 'ai', label: 'AI' }], edges: [] },
  });

  assert.equal(summary.id, 'analysis-1');
  assert.equal(summary.kind, 'summary');
  assert.equal(summary.contentId, content.id);
  assert.equal(summary.stale, false);
  assert.equal(typeof summary.sourceHash, 'string');
  assert.equal(summary.sourceHash.length, 64);
  assert.deepEqual(summary.result, { text: 'Short summary.' });
  assert.equal(mindmap.kind, 'mindmap');
  assert.equal(graph.kind, 'knowledge_graph');
  assert.equal(graph.generatedAt, '2026-07-05T09:00:00.000Z');
});

test('content analysis reuses the existing row for the same content hash and kind', async () => {
  const { database, service } = await createAnalysisFixture();
  const content = createContent();
  await insertContent(database, content);

  const first = await service.saveGeneratedAnalysis({
    content,
    kind: 'summary',
    result: { text: 'First result.' },
  });
  const second = await service.saveGeneratedAnalysis({
    content,
    kind: 'summary',
    result: { text: 'Second result should not replace the reusable row.' },
  });

  assert.equal(second.id, first.id);
  assert.equal(second.sourceHash, first.sourceHash);
  assert.deepEqual(second.result, { text: 'First result.' });
});

test('content analysis reports stale results when the source content hash changes', async () => {
  const { database, service } = await createAnalysisFixture();
  const original = createContent();
  await insertContent(database, original);

  await service.saveGeneratedAnalysis({
    content: original,
    kind: 'summary',
    result: { text: 'Original summary.' },
  });

  const updated = createContent({
    body: [{ type: 'paragraph', text: 'The body has changed.' }],
  });
  const analysis = await service.getAnalysis({
    content: updated,
    kind: 'summary',
  });

  assert.equal(analysis?.stale, true);
  assert.notEqual(analysis?.sourceHash, service.computeSourceHash(updated));
});
