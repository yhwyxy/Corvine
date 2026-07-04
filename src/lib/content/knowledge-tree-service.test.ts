import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import { createContentService } from './content-service.ts';
import { createKnowledgeTreeService } from './knowledge-tree-service.ts';

async function createKnowledgeTreeFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let contentId = 0;
  let nodeId = 0;

  return {
    contentService: createContentService(database, {
      now: () => new Date('2026-07-04T10:00:00.000Z'),
      createId: (prefix) => {
        if (prefix === 'content') {
          contentId += 1;
          return `content-${contentId}`;
        }

        return `${prefix}-fixed`;
      },
    }),
    treeService: createKnowledgeTreeService(database, {
      now: () => new Date('2026-07-04T11:00:00.000Z'),
      createId: () => {
        nodeId += 1;
        return `node-${nodeId}`;
      },
    }),
  };
}

test('knowledge tree service creates folders and article nodes as a sorted tree', async () => {
  const { contentService, treeService } = await createKnowledgeTreeFixture();
  const article = await contentService.createDraft({
    type: 'knowledge',
    slug: 'astro-routing',
    title: 'Astro Routing',
    excerpt: 'Routing guide.',
    readingMinutes: 3,
    tags: ['Astro'],
    body: [{ type: 'paragraph', text: 'Routing body.' }],
  });

  const guides = await treeService.createNode({
    type: 'folder',
    title: 'Guides',
    slug: 'guides',
  });
  await treeService.createNode({
    type: 'folder',
    title: 'Reference',
    slug: 'reference',
  });
  const routing = await treeService.createNode({
    type: 'article',
    parentId: guides.id,
    title: 'Routing',
    slug: 'routing',
    contentId: article.id,
  });

  assert.deepEqual(await treeService.listTree(), [
    {
      id: 'node-1',
      parentId: undefined,
      type: 'folder',
      title: 'Guides',
      slug: 'guides',
      sortOrder: 0,
      contentId: undefined,
      createdAt: '2026-07-04T11:00:00.000Z',
      updatedAt: '2026-07-04T11:00:00.000Z',
      children: [
        {
          id: routing.id,
          parentId: guides.id,
          type: 'article',
          title: 'Routing',
          slug: 'routing',
          sortOrder: 0,
          contentId: article.id,
          createdAt: '2026-07-04T11:00:00.000Z',
          updatedAt: '2026-07-04T11:00:00.000Z',
          children: [],
        },
      ],
    },
    {
      id: 'node-2',
      parentId: undefined,
      type: 'folder',
      title: 'Reference',
      slug: 'reference',
      sortOrder: 1,
      contentId: undefined,
      createdAt: '2026-07-04T11:00:00.000Z',
      updatedAt: '2026-07-04T11:00:00.000Z',
      children: [],
    },
  ]);
});

test('knowledge tree service only creates article nodes for knowledge content', async () => {
  const { contentService, treeService } = await createKnowledgeTreeFixture();
  const post = await contentService.createDraft({
    type: 'post',
    slug: 'not-knowledge',
    title: 'Not Knowledge',
    excerpt: 'Wrong content type.',
    readingMinutes: 1,
    tags: ['post'],
    body: [{ type: 'paragraph', text: 'Post body.' }],
  });

  await assert.rejects(
    () =>
      treeService.createNode({
        type: 'article',
        title: 'Missing Content',
        slug: 'missing-content',
      }),
    /Article nodes require contentId/,
  );
  await assert.rejects(
    () =>
      treeService.createNode({
        type: 'article',
        title: 'Wrong Content',
        slug: 'wrong-content',
        contentId: post.id,
      }),
    /Article nodes require knowledge content/,
  );
});

test('knowledge tree service updates, moves, and deletes leaf nodes only', async () => {
  const { contentService, treeService } = await createKnowledgeTreeFixture();
  const article = await contentService.createDraft({
    type: 'knowledge',
    slug: 'cache-tags',
    title: 'Cache Tags',
    excerpt: 'Cache tag guide.',
    readingMinutes: 2,
    tags: ['cache'],
    body: [{ type: 'paragraph', text: 'Cache body.' }],
  });
  const guides = await treeService.createNode({
    type: 'folder',
    title: 'Guides',
    slug: 'guides',
  });
  const reference = await treeService.createNode({
    type: 'folder',
    title: 'Reference',
    slug: 'reference',
  });
  const cacheTags = await treeService.createNode({
    type: 'article',
    parentId: guides.id,
    title: 'Cache Tags',
    slug: 'cache-tags',
    contentId: article.id,
  });

  const moved = await treeService.updateNode(cacheTags.id, {
    parentId: reference.id,
    title: 'HTTP Cache Tags',
    sortOrder: 3,
  });
  await treeService.deleteNode(guides.id);
  await assert.rejects(
    () => treeService.deleteNode(reference.id),
    /Cannot delete node with children/,
  );
  await treeService.deleteNode(cacheTags.id);
  await treeService.deleteNode(reference.id);

  assert.equal(moved.parentId, reference.id);
  assert.equal(moved.title, 'HTTP Cache Tags');
  assert.equal(moved.sortOrder, 3);
  assert.deepEqual(await treeService.listTree(), []);
});
