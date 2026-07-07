import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAdminShellPageData, type AdminShellLoaderDependencies } from './admin-shell-loader.ts';
import type { ContentItem } from '../content/types.ts';
import type { SiteSettings } from '../settings/site-settings.ts';
import { createRumOperationsModel } from '../performance/rum-operations.ts';

const contentItem = {
  id: 'content-1',
  type: 'post',
  slug: 'shell-post',
  title: 'Shell Post',
  status: 'published',
  visibility: 'public',
  listed: true,
  updatedAt: '2026-07-05T08:00:00.000Z',
  createdAt: '2026-07-05T08:00:00.000Z',
  excerpt: 'Loaded by shell.',
  readingMinutes: 3,
  tags: ['Shell'],
  body: [{ type: 'paragraph', text: 'Body.' }],
} satisfies ContentItem;

function createDependencies(calls: string[]): AdminShellLoaderDependencies {
  return {
    listAdminContent: async () => {
      calls.push('content:list');
      return [contentItem];
    },
    getContentForEditor: async (contentId) => {
      calls.push(`content:editor:${contentId}`);
      return {
        content: {
          id: contentId,
          slug: 'shell-post',
          title: 'Shell Post',
          subtitle: null,
          excerpt: 'Loaded by shell.',
          readingMinutes: 3,
          category: null,
          series: null,
          location: null,
          bodyJson: JSON.stringify([{ type: 'paragraph', text: 'Body.' }]),
          tagsJson: JSON.stringify(['Shell']),
        },
        revisions: [],
      };
    },
    getContentRevisions: async (contentId) => {
      calls.push(`content:revisions:${contentId}`);
      return { content: contentItem, revisions: [] };
    },
    getContentShares: async (contentId) => {
      calls.push(`content:shares:${contentId}`);
      return { content: contentItem, shares: [] };
    },
    listMediaRows: async () => {
      calls.push('media:list');
      return [];
    },
    listTags: async () => {
      calls.push('tags:list');
      return [
        { name: 'Architecture', slug: 'architecture', visibility: 'public', contentCount: 2 },
        { name: 'Draft Workflow', slug: 'draft-workflow', visibility: 'internal', contentCount: 1 },
      ];
    },
    getSiteSettings: async () => {
      calls.push('settings:get');
      return {
        siteName: 'Corvine',
        siteDescription: 'Corvine keeps public reading light and private drafting separate.',
        theme: { mode: 'system', accentColor: '#3f6f5f' },
        observability: { rumEnabled: false },
      } satisfies SiteSettings;
    },
    getRumOperationsModel: async () => {
      calls.push('rum:model');
      return createRumOperationsModel({
        aggregate: {
          totalCount: 1,
          metrics: [{ name: 'LCP', count: 1, averageValue: 3200 }],
        },
      });
    },
  };
}

test('admin shell loader returns content-list payload without loading media or operations', async () => {
  const calls: string[] = [];
  const pageData = await loadAdminShellPageData('/admin/content/', createDependencies(calls));

  assert.equal(pageData.model.route.key, 'content');
  assert.equal(pageData.payload.kind, 'content-list');
  assert.deepEqual(calls, ['content:list']);

  if (pageData.payload.kind !== 'content-list') {
    assert.fail('expected content-list payload');
  }

  assert.equal(pageData.payload.props.rows.length, 1);
  assert.equal(pageData.payload.props.summary.total, 1);
});

test('admin shell loader returns editor payload scoped to the requested content id', async () => {
  const calls: string[] = [];
  const pageData = await loadAdminShellPageData('/admin/content/content-1/', createDependencies(calls));

  assert.equal(pageData.payload.kind, 'editor');
  assert.deepEqual(calls, ['content:editor:content-1']);
});

test('admin shell loader returns media payload without loading editor data', async () => {
  const calls: string[] = [];
  const pageData = await loadAdminShellPageData('/admin/media/', createDependencies(calls));

  assert.equal(pageData.payload.kind, 'media');
  assert.deepEqual(calls, ['media:list']);
});

test('admin shell loader returns tags payload with isolated tag data', async () => {
  const calls: string[] = [];
  const pageData = await loadAdminShellPageData('/admin/tags/', createDependencies(calls));

  assert.equal(pageData.payload.kind, 'tags');
  assert.deepEqual(calls, ['tags:list']);

  if (pageData.payload.kind !== 'tags') {
    assert.fail('expected tags payload');
  }

  assert.deepEqual(pageData.payload.props.summary, {
    total: 2,
    public: 1,
    internal: 1,
    assignedContent: 3,
  });
});

test('admin shell loader returns not-found payload for unknown admin routes', async () => {
  const calls: string[] = [];
  const pageData = await loadAdminShellPageData('/admin/missing/', createDependencies(calls));

  assert.equal(pageData.model.route.status, 404);
  assert.deepEqual(pageData.payload, {
    kind: 'not-found',
    title: '后台页面不存在',
    message: '/admin/missing/ 不属于后台 SPA shell 已知路由。',
  });
  assert.deepEqual(calls, []);
});

test('admin shell loader returns settings payload without loading content or media', async () => {
  const calls: string[] = [];
  const pageData = await loadAdminShellPageData('/admin/settings/', createDependencies(calls));

  assert.equal(pageData.payload.kind, 'settings');
  assert.deepEqual(calls, ['settings:get']);

  if (pageData.payload.kind !== 'settings') {
    assert.fail('expected settings payload');
  }

  assert.equal(pageData.payload.props.initialSettings.siteName, 'Corvine');
  assert.equal(pageData.payload.props.endpoint, '/api/admin/settings');
});

test('admin shell loader returns rum payload without loading content or media', async () => {
  const calls: string[] = [];
  const pageData = await loadAdminShellPageData('/admin/performance/', createDependencies(calls));

  assert.equal(pageData.payload.kind, 'rum');
  assert.deepEqual(calls, ['rum:model']);

  if (pageData.payload.kind !== 'rum') {
    assert.fail('expected rum payload');
  }

  assert.equal(pageData.payload.model.title, '性能观测');
  assert.equal(pageData.payload.model.endpoint, '/api/admin/performance/rum');
  assert.equal(pageData.payload.model.metrics[0]?.name, 'LCP');
});
