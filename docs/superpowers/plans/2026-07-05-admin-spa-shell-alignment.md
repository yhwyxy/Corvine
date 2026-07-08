# Admin React SPA Shell Alignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将后台从多个分散 Astro 页面/Islands 迁移为 `src/pages/admin/[...slug].astro` 下挂载的单 React SPA shell，并让编辑器、媒体库、任务状态、审计、标签和分享设置共享一致的后台路由边界。

**Architecture:** 保留 Astro 负责认证、私有缓存响应头和首屏数据装载；React 负责 `/admin/**` 内部路由、导航和功能域组件装配。新增纯 route model 与 server loader，catch-all Astro 页面和 `/api/admin/shell` 共用同一 loader，客户端导航通过 History API 加 shell 数据 API 更新页面，同时保持 Plate 编辑器、媒体库、运维面板等功能域状态彼此隔离。

**Tech Stack:** Astro 7, React 19, TypeScript 6, Node `>=22.12.0`, existing `node:test`, existing admin services, no new runtime dependency.

## Global Constraints

- 设计来源：`docs/design.md` 11.4 明确要求后台“不拆成多个零散 Astro Islands”，在 `src/pages/admin/[...slug].astro` 下挂载完整 React SPA。
- 后台不承担 SEO 和首屏轻量化目标；所有后台 HTML 继续 `noindex`，响应继续使用 `Cache-Control: private, no-store`。
- 不新增 React Router 依赖；用轻量 route matcher、History API 和 discriminated union payload 达成内部路由一致性。
- PlateJS 编辑器状态保持在 `PlateContentEditor` 内部，不放入 shell 全局状态。
- 媒体库、后台任务、审计日志、站点设置、标签、分享设置使用独立 payload/cache scope，不把所有 API 数据塞进一个全局 store。
- 重型模块使用 `React.lazy` 做 component-level code split；shell 初始 bundle 只包含导航、路由状态和轻量状态视图。
- 旧的 `src/pages/admin/**` 具体 `.astro` 页面会抢占 catch-all，必须在迁移任务中删除或合并，不能保留为独立 Island 入口。
- 保持现有 API、服务层和表结构；本计划不引入多用户权限、完整 AI provider 管理 UI、性能 dashboard 或 authenticated media proxy。

---

## File Structure

- Create `src/lib/admin/admin-shell.ts`
  - 纯 TypeScript route model、path normalization、route matching、navigation groups、shell model 类型。
- Create `src/lib/admin/admin-shell.test.ts`
  - 覆盖设计要求的 `/admin`、`/admin/content`、`/admin/content/:id`、`/admin/knowledge`、`/admin/media`、`/admin/jobs`、`/admin/audit`、`/admin/settings`、`/admin/tags`。
- Create `src/lib/admin/admin-shell-loader.ts`
  - 服务端数据装载器，按 route 返回 discriminated union payload；供 Astro catch-all 和 shell JSON API 共用。
- Create `src/lib/admin/admin-shell-loader.test.ts`
  - 使用注入式 fake dependencies 验证 loader 按 route 只触发对应功能域数据，避免媒体/任务刷新影响编辑器 payload。
- Create `src/components/admin/AdminAppShell.tsx`
  - 单 React SPA shell，负责内部路由状态、导航、shell API 加载、错误状态和懒加载功能域组件。
- Create `src/components/admin/AdminRevisionsPanel.tsx`
  - React 版本历史视图，替代 `src/pages/admin/content/[id]/revisions.astro` 的 Astro markup。
- Create `src/components/admin/AdminSharesPanel.tsx`
  - React 分享设置视图，替代 `src/pages/admin/content/[id]/shares.astro` 的 Astro markup。
- Create `src/components/admin/AdminKnowledgePanel.tsx`
  - React 知识树入口视图，读取已存在 `/api/admin/knowledge/tree` 链接并保持在 SPA shell 内。
- Create `src/pages/admin/[...slug].astro`
  - 唯一后台 Astro 页面入口，执行 admin session 校验、private cache header、首屏 shell data loader，并挂载 `<AdminAppShell client:load />`。
- Create `src/pages/api/admin/shell.ts`
  - 后台 shell JSON API，供 React 内部导航按 path 拉取 route payload。
- Create `src/styles/admin.css`
  - 从旧 Astro admin 页面迁移出的全局 admin class 样式，保证删除旧页面后样式不丢失。
- Create `src/lib/operations/admin-shell-routes.test.ts`
  - 文件系统回归测试，确保 catch-all 存在，旧 admin `.astro` 入口不存在，避免未来重新拆成多个 Islands。
- Modify `src/lib/content/admin-workbench.ts`
  - 将 content edit canonical href 从 `/admin/content/:id/edit/` 改为 `/admin/content/:id/`，保留 route matcher 对旧 `/edit/` 的兼容。
- Modify `src/lib/content/admin-workbench.test.ts`
  - 更新 canonical href 断言。
- Modify `src/components/admin/AdminContentWorkbench.tsx`
  - 导出 props interface，并让内部链接继续使用 shell 内路径。
- Modify `src/components/admin/AdminOperationsPanel.tsx`
  - 导出 props interface；保持 route card href 指向 `/admin/jobs/` 等 shell 路径。
- Modify `src/components/admin/PlateContentEditor.tsx`
  - 导出 props interface，供 shell payload 类型复用。
- Modify `docs/implementation-status.md`
  - 将 “Admin operations surfaces” 更新为单 React SPA shell 状态。
- Modify `src/lib/operations/implementation-status.test.ts`
  - 增加状态文档不再描述“多个私有入口页”的回归断言。
- Remove `src/pages/admin/content/index.astro`
- Remove `src/pages/admin/content/[id]/edit.astro`
- Remove `src/pages/admin/content/[id]/revisions.astro`
- Remove `src/pages/admin/content/[id]/shares.astro`
- Remove `src/pages/admin/media/index.astro`
- Remove `src/pages/admin/jobs.astro`
- Remove `src/pages/admin/audit.astro`
- Remove `src/pages/admin/settings.astro`
- Remove `src/pages/admin/tags.astro`

---

### Task 1: Admin Shell Route Model

**Files:**
- Create: `src/lib/admin/admin-shell.ts`
- Create: `src/lib/admin/admin-shell.test.ts`
- Modify: `src/lib/content/admin-workbench.ts`
- Modify: `src/lib/content/admin-workbench.test.ts`

**Interfaces:**
- Produces:
  - `type AdminShellRouteKey = 'content' | 'content-edit' | 'content-revisions' | 'content-shares' | 'knowledge' | 'media' | 'jobs' | 'audit' | 'settings' | 'tags' | 'not-found'`
  - `type AdminShellDataKind = 'content-list' | 'editor' | 'revisions' | 'shares' | 'knowledge' | 'media' | 'operations' | 'not-found'`
  - `interface AdminShellRouteMatch { key: AdminShellRouteKey; dataKind: AdminShellDataKind; pathname: string; canonicalPath: string; title: string; contentId?: string; operationKey?: AdminOperationKey; status: 200 | 404 }`
  - `interface AdminShellNavItem { key: AdminShellRouteKey; label: string; href: string; group: 'content' | 'library' | 'operations'; dataKind: AdminShellDataKind }`
  - `interface AdminShellModel { initialPath: string; activeKey: AdminShellRouteKey; route: AdminShellRouteMatch; navItems: AdminShellNavItem[]; shellApiHref: string }`
  - `function normalizeAdminPath(pathname: string): string`
  - `function matchAdminShellRoute(pathname: string): AdminShellRouteMatch`
  - `function createAdminShellModel(pathname: string): AdminShellModel`
- Consumes:
  - `AdminOperationKey` from `src/lib/content/admin-operations.ts`

- [ ] **Step 1: Write the failing route model test**

Create `src/lib/admin/admin-shell.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAdminShellModel,
  matchAdminShellRoute,
  normalizeAdminPath,
} from './admin-shell.ts';

test('admin shell normalizes trailing slashes and nested admin paths', () => {
  assert.equal(normalizeAdminPath('/admin'), '/admin/');
  assert.equal(normalizeAdminPath('/admin/content'), '/admin/content/');
  assert.equal(normalizeAdminPath('/admin/content/content-1?ignored=true'), '/admin/content/content-1/');
  assert.equal(normalizeAdminPath('/not-admin'), '/admin/');
});

test('admin shell route matcher covers design admin routes', () => {
  assert.deepEqual(
    [
      '/admin/',
      '/admin/content/',
      '/admin/content/content-1/',
      '/admin/content/content-1/edit/',
      '/admin/content/content-1/revisions/',
      '/admin/content/content-1/shares/',
      '/admin/knowledge/',
      '/admin/media/',
      '/admin/jobs/',
      '/admin/audit/',
      '/admin/settings/',
      '/admin/tags/',
      '/admin/unknown/',
    ].map((path) => {
      const match = matchAdminShellRoute(path);
      return {
        path,
        key: match.key,
        dataKind: match.dataKind,
        canonicalPath: match.canonicalPath,
        contentId: match.contentId,
        operationKey: match.operationKey,
        status: match.status,
      };
    }),
    [
      {
        path: '/admin/',
        key: 'content',
        dataKind: 'content-list',
        canonicalPath: '/admin/content/',
        contentId: undefined,
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/content/',
        key: 'content',
        dataKind: 'content-list',
        canonicalPath: '/admin/content/',
        contentId: undefined,
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/content/content-1/',
        key: 'content-edit',
        dataKind: 'editor',
        canonicalPath: '/admin/content/content-1/',
        contentId: 'content-1',
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/content/content-1/edit/',
        key: 'content-edit',
        dataKind: 'editor',
        canonicalPath: '/admin/content/content-1/',
        contentId: 'content-1',
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/content/content-1/revisions/',
        key: 'content-revisions',
        dataKind: 'revisions',
        canonicalPath: '/admin/content/content-1/revisions/',
        contentId: 'content-1',
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/content/content-1/shares/',
        key: 'content-shares',
        dataKind: 'shares',
        canonicalPath: '/admin/content/content-1/shares/',
        contentId: 'content-1',
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/knowledge/',
        key: 'knowledge',
        dataKind: 'knowledge',
        canonicalPath: '/admin/knowledge/',
        contentId: undefined,
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/media/',
        key: 'media',
        dataKind: 'media',
        canonicalPath: '/admin/media/',
        contentId: undefined,
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/jobs/',
        key: 'jobs',
        dataKind: 'operations',
        canonicalPath: '/admin/jobs/',
        contentId: undefined,
        operationKey: 'jobs',
        status: 200,
      },
      {
        path: '/admin/audit/',
        key: 'audit',
        dataKind: 'operations',
        canonicalPath: '/admin/audit/',
        contentId: undefined,
        operationKey: 'audit',
        status: 200,
      },
      {
        path: '/admin/settings/',
        key: 'settings',
        dataKind: 'operations',
        canonicalPath: '/admin/settings/',
        contentId: undefined,
        operationKey: 'settings',
        status: 200,
      },
      {
        path: '/admin/tags/',
        key: 'tags',
        dataKind: 'operations',
        canonicalPath: '/admin/tags/',
        contentId: undefined,
        operationKey: 'tags',
        status: 200,
      },
      {
        path: '/admin/unknown/',
        key: 'not-found',
        dataKind: 'not-found',
        canonicalPath: '/admin/unknown/',
        contentId: undefined,
        operationKey: undefined,
        status: 404,
      },
    ],
  );
});

test('admin shell model exposes stable navigation for one SPA boundary', () => {
  const model = createAdminShellModel('/admin/media/');

  assert.equal(model.initialPath, '/admin/media/');
  assert.equal(model.activeKey, 'media');
  assert.equal(model.shellApiHref, '/api/admin/shell');
  assert.deepEqual(
    model.navItems.map((item) => ({
      key: item.key,
      href: item.href,
      group: item.group,
      dataKind: item.dataKind,
    })),
    [
      { key: 'content', href: '/admin/content/', group: 'content', dataKind: 'content-list' },
      { key: 'knowledge', href: '/admin/knowledge/', group: 'content', dataKind: 'knowledge' },
      { key: 'media', href: '/admin/media/', group: 'library', dataKind: 'media' },
      { key: 'jobs', href: '/admin/jobs/', group: 'operations', dataKind: 'operations' },
      { key: 'audit', href: '/admin/audit/', group: 'operations', dataKind: 'operations' },
      { key: 'settings', href: '/admin/settings/', group: 'operations', dataKind: 'operations' },
      { key: 'tags', href: '/admin/tags/', group: 'operations', dataKind: 'operations' },
    ],
  );
});
```

Modify `src/lib/content/admin-workbench.test.ts` edit action assertion:

```ts
edit: '/admin/content/content-1/',
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```bash
npm test -- src/lib/admin/admin-shell.test.ts src/lib/content/admin-workbench.test.ts
```

Expected: `src/lib/admin/admin-shell.ts` cannot be found, and `admin-workbench.test.ts` fails because the current edit href is `/admin/content/content-1/edit/`.

- [ ] **Step 3: Implement minimal route model and canonical edit href**

Create `src/lib/admin/admin-shell.ts`:

```ts
import type { AdminOperationKey } from '../content/admin-operations.ts';

export type AdminShellRouteKey =
  | 'content'
  | 'content-edit'
  | 'content-revisions'
  | 'content-shares'
  | 'knowledge'
  | 'media'
  | 'jobs'
  | 'audit'
  | 'settings'
  | 'tags'
  | 'not-found';

export type AdminShellDataKind =
  | 'content-list'
  | 'editor'
  | 'revisions'
  | 'shares'
  | 'knowledge'
  | 'media'
  | 'operations'
  | 'not-found';

export interface AdminShellRouteMatch {
  key: AdminShellRouteKey;
  dataKind: AdminShellDataKind;
  pathname: string;
  canonicalPath: string;
  title: string;
  contentId?: string;
  operationKey?: AdminOperationKey;
  status: 200 | 404;
}

export interface AdminShellNavItem {
  key: AdminShellRouteKey;
  label: string;
  href: string;
  group: 'content' | 'library' | 'operations';
  dataKind: AdminShellDataKind;
}

export interface AdminShellModel {
  initialPath: string;
  activeKey: AdminShellRouteKey;
  route: AdminShellRouteMatch;
  navItems: AdminShellNavItem[];
  shellApiHref: string;
}

const operationRoutes = new Map<string, { key: AdminOperationKey; title: string }>([
  ['jobs', { key: 'jobs', title: '后台任务' }],
  ['audit', { key: 'audit', title: '审计日志' }],
  ['settings', { key: 'settings', title: '站点设置' }],
  ['tags', { key: 'tags', title: '标签管理' }],
]);

export const adminShellNavItems: AdminShellNavItem[] = [
  { key: 'content', label: '内容', href: '/admin/content/', group: 'content', dataKind: 'content-list' },
  { key: 'knowledge', label: '知识', href: '/admin/knowledge/', group: 'content', dataKind: 'knowledge' },
  { key: 'media', label: '媒体', href: '/admin/media/', group: 'library', dataKind: 'media' },
  { key: 'jobs', label: '任务', href: '/admin/jobs/', group: 'operations', dataKind: 'operations' },
  { key: 'audit', label: '审计', href: '/admin/audit/', group: 'operations', dataKind: 'operations' },
  { key: 'settings', label: '设置', href: '/admin/settings/', group: 'operations', dataKind: 'operations' },
  { key: 'tags', label: '标签', href: '/admin/tags/', group: 'operations', dataKind: 'operations' },
];

export function normalizeAdminPath(pathname: string): string {
  const pathOnly = pathname.split('?')[0]?.split('#')[0] ?? '/admin/';

  if (!pathOnly.startsWith('/admin')) {
    return '/admin/';
  }

  return pathOnly.endsWith('/') ? pathOnly : `${pathOnly}/`;
}

export function matchAdminShellRoute(pathname: string): AdminShellRouteMatch {
  const normalized = normalizeAdminPath(pathname);
  const segments = normalized.split('/').filter(Boolean);
  const [, section, contentId, action] = segments;

  if (normalized === '/admin/' || normalized === '/admin/content/') {
    return createMatch({
      key: 'content',
      dataKind: 'content-list',
      pathname: normalized,
      canonicalPath: '/admin/content/',
      title: '内容工作台',
    });
  }

  if (section === 'content' && contentId && (!action || action === 'edit')) {
    return createMatch({
      key: 'content-edit',
      dataKind: 'editor',
      pathname: normalized,
      canonicalPath: `/admin/content/${encodeURIComponent(contentId)}/`,
      title: '编辑内容',
      contentId,
    });
  }

  if (section === 'content' && contentId && action === 'revisions') {
    return createMatch({
      key: 'content-revisions',
      dataKind: 'revisions',
      pathname: normalized,
      canonicalPath: `/admin/content/${encodeURIComponent(contentId)}/revisions/`,
      title: '发布版本',
      contentId,
    });
  }

  if (section === 'content' && contentId && action === 'shares') {
    return createMatch({
      key: 'content-shares',
      dataKind: 'shares',
      pathname: normalized,
      canonicalPath: `/admin/content/${encodeURIComponent(contentId)}/shares/`,
      title: '分享设置',
      contentId,
    });
  }

  if (section === 'knowledge' && segments.length === 2) {
    return createMatch({
      key: 'knowledge',
      dataKind: 'knowledge',
      pathname: normalized,
      canonicalPath: '/admin/knowledge/',
      title: '知识树',
    });
  }

  if (section === 'media' && segments.length === 2) {
    return createMatch({
      key: 'media',
      dataKind: 'media',
      pathname: normalized,
      canonicalPath: '/admin/media/',
      title: '媒体库',
    });
  }

  const operation = section ? operationRoutes.get(section) : undefined;

  if (operation && segments.length === 2) {
    return createMatch({
      key: operation.key,
      dataKind: 'operations',
      pathname: normalized,
      canonicalPath: `/admin/${operation.key}/`,
      title: operation.title,
      operationKey: operation.key,
    });
  }

  return {
    key: 'not-found',
    dataKind: 'not-found',
    pathname: normalized,
    canonicalPath: normalized,
    title: '后台页面不存在',
    status: 404,
  };
}

export function createAdminShellModel(pathname: string): AdminShellModel {
  const route = matchAdminShellRoute(pathname);

  return {
    initialPath: route.pathname,
    activeKey: route.key,
    route,
    navItems: adminShellNavItems,
    shellApiHref: '/api/admin/shell',
  };
}

function createMatch(input: Omit<AdminShellRouteMatch, 'status'>): AdminShellRouteMatch {
  return {
    ...input,
    status: 200,
  };
}
```

Modify `src/lib/content/admin-workbench.ts`:

```ts
edit: `/admin/content/${item.id}/`,
```

- [ ] **Step 4: Run tests to verify they pass**

Run:

```bash
npm test -- src/lib/admin/admin-shell.test.ts src/lib/content/admin-workbench.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/admin/admin-shell.ts src/lib/admin/admin-shell.test.ts src/lib/content/admin-workbench.ts src/lib/content/admin-workbench.test.ts
git commit -m "feat: add admin shell route model"
```

---

### Task 2: Shared Admin Shell Loader

**Files:**
- Create: `src/lib/admin/admin-shell-loader.ts`
- Create: `src/lib/admin/admin-shell-loader.test.ts`
- Modify: `src/components/admin/AdminContentWorkbench.tsx`
- Modify: `src/components/admin/AdminOperationsPanel.tsx`
- Modify: `src/components/admin/PlateContentEditor.tsx`

**Interfaces:**
- Consumes:
  - `createAdminShellModel(pathname: string)` from Task 1
  - Existing content, media, tag, share, operations services
- Produces:
  - `type AdminShellPayload = AdminContentListPayload | AdminEditorPayload | AdminRevisionsPayload | AdminSharesPayload | AdminKnowledgePayload | AdminMediaPayload | AdminOperationsPayload | AdminNotFoundPayload`
  - `interface AdminShellPageData { model: AdminShellModel; payload: AdminShellPayload }`
  - `interface AdminShellLoaderDependencies` with injectable functions for tests
  - `async function loadAdminShellPageData(pathname: string, dependencies?: Partial<AdminShellLoaderDependencies>): Promise<AdminShellPageData>`

- [ ] **Step 1: Export existing component prop interfaces**

Modify `src/components/admin/AdminContentWorkbench.tsx`:

```ts
export interface AdminContentWorkbenchProps {
  rows: AdminWorkbenchRow[];
  createActions: AdminWorkbenchCreateAction[];
  summary: AdminWorkbenchSummary;
  knowledgeTreePath: string;
}
```

Modify `src/components/admin/AdminOperationsPanel.tsx`:

```ts
export interface AdminOperationsPanelProps {
  model: AdminOperationsModel;
  activeKey?: AdminOperationKey;
}
```

Modify `src/components/admin/PlateContentEditor.tsx`:

```ts
export interface PlateContentEditorProps {
  contentId: string;
  initialSlug: string;
  initialTitle: string;
  initialSubtitle?: string;
  initialExcerpt: string;
  initialReadingMinutes: number;
  initialTags: string[];
  initialCategory?: string;
  initialSeries?: string;
  initialLocation?: string;
  initialBlocks: ContentBlock[];
  initialRevisions: ContentRevision[];
}
```

- [ ] **Step 2: Write the failing loader test**

Create `src/lib/admin/admin-shell-loader.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAdminShellPageData, type AdminShellLoaderDependencies } from './admin-shell-loader.ts';
import type { ContentItem } from '../content/types.ts';

const contentItem = {
  id: 'content-1',
  type: 'post',
  slug: 'shell-post',
  title: 'Shell Post',
  status: 'published',
  visibility: 'public',
  listed: true,
  updatedAt: '2026-07-05T08:00:00.000Z',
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
    getTagCounts: async () => {
      calls.push('tags:counts');
      return { public: 2, internal: 1 };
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

test('admin shell loader returns operations payload with tag counts only for tags route', async () => {
  const calls: string[] = [];
  const pageData = await loadAdminShellPageData('/admin/tags/', createDependencies(calls));

  assert.equal(pageData.payload.kind, 'operations');
  assert.deepEqual(calls, ['tags:counts']);

  if (pageData.payload.kind !== 'operations') {
    assert.fail('expected operations payload');
  }

  assert.equal(pageData.payload.activeKey, 'tags');
  assert.match(pageData.payload.props.model.routes.at(-1)?.status ?? '', /2 public \/ 1 internal/);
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
```

- [ ] **Step 3: Run test to verify it fails**

Run:

```bash
npm test -- src/lib/admin/admin-shell-loader.test.ts
```

Expected: `src/lib/admin/admin-shell-loader.ts` cannot be found.

- [ ] **Step 4: Implement loader with injected dependencies**

Create `src/lib/admin/admin-shell-loader.ts` with these exported payload types and loader branches:

```ts
import { eq } from 'drizzle-orm';
import type { AdminContentWorkbenchProps } from '../../components/admin/AdminContentWorkbench.tsx';
import type { AdminMediaLibraryProps } from '../../components/admin/AdminMediaLibrary.tsx';
import type { AdminOperationsPanelProps } from '../../components/admin/AdminOperationsPanel.tsx';
import type { PlateContentEditorProps } from '../../components/admin/PlateContentEditor.tsx';
import { createAdminOperationsModel, type AdminOperationKey } from '../content/admin-operations.ts';
import {
  createAdminWorkbenchCreateActions,
  createAdminWorkbenchRows,
  createAdminWorkbenchSummary,
} from '../content/admin-workbench.ts';
import { createContentService } from '../content/content-service.ts';
import type { ContentItem, ContentBlock } from '../content/types.ts';
import { getContentDatabase } from '../db/runtime.ts';
import * as schema from '../db/schema.ts';
import { createAdminMediaRows, type AdminMediaRow } from '../media/admin-media.ts';
import { getMediaService } from '../media/runtime.ts';
import { createContentShareService } from '../content/share-service.ts';
import { createTagService } from '../content/tag-service.ts';
import { createAdminShellModel, type AdminShellModel } from './admin-shell.ts';

export type AdminShellPayload =
  | { kind: 'content-list'; props: AdminContentWorkbenchProps }
  | { kind: 'editor'; props: PlateContentEditorProps }
  | { kind: 'revisions'; content: Pick<ContentItem, 'id' | 'title' | 'slug'>; revisions: Awaited<ReturnType<ReturnType<typeof createContentService>['listRevisions']>> }
  | { kind: 'shares'; content: Pick<ContentItem, 'id' | 'title' | 'status'>; shares: Awaited<ReturnType<ReturnType<typeof createContentShareService>['listContentShares']>>; sharePagePath: string }
  | { kind: 'knowledge'; title: string; treeApiHref: string }
  | { kind: 'media'; props: AdminMediaLibraryProps }
  | { kind: 'operations'; props: AdminOperationsPanelProps; activeKey: AdminOperationKey }
  | { kind: 'not-found'; title: string; message: string };

export interface AdminShellPageData {
  model: AdminShellModel;
  payload: AdminShellPayload;
}

export class AdminShellNotFoundError extends Error {
  readonly status = 404;

  constructor(message: string) {
    super(message);
    this.name = 'AdminShellNotFoundError';
  }
}

export interface AdminShellLoaderDependencies {
  listAdminContent(): Promise<ContentItem[]>;
  getContentForEditor(contentId: string): Promise<{
    content: {
      id: string;
      slug: string;
      title: string;
      subtitle: string | null;
      excerpt: string;
      readingMinutes: number;
      category: string | null;
      series: string | null;
      location: string | null;
      bodyJson: string;
      tagsJson: string;
    };
    revisions: PlateContentEditorProps['initialRevisions'];
  }>;
  getContentRevisions(contentId: string): Promise<{
    content: Pick<ContentItem, 'id' | 'title' | 'slug'>;
    revisions: Extract<AdminShellPayload, { kind: 'revisions' }>['revisions'];
  }>;
  getContentShares(contentId: string): Promise<{
    content: Pick<ContentItem, 'id' | 'title' | 'status'>;
    shares: Extract<AdminShellPayload, { kind: 'shares' }>['shares'];
  }>;
  listMediaRows(): Promise<AdminMediaRow[]>;
  getTagCounts(): Promise<{ public: number; internal: number }>;
}
```

In the same file, implement:

```ts
export async function loadAdminShellPageData(
  pathname: string,
  dependencies: AdminShellLoaderDependencies = createRuntimeDependencies(),
): Promise<AdminShellPageData> {
  const model = createAdminShellModel(pathname);
  const route = model.route;

  if (route.dataKind === 'content-list') {
    const content = await dependencies.listAdminContent();
    const rows = createAdminWorkbenchRows(content);
    return {
      model,
      payload: {
        kind: 'content-list',
        props: {
          rows,
          createActions: createAdminWorkbenchCreateActions(),
          summary: createAdminWorkbenchSummary(content),
          knowledgeTreePath: rows[0]?.actions.knowledgeTree ?? '/api/admin/knowledge/tree',
        },
      },
    };
  }

  if (route.dataKind === 'editor' && route.contentId) {
    const { content, revisions } = await dependencies.getContentForEditor(route.contentId);
    return {
      model,
      payload: {
        kind: 'editor',
        props: {
          contentId: content.id,
          initialSlug: content.slug,
          initialTitle: content.title,
          initialSubtitle: content.subtitle ?? undefined,
          initialExcerpt: content.excerpt,
          initialReadingMinutes: content.readingMinutes,
          initialTags: JSON.parse(content.tagsJson) as string[],
          initialCategory: content.category ?? undefined,
          initialSeries: content.series ?? undefined,
          initialLocation: content.location ?? undefined,
          initialBlocks: JSON.parse(content.bodyJson) as ContentBlock[],
          initialRevisions: revisions,
        },
      },
    };
  }

  if (route.dataKind === 'revisions' && route.contentId) {
    const { content, revisions } = await dependencies.getContentRevisions(route.contentId);
    return { model, payload: { kind: 'revisions', content, revisions } };
  }

  if (route.dataKind === 'shares' && route.contentId) {
    const { content, shares } = await dependencies.getContentShares(route.contentId);
    return {
      model,
      payload: {
        kind: 'shares',
        content,
        shares,
        sharePagePath: `/admin/content/${encodeURIComponent(route.contentId)}/shares/`,
      },
    };
  }

  if (route.dataKind === 'knowledge') {
    return {
      model,
      payload: { kind: 'knowledge', title: '知识树', treeApiHref: '/api/admin/knowledge/tree' },
    };
  }

  if (route.dataKind === 'media') {
    return { model, payload: { kind: 'media', props: { initialRows: await dependencies.listMediaRows() } } };
  }

  if (route.dataKind === 'operations' && route.operationKey) {
    const tagCounts = route.operationKey === 'tags' ? await dependencies.getTagCounts() : undefined;
    return {
      model,
      payload: {
        kind: 'operations',
        activeKey: route.operationKey,
        props: {
          model: createAdminOperationsModel({ activeKey: route.operationKey, tagCounts }),
          activeKey: route.operationKey,
        },
      },
    };
  }

  return {
    model,
    payload: {
      kind: 'not-found',
      title: '后台页面不存在',
      message: `${route.pathname} 不属于后台 SPA shell 已知路由。`,
    },
  };
}
```

Add `createRuntimeDependencies()` and the shared content lookup helper below it:

```ts
function createRuntimeDependencies(): AdminShellLoaderDependencies {
  return {
    async listAdminContent() {
      const service = createContentService(await getContentDatabase());
      return service.listAdminContent();
    },
    async getContentForEditor(contentId) {
      const database = await getContentDatabase();
      const content = await findContentRow(database, contentId);
      const revisions = await createContentService(database).listRevisions(content.id);

      return { content, revisions };
    },
    async getContentRevisions(contentId) {
      const database = await getContentDatabase();
      const content = await findContentRow(database, contentId);
      const revisions = await createContentService(database).listRevisions(contentId);

      return {
        content: {
          id: content.id,
          title: content.title,
          slug: content.slug,
        },
        revisions,
      };
    },
    async getContentShares(contentId) {
      const database = await getContentDatabase();
      const content = await findContentRow(database, contentId);
      const shares = await createContentShareService(database).listContentShares(contentId);

      return {
        content: {
          id: content.id,
          title: content.title,
          status: content.status,
        },
        shares,
      };
    },
    async listMediaRows() {
      const service = await getMediaService();
      return createAdminMediaRows(await service.listAssets());
    },
    async getTagCounts() {
      const tags = createTagService(await getContentDatabase());
      const [publicTags, internalTags] = await Promise.all([
        tags.listTags({ visibility: 'public' }),
        tags.listTags({ visibility: 'internal' }),
      ]);

      return {
        public: publicTags.length,
        internal: internalTags.length,
      };
    },
  };
}

async function findContentRow(database: Awaited<ReturnType<typeof getContentDatabase>>, contentId: string) {
  const content = await database.db.query.contentItems.findFirst({
    where: eq(schema.contentItems.id, contentId),
  });

  if (!content) {
    throw new AdminShellNotFoundError(`Content not found: ${contentId}`);
  }

  return content;
}
```

Wrap each content-detail branch in `loadAdminShellPageData()` with `try/catch` so missing content becomes a shell 404 payload instead of a server error:

```ts
function createNotFoundPageData(model: AdminShellModel, message: string): AdminShellPageData {
  return {
    model: {
      ...model,
      activeKey: 'not-found',
      route: {
        ...model.route,
        key: 'not-found',
        dataKind: 'not-found',
        title: '后台页面不存在',
        status: 404,
      },
    },
    payload: {
      kind: 'not-found',
      title: '后台页面不存在',
      message,
    },
  };
}
```

Use it in the editor, revisions, and shares branches:

```ts
try {
  const { content, revisions } = await dependencies.getContentForEditor(route.contentId);
  return {
    model,
    payload: {
      kind: 'editor',
      props: {
        contentId: content.id,
        initialSlug: content.slug,
        initialTitle: content.title,
        initialSubtitle: content.subtitle ?? undefined,
        initialExcerpt: content.excerpt,
        initialReadingMinutes: content.readingMinutes,
        initialTags: JSON.parse(content.tagsJson) as string[],
        initialCategory: content.category ?? undefined,
        initialSeries: content.series ?? undefined,
        initialLocation: content.location ?? undefined,
        initialBlocks: JSON.parse(content.bodyJson) as ContentBlock[],
        initialRevisions: revisions,
      },
    },
  };
} catch (error) {
  if (error instanceof AdminShellNotFoundError) {
    return createNotFoundPageData(model, error.message);
  }

  throw error;
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run:

```bash
npm test -- src/lib/admin/admin-shell-loader.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/admin/admin-shell-loader.ts src/lib/admin/admin-shell-loader.test.ts src/components/admin/AdminContentWorkbench.tsx src/components/admin/AdminOperationsPanel.tsx src/components/admin/PlateContentEditor.tsx
git commit -m "feat: share admin shell data loader"
```

---

### Task 3: React AdminAppShell and Route Panels

**Files:**
- Create: `src/components/admin/AdminAppShell.tsx`
- Create: `src/components/admin/AdminRevisionsPanel.tsx`
- Create: `src/components/admin/AdminSharesPanel.tsx`
- Create: `src/components/admin/AdminKnowledgePanel.tsx`
- Create: `src/styles/admin.css`

**Interfaces:**
- Consumes:
  - `AdminShellModel`, `AdminShellPayload` from Tasks 1-2
  - Existing components `AdminContentWorkbench`, `AdminMediaLibrary`, `AdminOperationsPanel`, `PlateContentEditor`
- Produces:
  - `interface AdminAppShellProps { initialModel: AdminShellModel; initialPayload: AdminShellPayload }`
  - SPA-internal navigation handler that calls `/api/admin/shell?path=<encoded path>`

- [ ] **Step 1: Create route panel components**

Create `src/components/admin/AdminKnowledgePanel.tsx`:

```tsx
interface AdminKnowledgePanelProps {
  title: string;
  treeApiHref: string;
}

export default function AdminKnowledgePanel({ title, treeApiHref }: AdminKnowledgePanelProps) {
  return (
    <section className="admin-detail">
      <header className="admin-detail__header">
        <div>
          <p className="admin-detail__eyebrow">内容工作台</p>
          <h1 className="admin-detail__title">{title}</h1>
          <p className="admin-detail__subtitle">知识库目录和文章关联入口</p>
        </div>
        <a className="admin-detail__back" href="/admin/content/">
          内容工作台
        </a>
      </header>
      <p className="admin-detail__body">
        知识树数据入口：<code>{treeApiHref}</code>
      </p>
    </section>
  );
}
```

Create `src/components/admin/AdminRevisionsPanel.tsx`:

```tsx
import { formatDate } from '../../lib/content/format.ts';
import type { AdminShellPayload } from '../../lib/admin/admin-shell-loader.ts';

type AdminRevisionsPanelProps = Extract<AdminShellPayload, { kind: 'revisions' }>;

export default function AdminRevisionsPanel({ content, revisions }: AdminRevisionsPanelProps) {
  return (
    <section className="admin-detail">
      <header className="admin-detail__header">
        <div>
          <p className="admin-detail__eyebrow">内容工作台</p>
          <h1 className="admin-detail__title">发布版本</h1>
          <p className="admin-detail__subtitle">{content.title}</p>
        </div>
        <a className="admin-detail__back" href="/admin/content/">
          返回工作台
        </a>
      </header>

      {revisions.length === 0 ? (
        <p className="admin-detail__empty">暂无发布版本。</p>
      ) : (
        <ol className="admin-detail__list">
          {revisions.map((revision) => (
            <li className="admin-detail__item" key={revision.id}>
              <div>
                <p className="admin-detail__meta">
                  <span>#{revision.revisionNo}</span>
                  <span>{revision.reason}</span>
                  <time dateTime={revision.createdAt}>{formatDate(revision.createdAt)}</time>
                </p>
                <h2 className="admin-detail__item-title">{revision.title}</h2>
                <p className="admin-detail__body">{revision.excerpt}</p>
                <p className="admin-detail__tags">{revision.tags.join(' / ')}</p>
              </div>
              <code className="admin-detail__slug">{revision.slug}</code>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
```

Create `src/components/admin/AdminSharesPanel.tsx`:

```tsx
import type { AdminShellPayload } from '../../lib/admin/admin-shell-loader.ts';

type AdminSharesPanelProps = Extract<AdminShellPayload, { kind: 'shares' }>;

export default function AdminSharesPanel({ content, shares, sharePagePath }: AdminSharesPanelProps) {
  return (
    <section className="admin-detail">
      <header className="admin-detail__header">
        <div>
          <p className="admin-detail__eyebrow">内容工作台</p>
          <h1 className="admin-detail__title">分享链接</h1>
          <p className="admin-detail__subtitle">{content.title}</p>
        </div>
        <a className="admin-detail__back" href="/admin/content/">
          返回工作台
        </a>
      </header>

      {content.status === 'published' ? (
        <form className="admin-share-form" method="post" action={`/api/admin/content/${content.id}/shares`}>
          <input type="hidden" name="redirectTo" value={sharePagePath} />
          <label className="admin-share-form__field">
            <span>访问密码</span>
            <input name="password" type="password" autoComplete="new-password" />
          </label>
          <label className="admin-share-form__field">
            <span>过期时间</span>
            <input name="expiresAt" type="text" placeholder="2026-07-31T12:00:00.000Z" />
          </label>
          <label className="admin-share-form__check">
            <input name="listed" type="checkbox" value="true" />
            <span>允许出现在分享列表</span>
          </label>
          <button className="admin-detail__button" type="submit">
            创建分享
          </button>
        </form>
      ) : (
        <p className="admin-detail__empty">只有已发布内容可以创建分享。</p>
      )}

      {shares.length === 0 ? (
        <p className="admin-detail__empty">暂无分享链接。</p>
      ) : (
        <ol className="admin-detail__list">
          {shares.map((share) => (
            <li className="admin-detail__item" key={share.shareCode}>
              <div>
                <p className="admin-detail__meta">
                  <span>{share.enabled && !share.revokedAt ? '有效' : '已撤销'}</span>
                  <span>{share.passwordProtected ? '有密码' : '无密码'}</span>
                  {share.expiresAt && <span>过期 {share.expiresAt}</span>}
                </p>
                <h2 className="admin-detail__item-title">
                  <a href={`/p/${share.shareCode}/`}>/p/{share.shareCode}/</a>
                </h2>
              </div>
              {share.enabled && !share.revokedAt && (
                <form method="post" action={`/api/admin/shares/${share.shareCode}/revoke`}>
                  <input type="hidden" name="redirectTo" value={sharePagePath} />
                  <button className="admin-detail__button" type="submit">
                    撤销
                  </button>
                </form>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
```

- [ ] **Step 2: Create shared admin CSS**

Create `src/styles/admin.css` by moving the global admin selectors out of:

- `src/pages/admin/content/index.astro`
- `src/pages/admin/content/[id]/edit.astro`
- `src/pages/admin/content/[id]/revisions.astro`
- `src/pages/admin/content/[id]/shares.astro`
- `src/pages/admin/media/index.astro`

Include these selector groups exactly once:

```css
.admin-workbench { max-width: 52rem; }
.admin-media { max-width: 58rem; }
.admin-editor-page { max-width: 54rem; }
.admin-detail { max-width: 52rem; }
.admin-share-form { display: grid; gap: 0.85rem; margin-bottom: 1rem; }
.admin-shell { display: grid; gap: 1.5rem; }
.admin-shell__nav { display: flex; flex-wrap: wrap; gap: 0.45rem; margin-bottom: 1rem; }
.admin-shell__nav-link { border: 1px solid var(--color-border); border-radius: 6px; padding: 0.45rem 0.7rem; color: var(--color-text-secondary); font-size: 0.8125rem; }
.admin-shell__nav-link[aria-current='page'] { border-color: var(--color-primary); color: var(--color-primary); }
.admin-shell__status { color: var(--color-text-muted); font-size: 0.8125rem; }
```

Then paste the existing selector bodies for workbench, media, editor, detail, AI panel, and share form from the old files so visual behavior survives deleting those files. Keep class names unchanged because the existing React components already emit them.

- [ ] **Step 3: Create AdminAppShell**

Create `src/components/admin/AdminAppShell.tsx`:

```tsx
import * as React from 'react';
import type { AdminShellModel } from '../../lib/admin/admin-shell.ts';
import type { AdminShellPayload } from '../../lib/admin/admin-shell-loader.ts';

const AdminContentWorkbench = React.lazy(() => import('./AdminContentWorkbench.tsx'));
const AdminKnowledgePanel = React.lazy(() => import('./AdminKnowledgePanel.tsx'));
const AdminMediaLibrary = React.lazy(() => import('./AdminMediaLibrary.tsx'));
const AdminOperationsPanel = React.lazy(() => import('./AdminOperationsPanel.tsx'));
const AdminRevisionsPanel = React.lazy(() => import('./AdminRevisionsPanel.tsx'));
const AdminSharesPanel = React.lazy(() => import('./AdminSharesPanel.tsx'));
const PlateContentEditor = React.lazy(() => import('./PlateContentEditor.tsx'));

export interface AdminAppShellProps {
  initialModel: AdminShellModel;
  initialPayload: AdminShellPayload;
}

interface ShellResponse {
  model: AdminShellModel;
  payload: AdminShellPayload;
}

export default function AdminAppShell({ initialModel, initialPayload }: AdminAppShellProps) {
  const [model, setModel] = React.useState(initialModel);
  const [payload, setPayload] = React.useState(initialPayload);
  const [status, setStatus] = React.useState<'idle' | 'loading' | 'error'>('idle');
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    const onPopState = () => {
      void loadPath(window.location.pathname, { push: false });
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  async function loadPath(pathname: string, options: { push: boolean }) {
    if (pathname === model.route.pathname && status !== 'error') {
      return;
    }

    setStatus('loading');
    setError('');

    const response = await fetch(`${model.shellApiHref}?path=${encodeURIComponent(pathname)}`, {
      headers: { Accept: 'application/json' },
    });

    if (!response.ok) {
      setStatus('error');
      setError(`后台路由加载失败：${response.status}`);
      return;
    }

    const next = (await response.json()) as ShellResponse;
    setModel(next.model);
    setPayload(next.payload);
    setStatus('idle');

    if (options.push && window.location.pathname !== next.model.route.canonicalPath) {
      window.history.pushState(null, '', next.model.route.canonicalPath);
    }
  }

  function onNavigate(event: React.MouseEvent<HTMLAnchorElement>) {
    const href = event.currentTarget.getAttribute('href');

    if (!href || !href.startsWith('/admin/')) {
      return;
    }

    event.preventDefault();
    void loadPath(href, { push: true });
  }

  return (
    <div className="admin-shell">
      <nav className="admin-shell__nav" aria-label="后台导航">
        {model.navItems.map((item) => (
          <a
            aria-current={model.activeKey === item.key ? 'page' : undefined}
            className="admin-shell__nav-link"
            href={item.href}
            key={item.key}
            onClick={onNavigate}
          >
            {item.label}
          </a>
        ))}
      </nav>

      {status === 'loading' && <p className="admin-shell__status">加载中...</p>}
      {status === 'error' && <p className="admin-shell__status">{error}</p>}

      <React.Suspense fallback={<p className="admin-shell__status">加载模块...</p>}>
        <AdminShellRouteView payload={payload} />
      </React.Suspense>
    </div>
  );
}

function AdminShellRouteView({ payload }: { payload: AdminShellPayload }) {
  if (payload.kind === 'content-list') {
    return <AdminContentWorkbench {...payload.props} />;
  }

  if (payload.kind === 'editor') {
    return (
      <section className="admin-editor-page">
        <header className="admin-editor-page__header">
          <div>
            <p className="admin-editor-page__eyebrow">内容工作台</p>
            <h1 className="admin-editor-page__title">编辑草稿</h1>
          </div>
          <a className="admin-editor-page__back" href="/admin/content/">
            返回工作台
          </a>
        </header>
        <PlateContentEditor {...payload.props} />
      </section>
    );
  }

  if (payload.kind === 'revisions') {
    return <AdminRevisionsPanel {...payload} />;
  }

  if (payload.kind === 'shares') {
    return <AdminSharesPanel {...payload} />;
  }

  if (payload.kind === 'knowledge') {
    return <AdminKnowledgePanel title={payload.title} treeApiHref={payload.treeApiHref} />;
  }

  if (payload.kind === 'media') {
    return <AdminMediaLibrary {...payload.props} />;
  }

  if (payload.kind === 'operations') {
    return <AdminOperationsPanel {...payload.props} />;
  }

  return (
    <section className="admin-detail">
      <h1 className="admin-detail__title">{payload.title}</h1>
      <p className="admin-detail__empty">{payload.message}</p>
    </section>
  );
}
```

- [ ] **Step 4: Run type check to catch React/TS issues**

Run:

```bash
npm run check
```

Expected: PASS after fixing any type-only issues in the new components.

- [ ] **Step 5: Commit**

```bash
git add src/components/admin/AdminAppShell.tsx src/components/admin/AdminKnowledgePanel.tsx src/components/admin/AdminRevisionsPanel.tsx src/components/admin/AdminSharesPanel.tsx src/styles/admin.css
git commit -m "feat: add react admin app shell"
```

---

### Task 4: Catch-All Astro Entry and Shell JSON API

**Files:**
- Create: `src/pages/admin/[...slug].astro`
- Create: `src/pages/api/admin/shell.ts`
- Test through existing route/API tests and type check.

**Interfaces:**
- Consumes:
  - `loadAdminShellPageData(pathname)` from Task 2
  - `AdminAppShell` from Task 3
  - `requireAdminSession`, `applyHeaders`, `privateCacheHeaders`
- Produces:
  - Single Astro admin entry at `src/pages/admin/[...slug].astro`
  - Authenticated JSON route at `GET /api/admin/shell?path=/admin/media/`

- [ ] **Step 1: Create catch-all Astro page**

Create `src/pages/admin/[...slug].astro`:

```astro
---
import AdminAppShell from '../../components/admin/AdminAppShell.tsx'
import SiteLayout from '../../layouts/SiteLayout.astro'
import { requireAdminSession } from '../../lib/auth/require-admin.ts'
import { loadAdminShellPageData } from '../../lib/admin/admin-shell-loader.ts'
import { applyHeaders, privateCacheHeaders } from '../../lib/http/cache.ts'
import '../../styles/admin.css'

applyHeaders(Astro.response, privateCacheHeaders())

const session = await requireAdminSession(Astro.cookies)

if (!session) {
  return new Response('Not authenticated', {
    status: 401,
    headers: privateCacheHeaders(),
  })
}

const pathname = new URL(Astro.request.url).pathname
const pageData = await loadAdminShellPageData(pathname)

if (pageData.model.route.status === 404) {
  Astro.response.status = 404
}
---

<SiteLayout title={pageData.model.route.title} description="Corvine admin app shell" noindex>
  <AdminAppShell client:load initialModel={pageData.model} initialPayload={pageData.payload} />
</SiteLayout>
```

- [ ] **Step 2: Create authenticated shell API**

Create `src/pages/api/admin/shell.ts`:

```ts
import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../lib/auth/require-admin.ts';
import { loadAdminShellPageData } from '../../../lib/admin/admin-shell-loader.ts';
import { privateCacheHeaders } from '../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ cookies, request }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json(
      { error: 'Not authenticated' },
      { status: 401, headers: privateCacheHeaders() },
    );
  }

  const url = new URL(request.url);
  const path = url.searchParams.get('path') ?? '/admin/';

  if (!path.startsWith('/admin/')) {
    return Response.json(
      { error: 'Admin shell path is required' },
      { status: 400, headers: privateCacheHeaders() },
    );
  }

  const pageData = await loadAdminShellPageData(path);

  return Response.json(pageData, {
    status: pageData.model.route.status,
    headers: privateCacheHeaders(),
  });
};
```

- [ ] **Step 3: Run checks**

Run:

```bash
npm test -- src/lib/admin/admin-shell.test.ts src/lib/admin/admin-shell-loader.test.ts
npm run check
```

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add 'src/pages/admin/[...slug].astro' src/pages/api/admin/shell.ts
git commit -m "feat: mount admin spa catch-all"
```

---

### Task 5: Remove Route-Specific Astro Admin Pages

**Files:**
- Create: `src/lib/operations/admin-shell-routes.test.ts`
- Remove:
  - `src/pages/admin/content/index.astro`
  - `src/pages/admin/content/[id]/edit.astro`
  - `src/pages/admin/content/[id]/revisions.astro`
  - `src/pages/admin/content/[id]/shares.astro`
  - `src/pages/admin/media/index.astro`
  - `src/pages/admin/jobs.astro`
  - `src/pages/admin/audit.astro`
  - `src/pages/admin/settings.astro`
  - `src/pages/admin/tags.astro`

**Interfaces:**
- Consumes:
  - Catch-all route and shell API from Task 4
- Produces:
  - File-system route shape that lets `src/pages/admin/[...slug].astro` handle `/admin/**`

- [ ] **Step 1: Write the failing route structure regression test**

Create `src/lib/operations/admin-shell-routes.test.ts`:

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```bash
npm test -- src/lib/operations/admin-shell-routes.test.ts
```

Expected: FAIL while the old route-specific `.astro` files still exist.

- [ ] **Step 3: Remove old route-specific Astro pages**

Run:

```bash
git rm 'src/pages/admin/content/index.astro' 'src/pages/admin/content/[id]/edit.astro' 'src/pages/admin/content/[id]/revisions.astro' 'src/pages/admin/content/[id]/shares.astro' 'src/pages/admin/media/index.astro' 'src/pages/admin/jobs.astro' 'src/pages/admin/audit.astro' 'src/pages/admin/settings.astro' 'src/pages/admin/tags.astro'
```

This removal is required because Astro specific routes would otherwise shadow `src/pages/admin/[...slug].astro`.

- [ ] **Step 4: Run route regression and build checks**

Run:

```bash
npm test -- src/lib/operations/admin-shell-routes.test.ts
npm run check
npm run build
```

Expected: PASS. Direct URLs `/admin/content/`, `/admin/media/`, `/admin/jobs/`, `/admin/content/<id>/shares/` should now be resolved by the catch-all route.

- [ ] **Step 5: Commit**

```bash
git add src/lib/operations/admin-shell-routes.test.ts src/pages/admin src/pages/api/admin/shell.ts src/styles/admin.css
git commit -m "refactor: route admin pages through spa shell"
```

---

### Task 6: Documentation and Status Reconciliation

**Files:**
- Modify: `docs/implementation-status.md`
- Modify: `src/lib/operations/implementation-status.test.ts`

**Interfaces:**
- Consumes:
  - Completed single-shell implementation from Tasks 1-5
- Produces:
  - Status docs that no longer describe admin as multiple private entry pages

- [ ] **Step 1: Write the failing status test**

Modify `src/lib/operations/implementation-status.test.ts` by adding:

```ts
test('implementation status marks admin as a single React SPA shell', () => {
  const status = readFileSync('docs/implementation-status.md', 'utf8');

  assert.match(status, /Admin React SPA shell/i);
  assert.match(status, /src\/pages\/admin\/\[\.\.\.slug\]\.astro/);
  assert.doesNotMatch(status, /多个私有入口页/);
  assert.doesNotMatch(status, /新增 `\/admin\/jobs\/`、`\/admin\/audit\/`、`\/admin\/settings\/`、`\/admin\/tags\/` 私有入口页/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```bash
npm test -- src/lib/operations/implementation-status.test.ts
```

Expected: FAIL until docs are updated.

- [ ] **Step 3: Update implementation status**

In `docs/implementation-status.md`, replace the current “Admin operations surfaces” bullets in `Current Status` and `Phase 8 Progress` with wording that states:

```md
- Admin React SPA shell：后台 `/admin/**` 现在由 `src/pages/admin/[...slug].astro` 统一校验管理员 session、设置 `private, no-store`，并挂载单个 React `AdminAppShell`；内容工作台、Plate 编辑器、媒体库、任务、审计、设置、标签、版本和分享设置通过 shell route model 与 `/api/admin/shell` 保持同一 SPA 路由边界。
```

Keep the Foundation Only and Deferred sections unchanged unless a sentence directly contradicts the single-shell migration.

- [ ] **Step 4: Run status tests**

Run:

```bash
npm test -- src/lib/operations/implementation-status.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add docs/implementation-status.md src/lib/operations/implementation-status.test.ts
git commit -m "docs: record admin spa shell alignment"
```

---

### Task 7: Final Verification

**Files:**
- No planned file changes.

**Interfaces:**
- Consumes all prior tasks.
- Produces verification evidence for the new session handoff.

- [ ] **Step 1: Run full automated checks**

Run:

```bash
npm test
npm run check
npm run build
npm run performance:budget
```

Expected: all commands exit `0`.

- [ ] **Step 2: Verify generated route output manually from build**

After `npm run build`, inspect the build log. Expected signs:

- No Astro route conflict for `/admin/content/`, `/admin/media/`, `/admin/jobs/`, `/admin/audit/`, `/admin/settings/`, `/admin/tags/`.
- Admin pages are emitted through catch-all handling rather than the removed `.astro` entry files.
- Public performance budget still passes, confirming admin/editor/Plate code did not leak into public chunks.

- [ ] **Step 3: Optional local smoke check**

Run the Astro dev server in project-required background mode:

```bash
npm run astro -- dev --background
```

Open these authenticated admin URLs in the browser session already logged in as admin:

- `/admin/content/`
- `/admin/media/`
- `/admin/jobs/`
- `/admin/settings/`
- `/admin/tags/`

Expected:

- All routes render inside the same admin shell navigation.
- Clicking shell nav links changes the URL with History API and does not leave `/admin/**`.
- Content editor state is only initialized on editor routes.
- Media upload state is local to media route.
- Operations routes render their own active state and do not remount the Plate editor.

Stop the background server when finished:

```bash
npm run astro -- dev stop
```

- [ ] **Step 4: Re-index codebase knowledge graph**

Run:

```bash
index_repository
```

Expected: codebase-memory index refresh succeeds so future sessions see the new shell structure.

- [ ] **Step 5: Commit verification note if docs changed during smoke**

If no files changed during verification, do not create an empty commit. If smoke testing reveals a doc-only correction, commit it:

```bash
git add docs/implementation-status.md
git commit -m "docs: clarify admin shell verification"
```

---

## Self-Review

**Spec coverage:** The plan maps `docs/design.md` 11.4 to concrete work: one `src/pages/admin/[...slug].astro`, one React `AdminAppShell`, internal `/admin/**` route model, feature-domain payload separation, private admin auth/cache boundary, and route-level/component-level lazy loading. The plan covers editor, media, jobs, audit, settings, tags, revisions, shares, and knowledge entry routes.

**Known intentional limits:** This plan aligns the shell architecture. It does not add multi-user permissions, a full knowledge tree editor, a full settings persistence UI, or a new query library, because those are outside the stated gap and would violate YAGNI.

**Risk controls:** Task 5 adds a file-system regression test that fails if route-specific admin `.astro` files return. Task 2 loader tests ensure each route loads only its own domain data, preserving the design requirement that media refreshes, task polling, and audit updates do not force editor state through a shared global store.

**Execution order:** Do not delete old Astro pages before Task 4 passes. Until the catch-all and shell API exist, those files are still the only direct admin route handlers.
