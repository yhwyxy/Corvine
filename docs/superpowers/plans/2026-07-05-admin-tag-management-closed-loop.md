# Admin Tag Management Closed Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将后台“标签管理”从入口卡片和数量展示升级为完整的 public/internal 标签创建、搜索过滤、编辑、删除影响预览和删除确认闭环。

**Architecture:** 复用现有单 React SPA shell：Astro catch-all 继续负责 admin session 与 `private, no-store`，`/admin/tags/` 改为独立 `tags` shell payload，而不是 `operations` 卡片。服务层补齐稳定重命名、按 slug 预览删除和确认删除；API 层提供 authenticated JSON endpoints；React 面板只管理标签域局部状态，不进入全局 store。

**Tech Stack:** Astro 7, React 19, TypeScript 6, Node `>=22.12.0`, existing `node:test`, Drizzle ORM, existing admin auth/request guards, no new dependency.

## Global Constraints

- 设计来源：`docs/design.md` 8.1 要求标签支持公开归档、后台整理、搜索过滤；8.2 要求 `public`/`internal` 语义、标签可作用于博客/知识库/动态、重命名不影响内容关系、删除前必须展示影响内容数量。
- 当前项目已经有 `src/pages/admin/[...slug].astro` 和 `AdminAppShell`；本计划直接把标签管理挂入现有 React SPA shell。
- 不实现完整 taxonomy 系统、不做标签层级、不做批量重写内容、不引入 React Query/Zustand/Redux。
- 所有标签管理 API 必须要求 admin session，并返回 `Cache-Control: private, no-store`。
- 所有标签写 API 必须使用 `requireSameOriginRequest(request)`。
- 删除标签必须先通过 API 展示影响内容数量；实际 DELETE 必须携带 `expectedContentCount`，防止用户基于过期预览误删。
- `internal` 标签只能出现在后台；本计划不改变 public tag index 的发布快照策略。
- UI 状态限定在 `AdminTagsPanel` 内部，不能触发 Plate 编辑器、媒体库或任务轮询重渲染。

---

## File Structure

- Modify `src/lib/content/tag-service.ts`
  - 扩展 `listTags({ visibility, query })`。
  - 新增稳定重命名 `updateTag(currentSlug, input)`，保持已有 `tags.id` 不变。
  - 将删除预览改为按 slug 调用：`previewDeleteTag(slug)`。
  - 新增 `deleteTag(slug, { expectedContentCount })`。
- Modify `src/lib/content/tag-service.test.ts`
  - 覆盖搜索过滤、稳定重命名保留 content relation、删除预览和确认删除。
- Create `src/pages/api/admin/tags/index.ts`
  - `GET /api/admin/tags?visibility=public|internal|all&q=...`
  - `POST /api/admin/tags`
- Create `src/pages/api/admin/tags/[slug].ts`
  - `PATCH /api/admin/tags/:slug`
  - `DELETE /api/admin/tags/:slug`
- Create `src/pages/api/admin/tags/[slug]/delete-preview.ts`
  - `GET /api/admin/tags/:slug/delete-preview`
- Create `src/lib/content/admin-tags-api.test.ts`
  - API auth、same-origin、CRUD、过滤和删除确认测试。
- Create `src/lib/content/admin-tags.ts`
  - 纯 view model：summary、filters、endpoint hrefs、初始 props。
- Create `src/lib/content/admin-tags.test.ts`
  - 不依赖 React 的 view model 测试。
- Create `src/components/admin/AdminTagsPanel.tsx`
  - SPA 内标签管理界面。
- Modify `src/lib/admin/admin-shell.ts`
  - 给 `AdminShellDataKind` 增加 `tags`，让 `/admin/tags/` 不再返回 `operations`。
- Modify `src/lib/admin/admin-shell.test.ts`
  - 更新 `/admin/tags/` route 断言。
- Modify `src/lib/admin/admin-shell-loader.ts`
  - `AdminShellPayload` 增加 `{ kind: 'tags'; props: AdminTagsPanelProps }`。
  - dependencies 从 `getTagCounts()` 改为 `listTags()`.
- Modify `src/lib/admin/admin-shell-loader.test.ts`
  - `/admin/tags/` 应返回 tags payload，且只加载 tags 数据。
- Modify `src/components/admin/AdminAppShell.tsx`
  - lazy import and render `AdminTagsPanel`.
- Modify `src/styles/admin.css`
  - 增加 `.admin-tags` 相关样式。
- Modify `docs/implementation-status.md`
  - 将 durable tag model 状态更新为后台 UI/API 闭环。
- Modify `src/lib/operations/implementation-status.test.ts`
  - 增加状态文档断言。

---

### Task 1: Tag Service Supports Search, Stable Rename, Delete Preview, Delete

**Files:**
- Modify: `src/lib/content/tag-service.ts`
- Modify: `src/lib/content/tag-service.test.ts`

**Interfaces:**
- Produces:
  - `export interface ListTagsInput { visibility?: TagVisibility | 'all'; query?: string }`
  - `export interface DeleteTagPreview { name: string; slug: string; visibility: TagVisibility; contentCount: number; requiresConfirmation: boolean }`
  - `export class TagNotFoundError extends Error`
  - `export class TagDeleteConflictError extends Error`
  - `createTagService(database).listTags(input?: ListTagsInput): Promise<ListedTag[]>`
  - `createTagService(database).updateTag(currentSlug: string, input: TagInput): Promise<ListedTag>`
  - `createTagService(database).previewDeleteTag(slug: string): Promise<DeleteTagPreview>`
  - `createTagService(database).deleteTag(slug: string, input: { expectedContentCount: number }): Promise<DeleteTagPreview>`
- Consumes:
  - Existing `tags` / `content_tags` schema.

- [ ] **Step 1: Write failing service tests**

Append to `src/lib/content/tag-service.test.ts`:

```ts
test('tag service filters tags by visibility and search query', async () => {
  const database = await createMigratedTestDatabase();
  const tags = createTagService(database);

  await tags.upsertTag({ name: 'Architecture', visibility: 'public' });
  await tags.upsertTag({ name: 'Draft Workflow', visibility: 'internal' });
  await tags.upsertTag({ name: 'Daily Notes', visibility: 'public' });

  assert.deepEqual(await tags.listTags({ visibility: 'all', query: 'draft' }), [
    {
      name: 'Draft Workflow',
      slug: 'draft-workflow',
      visibility: 'internal',
      contentCount: 0,
    },
  ]);
  assert.deepEqual(await tags.listTags({ visibility: 'public', query: 'notes' }), [
    {
      name: 'Daily Notes',
      slug: 'daily-notes',
      visibility: 'public',
      contentCount: 0,
    },
  ]);
});

test('tag service renames tags without breaking content assignments', async () => {
  const database = await createMigratedTestDatabase();
  const tags = createTagService(database);
  const contentService = createContentService(database, {
    now: () => new Date('2026-07-05T09:00:00.000Z'),
    createId: (prefix) => `${prefix}-tag-rename`,
  });
  const draft = await contentService.createDraft({
    type: 'post',
    slug: 'tagged-draft',
    title: 'Tagged Draft',
    excerpt: 'Tag relation should survive rename.',
    readingMinutes: 2,
    tags: ['Architecture'],
    body: [{ type: 'paragraph', text: 'Body.' }],
  });
  await tags.assignContentTags(draft.id, ['Architecture']);

  const renamed = await tags.updateTag('architecture', {
    name: 'System Architecture',
    visibility: 'internal',
  });

  assert.deepEqual(renamed, {
    name: 'System Architecture',
    slug: 'system-architecture',
    visibility: 'internal',
    contentCount: 1,
  });
  assert.deepEqual(await tags.listTags({ visibility: 'all' }), [
    {
      name: 'System Architecture',
      slug: 'system-architecture',
      visibility: 'internal',
      contentCount: 1,
    },
  ]);
});

test('tag service previews and deletes tags with content count confirmation', async () => {
  const database = await createMigratedTestDatabase();
  const tags = createTagService(database);
  const contentService = createContentService(database, {
    now: () => new Date('2026-07-05T09:30:00.000Z'),
    createId: (prefix) => `${prefix}-tag-delete`,
  });
  const draft = await contentService.createDraft({
    type: 'dynamic',
    slug: 'tagged-dynamic',
    title: 'Tagged Dynamic',
    excerpt: 'Delete preview counts assigned content.',
    readingMinutes: 1,
    tags: ['Cleanup'],
    body: [{ type: 'paragraph', text: 'Body.' }],
  });
  await tags.assignContentTags(draft.id, ['Cleanup']);

  assert.deepEqual(await tags.previewDeleteTag('cleanup'), {
    name: 'Cleanup',
    slug: 'cleanup',
    visibility: 'public',
    contentCount: 1,
    requiresConfirmation: true,
  });
  await assert.rejects(
    () => tags.deleteTag('cleanup', { expectedContentCount: 0 }),
    /Tag delete count changed/,
  );

  const deleted = await tags.deleteTag('cleanup', { expectedContentCount: 1 });

  assert.deepEqual(deleted, {
    name: 'Cleanup',
    slug: 'cleanup',
    visibility: 'public',
    contentCount: 1,
    requiresConfirmation: true,
  });
  assert.deepEqual(await tags.listTags({ visibility: 'all' }), []);
});
```

Also add this import at the top of `src/lib/content/tag-service.test.ts`:

```ts
import { createContentService } from './content-service.ts';
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```bash
npm test -- src/lib/content/tag-service.test.ts
```

Expected: FAIL because `listTags` does not accept `query`, and `updateTag` / slug-based `previewDeleteTag` / `deleteTag` do not exist.

- [ ] **Step 3: Implement service changes**

In `src/lib/content/tag-service.ts`, replace the current type section with:

```ts
export type TagVisibility = 'public' | 'internal';

export interface TagInput {
  name: string;
  visibility: TagVisibility;
}

export interface ListTagsInput {
  visibility?: TagVisibility | 'all';
  query?: string;
}

export interface ListedTag {
  name: string;
  slug: string;
  visibility: TagVisibility;
  contentCount: number;
}

export interface DeleteTagPreview extends ListedTag {
  requiresConfirmation: boolean;
}

export class TagNotFoundError extends Error {
  constructor(slug: string) {
    super(`Tag not found: ${slug}`);
    this.name = 'TagNotFoundError';
  }
}

export class TagDeleteConflictError extends Error {
  constructor(readonly preview: DeleteTagPreview) {
    super('Tag delete count changed');
    this.name = 'TagDeleteConflictError';
  }
}
```

Update `listTags`, add `updateTag`, replace `previewDeleteTag`, and add `deleteTag` inside the returned service object:

Update the Drizzle import first:

```ts
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
```

```ts
async listTags(input: ListTagsInput = {}): Promise<ListedTag[]> {
  const query = input.query?.trim().toLowerCase() ?? '';
  const clauses: SQL[] = [];

  if (input.visibility && input.visibility !== 'all') {
    clauses.push(eq(schema.tags.visibility, input.visibility));
  }

  if (query) {
    const pattern = `%${query.replaceAll('%', '\\%').replaceAll('_', '\\_')}%`;
    clauses.push(sql`(lower(${schema.tags.name}) like ${pattern} escape '\\' or lower(${schema.tags.slug}) like ${pattern} escape '\\')`);
  }

  const rows = await database.db
    .select({
      id: schema.tags.id,
      name: schema.tags.name,
      slug: schema.tags.slug,
      visibility: schema.tags.visibility,
      contentCount: sql<number>`count(${schema.contentTags.contentId})`,
    })
    .from(schema.tags)
    .leftJoin(schema.contentTags, eq(schema.contentTags.tagId, schema.tags.id))
    .where(clauses.length > 0 ? and(...clauses) : undefined)
    .groupBy(schema.tags.id, schema.tags.name, schema.tags.slug, schema.tags.visibility)
    .orderBy(asc(schema.tags.slug));

  return rows.map(listedTagFromRow);
},

async updateTag(currentSlug: string, input: TagInput): Promise<ListedTag> {
  const existing = await findTagRowBySlug(database, currentSlug);

  if (!existing) {
    throw new TagNotFoundError(currentSlug);
  }

  const tag = normalizeTagInput(input);
  const conflicting = await findTagRowBySlug(database, tag.slug);

  if (conflicting && conflicting.id !== existing.id) {
    throw new Error(`Tag slug already exists: ${tag.slug}`);
  }

  await database.db
    .update(schema.tags)
    .set({
      name: tag.name,
      slug: tag.slug,
      visibility: tag.visibility,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(schema.tags.id, existing.id));

  return {
    ...tag,
    contentCount: await countContentForTagId(database, existing.id),
  };
},

async previewDeleteTag(slug: string): Promise<DeleteTagPreview> {
  const existing = await findTagRowBySlug(database, slug);

  if (!existing) {
    throw new TagNotFoundError(slug);
  }

  const contentCount = await countContentForTagId(database, existing.id);

  return {
    name: existing.name,
    slug: existing.slug,
    visibility: existing.visibility as TagVisibility,
    contentCount,
    requiresConfirmation: contentCount > 0,
  };
},

async deleteTag(slug: string, input: { expectedContentCount: number }): Promise<DeleteTagPreview> {
  const preview = await this.previewDeleteTag(slug);

  if (preview.contentCount !== input.expectedContentCount) {
    throw new TagDeleteConflictError(preview);
  }

  const existing = await findTagRowBySlug(database, slug);

  if (!existing) {
    throw new TagNotFoundError(slug);
  }

  await database.db.delete(schema.contentTags).where(eq(schema.contentTags.tagId, existing.id));
  await database.db.delete(schema.tags).where(eq(schema.tags.id, existing.id));

  return preview;
},
```

Add helpers below `normalizeTagInput`:

```ts
function listedTagFromRow(row: {
  name: string;
  slug: string;
  visibility: string;
  contentCount: number;
}): ListedTag {
  return {
    name: row.name,
    slug: row.slug,
    visibility: row.visibility as TagVisibility,
    contentCount: Number(row.contentCount),
  };
}

async function findTagRowBySlug(database: ContentDatabase, slug: string) {
  return database.db.query.tags.findFirst({
    where: eq(schema.tags.slug, slug),
  });
}

async function countContentForTagId(database: ContentDatabase, tagId: string): Promise<number> {
  const [row] = await database.db
    .select({
      contentCount: sql<number>`count(${schema.contentTags.contentId})`,
    })
    .from(schema.contentTags)
    .where(eq(schema.contentTags.tagId, tagId));

  return Number(row?.contentCount ?? 0);
}
```

Update the existing `findTagBySlug` helper to call `findTagRowBySlug` and `countContentForTagId`:

```ts
async function findTagBySlug(
  database: ContentDatabase,
  slug: string,
): Promise<ListedTag | undefined> {
  const row = await findTagRowBySlug(database, slug);

  return row
    ? {
        name: row.name,
        slug: row.slug,
        visibility: row.visibility as TagVisibility,
        contentCount: await countContentForTagId(database, row.id),
      }
    : undefined;
}
```

Keep `tagIdFromSlug(slug)` for new tags; stable rename is achieved by `updateTag()` keeping the old row id.

- [ ] **Step 4: Run tests to verify they pass**

Run:

```bash
npm test -- src/lib/content/tag-service.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/content/tag-service.ts src/lib/content/tag-service.test.ts
git commit -m "feat: complete tag service mutations"
```

---

### Task 2: Admin Tags JSON API

**Files:**
- Create: `src/pages/api/admin/tags/index.ts`
- Create: `src/pages/api/admin/tags/[slug].ts`
- Create: `src/pages/api/admin/tags/[slug]/delete-preview.ts`
- Create: `src/lib/content/admin-tags-api.test.ts`

**Interfaces:**
- Consumes:
  - `createTagService(database)` from Task 1
  - `requireAdminSession`
  - `requireSameOriginRequest`
  - `privateCacheHeaders`
- Produces:
  - `GET /api/admin/tags`
  - `POST /api/admin/tags`
  - `PATCH /api/admin/tags/:slug`
  - `GET /api/admin/tags/:slug/delete-preview`
  - `DELETE /api/admin/tags/:slug`

- [ ] **Step 1: Write failing API tests**

Create `src/lib/content/admin-tags-api.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdminAuth } from '../auth/admin-auth.ts';
import { adminSessionCookieName } from '../auth/cookies.ts';
import {
  createContentDatabase,
  migrateContentDatabase,
  type ContentDatabase,
} from '../db/client.ts';
import { createContentService } from './content-service.ts';
import { createTagService } from './tag-service.ts';

interface TagsApiFixture {
  database: ContentDatabase;
  token: string;
  contentId: string;
}

function cookiesWithSession(token?: string) {
  return {
    get(name: string) {
      return token && name === adminSessionCookieName ? { value: token } : undefined;
    },
  };
}

async function createTagsApiFixture(): Promise<TagsApiFixture> {
  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-admin-tags-api-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);

  const contentService = createContentService(database, {
    now: () => new Date('2026-07-05T10:00:00.000Z'),
    createId: (prefix) => `${prefix}-tag-api`,
  });
  const content = await contentService.createDraft({
    type: 'post',
    slug: 'tag-api-content',
    title: 'Tag API Content',
    excerpt: 'Used by tag API tests.',
    readingMinutes: 2,
    tags: ['Architecture'],
    body: [{ type: 'paragraph', text: 'Body.' }],
  });
  const tags = createTagService(database);
  await tags.assignContentTags(content.id, ['Architecture']);
  await tags.upsertTag({ name: 'Draft Workflow', visibility: 'internal' });

  const auth = createAdminAuth(database, {
    now: () => new Date('2026-07-05T10:30:00.000Z'),
  });
  await auth.bootstrapAdmin({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  const login = await auth.login({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  assert.ok(login);

  return {
    database,
    token: login.token,
    contentId: content.id,
  };
}

test('admin tags API requires admin session and private cache headers', async () => {
  const route = await import('../../pages/api/admin/tags/index.ts');

  const response = await route.GET({
    cookies: cookiesWithSession(),
    request: new Request('http://localhost/api/admin/tags'),
  } as never);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await response.json(), { error: 'Not authenticated' });
});

test('admin tags API lists and filters tags', async () => {
  const fixture = await createTagsApiFixture();
  const route = await import('../../pages/api/admin/tags/index.ts');

  const response = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/tags?visibility=all&q=arch'),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(body.tags, [
    {
      name: 'Architecture',
      slug: 'architecture',
      visibility: 'public',
      contentCount: 1,
    },
  ]);
  assert.deepEqual(body.filters, { visibility: 'all', query: 'arch' });
});

test('admin tags API creates and updates tags with same-origin guard', async () => {
  const fixture = await createTagsApiFixture();
  const route = await import('../../pages/api/admin/tags/index.ts');
  const tagRoute = await import('../../pages/api/admin/tags/[slug].ts');

  const crossOrigin = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/tags', {
      method: 'POST',
      headers: { Origin: 'http://evil.test' },
      body: JSON.stringify({ name: 'Blocked', visibility: 'public' }),
    }),
  } as never);
  assert.equal(crossOrigin.status, 403);

  const createResponse = await route.POST({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/tags', {
      method: 'POST',
      body: JSON.stringify({ name: 'Review Queue', visibility: 'internal' }),
    }),
  } as never);
  const updateResponse = await tagRoute.PATCH({
    cookies: cookiesWithSession(fixture.token),
    params: { slug: 'review-queue' },
    request: new Request('http://localhost/api/admin/tags/review-queue', {
      method: 'PATCH',
      body: JSON.stringify({ name: 'Editorial Review', visibility: 'internal' }),
    }),
  } as never);

  assert.equal(createResponse.status, 201);
  assert.deepEqual((await createResponse.json()).tag, {
    name: 'Review Queue',
    slug: 'review-queue',
    visibility: 'internal',
    contentCount: 0,
  });
  assert.equal(updateResponse.status, 200);
  assert.deepEqual((await updateResponse.json()).tag, {
    name: 'Editorial Review',
    slug: 'editorial-review',
    visibility: 'internal',
    contentCount: 0,
  });
});

test('admin tags API previews delete impact and requires matching confirmation count', async () => {
  const fixture = await createTagsApiFixture();
  const previewRoute = await import('../../pages/api/admin/tags/[slug]/delete-preview.ts');
  const tagRoute = await import('../../pages/api/admin/tags/[slug].ts');

  const previewResponse = await previewRoute.GET({
    cookies: cookiesWithSession(fixture.token),
    params: { slug: 'architecture' },
  } as never);
  const conflictResponse = await tagRoute.DELETE({
    cookies: cookiesWithSession(fixture.token),
    params: { slug: 'architecture' },
    request: new Request('http://localhost/api/admin/tags/architecture', {
      method: 'DELETE',
      body: JSON.stringify({ expectedContentCount: 0 }),
    }),
  } as never);
  const deleteResponse = await tagRoute.DELETE({
    cookies: cookiesWithSession(fixture.token),
    params: { slug: 'architecture' },
    request: new Request('http://localhost/api/admin/tags/architecture', {
      method: 'DELETE',
      body: JSON.stringify({ expectedContentCount: 1 }),
    }),
  } as never);

  assert.equal(previewResponse.status, 200);
  assert.deepEqual((await previewResponse.json()).preview, {
    name: 'Architecture',
    slug: 'architecture',
    visibility: 'public',
    contentCount: 1,
    requiresConfirmation: true,
  });
  assert.equal(conflictResponse.status, 409);
  assert.deepEqual((await conflictResponse.json()).preview.contentCount, 1);
  assert.equal(deleteResponse.status, 200);
  assert.deepEqual((await deleteResponse.json()).deleted.contentCount, 1);

  const tags = createTagService(fixture.database);
  assert.deepEqual(await tags.listTags({ visibility: 'all' }), [
    {
      name: 'Draft Workflow',
      slug: 'draft-workflow',
      visibility: 'internal',
      contentCount: 0,
    },
  ]);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```bash
npm test -- src/lib/content/admin-tags-api.test.ts
```

Expected: FAIL because the admin tags API route files do not exist.

- [ ] **Step 3: Implement `GET` and `POST /api/admin/tags`**

Create `src/pages/api/admin/tags/index.ts`:

```ts
import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../lib/auth/request-guard.ts';
import { createTagService, type TagVisibility } from '../../../../lib/content/tag-service.ts';
import { getContentDatabase } from '../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ cookies, request }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const url = new URL(request.url);
  const visibility = readVisibility(url.searchParams.get('visibility'));
  const query = url.searchParams.get('q')?.trim() ?? '';
  const tags = createTagService(await getContentDatabase());

  return Response.json({
    tags: await tags.listTags({ visibility, query }),
    filters: { visibility, query },
  }, {
    headers: privateCacheHeaders(),
  });
};

export const POST: APIRoute = async ({ cookies, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const input = await request.json().catch(() => ({}));
  const visibility = readRequiredVisibility(input.visibility);

  if (!visibility || typeof input.name !== 'string') {
    return Response.json({ error: 'Tag name and visibility are required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  try {
    const tag = await createTagService(await getContentDatabase()).upsertTag({
      name: input.name,
      visibility,
    });

    return Response.json({ tag }, {
      status: 201,
      headers: privateCacheHeaders(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Tag could not be created';
    return Response.json({ error: message }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }
};

function readVisibility(value: string | null): TagVisibility | 'all' {
  return value === 'public' || value === 'internal' ? value : 'all';
}

function readRequiredVisibility(value: unknown): TagVisibility | undefined {
  return value === 'public' || value === 'internal' ? value : undefined;
}
```

- [ ] **Step 4: Implement preview, update and delete routes**

Create `src/pages/api/admin/tags/[slug]/delete-preview.ts`:

```ts
import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../../lib/auth/require-admin.ts';
import { createTagService, TagNotFoundError } from '../../../../../lib/content/tag-service.ts';
import { getContentDatabase } from '../../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ cookies, params }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  if (!params.slug) {
    return Response.json({ error: 'Tag slug is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  try {
    const preview = await createTagService(await getContentDatabase()).previewDeleteTag(params.slug);
    return Response.json({ preview }, { headers: privateCacheHeaders() });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Tag delete preview failed';
    return Response.json({ error: message }, {
      status: error instanceof TagNotFoundError ? 404 : 400,
      headers: privateCacheHeaders(),
    });
  }
};
```

Create `src/pages/api/admin/tags/[slug].ts`:

```ts
import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../lib/auth/request-guard.ts';
import {
  createTagService,
  TagDeleteConflictError,
  TagNotFoundError,
  type TagVisibility,
} from '../../../../lib/content/tag-service.ts';
import { getContentDatabase } from '../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../lib/http/cache.ts';

export const PATCH: APIRoute = async ({ cookies, params, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  if (!params.slug) {
    return Response.json({ error: 'Tag slug is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const input = await request.json().catch(() => ({}));
  const visibility = readRequiredVisibility(input.visibility);

  if (!visibility || typeof input.name !== 'string') {
    return Response.json({ error: 'Tag name and visibility are required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  try {
    const tag = await createTagService(await getContentDatabase()).updateTag(params.slug, {
      name: input.name,
      visibility,
    });

    return Response.json({ tag }, { headers: privateCacheHeaders() });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Tag could not be updated';
    return Response.json({ error: message }, {
      status: error instanceof TagNotFoundError ? 404 : 400,
      headers: privateCacheHeaders(),
    });
  }
};

export const DELETE: APIRoute = async ({ cookies, params, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  if (!params.slug) {
    return Response.json({ error: 'Tag slug is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const input = await request.json().catch(() => ({}));

  if (typeof input.expectedContentCount !== 'number') {
    return Response.json({ error: 'Expected content count is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  try {
    const deleted = await createTagService(await getContentDatabase()).deleteTag(params.slug, {
      expectedContentCount: input.expectedContentCount,
    });

    return Response.json({ deleted }, { headers: privateCacheHeaders() });
  } catch (error) {
    if (error instanceof TagDeleteConflictError) {
      return Response.json({
        error: error.message,
        preview: error.preview,
      }, {
        status: 409,
        headers: privateCacheHeaders(),
      });
    }

    const message = error instanceof Error ? error.message : 'Tag could not be deleted';
    return Response.json({ error: message }, {
      status: error instanceof TagNotFoundError ? 404 : 400,
      headers: privateCacheHeaders(),
    });
  }
};

function readRequiredVisibility(value: unknown): TagVisibility | undefined {
  return value === 'public' || value === 'internal' ? value : undefined;
}
```

- [ ] **Step 5: Run API tests**

Run:

```bash
npm test -- src/lib/content/admin-tags-api.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/pages/api/admin/tags src/lib/content/admin-tags-api.test.ts
git commit -m "feat: add admin tag management api"
```

---

### Task 3: Admin Tags Shell Payload

**Files:**
- Create: `src/lib/content/admin-tags.ts`
- Create: `src/lib/content/admin-tags.test.ts`
- Modify: `src/lib/admin/admin-shell.ts`
- Modify: `src/lib/admin/admin-shell.test.ts`
- Modify: `src/lib/admin/admin-shell-loader.ts`
- Modify: `src/lib/admin/admin-shell-loader.test.ts`

**Interfaces:**
- Produces:
  - `interface AdminTagsPanelProps`
  - `function createAdminTagsPanelProps(input): AdminTagsPanelProps`
  - `AdminShellPayload` variant `{ kind: 'tags'; props: AdminTagsPanelProps }`

- [ ] **Step 1: Write failing admin tags model test**

Create `src/lib/content/admin-tags.test.ts`:

```ts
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
```

- [ ] **Step 2: Create admin tags model**

Create `src/lib/content/admin-tags.ts`:

```ts
import type { ListedTag, TagVisibility } from './tag-service.ts';

export interface AdminTagsFilters {
  visibility: TagVisibility | 'all';
  query: string;
}

export interface AdminTagsSummary {
  total: number;
  public: number;
  internal: number;
  assignedContent: number;
}

export interface AdminTagsPanelProps {
  initialTags: ListedTag[];
  filters: AdminTagsFilters;
  summary: AdminTagsSummary;
  endpoints: {
    list: string;
    create: string;
  };
}

export function createAdminTagsPanelProps(input: {
  tags: ListedTag[];
  filters: AdminTagsFilters;
}): AdminTagsPanelProps {
  return {
    initialTags: input.tags,
    filters: input.filters,
    summary: {
      total: input.tags.length,
      public: input.tags.filter((tag) => tag.visibility === 'public').length,
      internal: input.tags.filter((tag) => tag.visibility === 'internal').length,
      assignedContent: input.tags.reduce((total, tag) => total + tag.contentCount, 0),
    },
    endpoints: {
      list: '/api/admin/tags',
      create: '/api/admin/tags',
    },
  };
}
```

- [ ] **Step 3: Update shell route tests**

In `src/lib/admin/admin-shell.test.ts`, update the `/admin/tags/` expected route so `dataKind` is `'tags'` and `operationKey` is `undefined`:

```ts
{
  path: '/admin/tags/',
  key: 'tags',
  dataKind: 'tags',
  canonicalPath: '/admin/tags/',
  contentId: undefined,
  operationKey: undefined,
  status: 200,
},
```

In the nav test, keep the tags nav item but update its `dataKind`:

```ts
{ key: 'tags', href: '/admin/tags/', group: 'operations', dataKind: 'tags' },
```

- [ ] **Step 4: Update shell route model**

In `src/lib/admin/admin-shell.ts`, add `'tags'` to `AdminShellDataKind` and change only the `/admin/tags/` match:

```ts
if (section === 'tags' && segments.length === 2) {
  return createMatch({
    key: 'tags',
    dataKind: 'tags',
    pathname: normalized,
    canonicalPath: '/admin/tags/',
    title: '标签管理',
  });
}
```

Remove `tags` from the `operationRoutes` map, but keep the `adminShellNavItems` entry:

```ts
{ key: 'tags', label: '标签', href: '/admin/tags/', group: 'operations', dataKind: 'tags' },
```

- [ ] **Step 5: Update shell loader tests**

In `src/lib/admin/admin-shell-loader.test.ts`, replace `getTagCounts` in the dependency factory with:

```ts
listTags: async () => {
  calls.push('tags:list');
  return [
    { name: 'Architecture', slug: 'architecture', visibility: 'public', contentCount: 2 },
    { name: 'Draft Workflow', slug: 'draft-workflow', visibility: 'internal', contentCount: 1 },
  ];
},
```

Replace the tags route test with:

```ts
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
```

- [ ] **Step 6: Update shell loader**

In `src/lib/admin/admin-shell-loader.ts`:

1. Import the props creator:

```ts
import { createAdminTagsPanelProps, type AdminTagsPanelProps } from '../content/admin-tags.ts';
import type { ListedTag } from '../content/tag-service.ts';
```

2. Replace the payload variant:

```ts
| { kind: 'tags'; props: AdminTagsPanelProps }
```

3. Replace dependency method:

```ts
listTags(): Promise<ListedTag[]>;
```

4. Add the route branch before `operations`:

```ts
if (route.dataKind === 'tags') {
  const tags = await dependencies.listTags();

  return {
    model,
    payload: {
      kind: 'tags',
      props: createAdminTagsPanelProps({
        tags,
        filters: { visibility: 'all', query: '' },
      }),
    },
  };
}
```

5. Replace runtime dependency `getTagCounts()` with:

```ts
async listTags() {
  const tags = createTagService(await getContentDatabase());
  return tags.listTags({ visibility: 'all' });
},
```

6. Remove tag-count special handling from the operations branch:

```ts
if (route.dataKind === 'operations' && route.operationKey) {
  return {
    model,
    payload: {
      kind: 'operations',
      activeKey: route.operationKey,
      props: {
        model: createAdminOperationsModel({ activeKey: route.operationKey }),
        activeKey: route.operationKey,
      },
    },
  };
}
```

- [ ] **Step 7: Run shell and model tests**

Run:

```bash
npm test -- src/lib/content/admin-tags.test.ts src/lib/admin/admin-shell.test.ts src/lib/admin/admin-shell-loader.test.ts
```

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/lib/content/admin-tags.ts src/lib/content/admin-tags.test.ts src/lib/admin/admin-shell.ts src/lib/admin/admin-shell.test.ts src/lib/admin/admin-shell-loader.ts src/lib/admin/admin-shell-loader.test.ts
git commit -m "feat: route admin tags through shell payload"
```

---

### Task 4: React AdminTagsPanel

**Files:**
- Create: `src/components/admin/AdminTagsPanel.tsx`
- Modify: `src/components/admin/AdminAppShell.tsx`
- Modify: `src/styles/admin.css`

**Interfaces:**
- Consumes:
  - `AdminTagsPanelProps` from Task 3
  - API endpoints from Task 2
- Produces:
  - UI for list/search/filter/create/edit/delete-preview/delete-confirm.

- [ ] **Step 1: Create the tags panel component**

Create `src/components/admin/AdminTagsPanel.tsx`:

```tsx
import * as React from 'react';
import type { AdminTagsPanelProps, AdminTagsFilters } from '../../lib/content/admin-tags.ts';
import type { DeleteTagPreview, ListedTag, TagVisibility } from '../../lib/content/tag-service.ts';

type MutationStatus = 'idle' | 'loading' | 'error';

export default function AdminTagsPanel(props: AdminTagsPanelProps) {
  const { initialTags, filters, endpoints } = props;
  const [tags, setTags] = React.useState(initialTags);
  const [visibility, setVisibility] = React.useState<AdminTagsFilters['visibility']>(filters.visibility);
  const [query, setQuery] = React.useState(filters.query);
  const [draft, setDraft] = React.useState({ name: '', visibility: 'public' as TagVisibility });
  const [editingSlug, setEditingSlug] = React.useState('');
  const [status, setStatus] = React.useState<MutationStatus>('idle');
  const [error, setError] = React.useState('');
  const [deletePreview, setDeletePreview] = React.useState<DeleteTagPreview | undefined>();

  const currentSummary = React.useMemo(() => summarizeTags(tags), [tags]);
  const editingTag = tags.find((tag) => tag.slug === editingSlug);

  React.useEffect(() => {
    const controller = new AbortController();

    async function loadTags() {
      const url = new URL(endpoints.list, window.location.origin);
      url.searchParams.set('visibility', visibility);
      if (query.trim()) {
        url.searchParams.set('q', query.trim());
      }

      const response = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      if (!response.ok) {
        setStatus('error');
        setError(`标签列表加载失败：${response.status}`);
        return;
      }

      const body = (await response.json()) as { tags: ListedTag[] };
      setTags(body.tags);
    }

    const timer = window.setTimeout(() => {
      void loadTags();
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [endpoints.list, query, visibility]);

  async function submitTag(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus('loading');
    setError('');

    const method = editingSlug ? 'PATCH' : 'POST';
    const endpoint = editingSlug ? `${endpoints.list}/${encodeURIComponent(editingSlug)}` : endpoints.create;
    const response = await fetch(endpoint, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(draft),
    });
    const body = (await response.json().catch(() => ({}))) as { tag?: ListedTag; error?: string };

    if (!response.ok || !body.tag) {
      setStatus('error');
      setError(body.error ?? '标签保存失败');
      return;
    }

    setTags((current) => upsertTagRow(current, body.tag, editingSlug));
    setDraft({ name: '', visibility: 'public' });
    setEditingSlug('');
    setStatus('idle');
  }

  async function previewDelete(slug: string) {
    setStatus('loading');
    setError('');

    const response = await fetch(`${endpoints.list}/${encodeURIComponent(slug)}/delete-preview`, {
      headers: { Accept: 'application/json' },
    });
    const body = (await response.json().catch(() => ({}))) as {
      preview?: DeleteTagPreview;
      error?: string;
    };

    if (!response.ok || !body.preview) {
      setStatus('error');
      setError(body.error ?? '删除影响预览失败');
      return;
    }

    setDeletePreview(body.preview);
    setStatus('idle');
  }

  async function confirmDelete() {
    if (!deletePreview) {
      return;
    }

    setStatus('loading');
    setError('');

    const response = await fetch(`${endpoints.list}/${encodeURIComponent(deletePreview.slug)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ expectedContentCount: deletePreview.contentCount }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      deleted?: DeleteTagPreview;
      preview?: DeleteTagPreview;
      error?: string;
    };

    if (!response.ok || !body.deleted) {
      setStatus('error');
      setError(body.error ?? '标签删除失败');
      if (body.preview) {
        setDeletePreview(body.preview);
      }
      return;
    }

    setTags((current) => current.filter((tag) => tag.slug !== body.deleted?.slug));
    setDeletePreview(undefined);
    setStatus('idle');
  }

  function startEdit(tag: ListedTag) {
    setEditingSlug(tag.slug);
    setDraft({ name: tag.name, visibility: tag.visibility });
    setDeletePreview(undefined);
  }

  return (
    <section className="admin-tags">
      <header className="admin-tags__header">
        <div>
          <p className="admin-tags__eyebrow">Admin</p>
          <h1 className="admin-tags__title">标签管理</h1>
        </div>
      </header>

      <div className="admin-tags__summary" aria-label="标签统计">
        <span>{currentSummary.total} 个标签</span>
        <span>{currentSummary.public} public</span>
        <span>{currentSummary.internal} internal</span>
        <span>{currentSummary.assignedContent} 个内容关联</span>
      </div>

      <div className="admin-tags__filters" aria-label="标签筛选">
        <label className="admin-tags__field">
          <span>搜索</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="名称或 slug"
          />
        </label>
        <label className="admin-tags__field">
          <span>可见性</span>
          <select
            value={visibility}
            onChange={(event) => setVisibility(event.currentTarget.value as AdminTagsFilters['visibility'])}
          >
            <option value="all">全部</option>
            <option value="public">public</option>
            <option value="internal">internal</option>
          </select>
        </label>
      </div>

      <form className="admin-tags__form" onSubmit={submitTag}>
        <label className="admin-tags__field">
          <span>{editingTag ? '编辑标签' : '新建标签'}</span>
          <input
            value={draft.name}
            onChange={(event) => setDraft((current) => ({ ...current, name: event.currentTarget.value }))}
            required
          />
        </label>
        <label className="admin-tags__field">
          <span>类型</span>
          <select
            value={draft.visibility}
            onChange={(event) => setDraft((current) => ({ ...current, visibility: event.currentTarget.value as TagVisibility }))}
          >
            <option value="public">public</option>
            <option value="internal">internal</option>
          </select>
        </label>
        <div className="admin-tags__actions">
          <button className="admin-tags__button" type="submit" disabled={status === 'loading'}>
            {editingTag ? '保存标签' : '创建标签'}
          </button>
          {editingTag && (
            <button
              className="admin-tags__button admin-tags__button--ghost"
              type="button"
              onClick={() => {
                setEditingSlug('');
                setDraft({ name: '', visibility: 'public' });
              }}
            >
              取消
            </button>
          )}
        </div>
      </form>

      {error && <p className="admin-tags__error">{error}</p>}

      <ol className="admin-tags__list">
        {tags.map((tag) => (
          <li className="admin-tags__item" key={tag.slug}>
            <div>
              <p className="admin-tags__meta">
                <span>{tag.visibility}</span>
                <span>{tag.slug}</span>
                <span>{tag.contentCount} 个内容</span>
              </p>
              <h2 className="admin-tags__item-title">{tag.name}</h2>
            </div>
            <div className="admin-tags__row-actions">
              <button className="admin-tags__button admin-tags__button--ghost" type="button" onClick={() => startEdit(tag)}>
                编辑
              </button>
              <button className="admin-tags__button admin-tags__button--danger" type="button" onClick={() => void previewDelete(tag.slug)}>
                删除
              </button>
            </div>
          </li>
        ))}
      </ol>

      {deletePreview && (
        <section className="admin-tags__delete-preview" aria-label="删除影响预览">
          <h2>删除 {deletePreview.name}</h2>
          <p>{deletePreview.contentCount} 个内容将失去这个标签关联。</p>
          <div className="admin-tags__actions">
            <button className="admin-tags__button admin-tags__button--danger" type="button" onClick={() => void confirmDelete()}>
              确认删除
            </button>
            <button className="admin-tags__button admin-tags__button--ghost" type="button" onClick={() => setDeletePreview(undefined)}>
              取消
            </button>
          </div>
        </section>
      )}
    </section>
  );
}

function upsertTagRow(rows: ListedTag[], tag: ListedTag, previousSlug: string): ListedTag[] {
  const withoutOld = rows.filter((row) => row.slug !== tag.slug && row.slug !== previousSlug);
  return [...withoutOld, tag].sort((left, right) => left.slug.localeCompare(right.slug));
}

function summarizeTags(tags: ListedTag[]) {
  return {
    total: tags.length,
    public: tags.filter((tag) => tag.visibility === 'public').length,
    internal: tags.filter((tag) => tag.visibility === 'internal').length,
    assignedContent: tags.reduce((total, tag) => total + tag.contentCount, 0),
  };
}
```

- [ ] **Step 2: Wire the shell renderer**

In `src/components/admin/AdminAppShell.tsx`, add:

```ts
const AdminTagsPanel = React.lazy(() => import('./AdminTagsPanel.tsx'));
```

In `AdminShellRouteView`, add before `operations`:

```tsx
if (payload.kind === 'tags') {
  return <AdminTagsPanel {...payload.props} />;
}
```

- [ ] **Step 3: Add admin tag styles**

Append to `src/styles/admin.css`:

```css
.admin-tags {
  display: grid;
  gap: 1rem;
  max-width: 58rem;
}

.admin-tags__header,
.admin-tags__filters,
.admin-tags__form,
.admin-tags__item,
.admin-tags__delete-preview {
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  background: var(--color-surface);
}

.admin-tags__header,
.admin-tags__filters,
.admin-tags__form,
.admin-tags__item,
.admin-tags__delete-preview {
  padding: 1rem;
}

.admin-tags__eyebrow,
.admin-tags__meta,
.admin-tags__error {
  color: var(--color-text-muted);
  font-size: 0.75rem;
}

.admin-tags__title,
.admin-tags__item-title {
  margin: 0;
  color: var(--color-text);
  line-height: 1.3;
}

.admin-tags__title {
  font-size: 1.5rem;
}

.admin-tags__item-title {
  font-size: 1rem;
}

.admin-tags__summary,
.admin-tags__filters,
.admin-tags__form,
.admin-tags__actions,
.admin-tags__row-actions,
.admin-tags__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.6rem;
}

.admin-tags__summary span {
  border: 1px solid var(--color-border-subtle);
  border-radius: 999px;
  padding: 0.25rem 0.55rem;
  color: var(--color-text-secondary);
  font-size: 0.75rem;
}

.admin-tags__field {
  display: grid;
  gap: 0.3rem;
  min-width: min(16rem, 100%);
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.admin-tags__field input,
.admin-tags__field select {
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-surface-raised);
  padding: 0.45rem 0.55rem;
  color: var(--color-text);
  font: inherit;
}

.admin-tags__list {
  display: grid;
  gap: 0.65rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.admin-tags__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.admin-tags__button {
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-primary);
  padding: 0.45rem 0.7rem;
  color: var(--color-on-primary);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}

.admin-tags__button--ghost {
  background: var(--color-surface-raised);
  color: var(--color-text-secondary);
}

.admin-tags__button--danger {
  border-color: color-mix(in oklab, #c43b3b 70%, var(--color-border));
  background: #c43b3b;
  color: white;
}

.admin-tags__error {
  margin: 0;
  color: #c43b3b;
}

@media (max-width: 720px) {
  .admin-tags__item {
    align-items: flex-start;
    flex-direction: column;
  }
}
```

- [ ] **Step 4: Run type check and build**

Run:

```bash
npm run check
npm run build
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/admin/AdminTagsPanel.tsx src/components/admin/AdminAppShell.tsx src/styles/admin.css
git commit -m "feat: add admin tag management panel"
```

---

### Task 5: Documentation and Status Reconciliation

**Files:**
- Modify: `docs/implementation-status.md`
- Modify: `src/lib/operations/implementation-status.test.ts`

**Interfaces:**
- Consumes complete tag UI/API implementation.
- Produces project status that reflects the closed loop.

- [ ] **Step 1: Write failing status test**

Add to `src/lib/operations/implementation-status.test.ts`:

```ts
test('implementation status records admin tag management closed loop', () => {
  const status = readFileSync('docs/implementation-status.md', 'utf8');

  assert.match(status, /Admin tag management closed loop/i);
  assert.match(status, /public\/internal 标签创建、搜索、编辑、删除影响预览和确认删除/);
  assert.doesNotMatch(status, /标签.*只有.*数量/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```bash
npm test -- src/lib/operations/implementation-status.test.ts
```

Expected: FAIL until docs are updated.

- [ ] **Step 3: Update implementation status**

In `docs/implementation-status.md`, replace the existing durable tag model bullet under `Current Status` with:

```md
- Admin tag management closed loop：`tags` / `content_tags` 支持 public/internal 标签管理；后台 `/admin/tags/` 已接入 React SPA shell，可创建、搜索、过滤、编辑、删除前预览影响内容数量，并通过 `/api/admin/tags` 写入闭环保持 private admin cache。
```

In `Phase 8 Progress`, update the tag bullet to mention:

```md
- Durable tag model and admin management：新增 `tags` 与 `content_tags`，支持 public/internal tag 管理、内容分配、删除影响预览和后台可操作 UI/API；发布快照、public tag index 与公共内容读取会优先使用 durable public tag，未迁移内容继续兼容 `tagsJson`。
```

- [ ] **Step 4: Run status test**

Run:

```bash
npm test -- src/lib/operations/implementation-status.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add docs/implementation-status.md src/lib/operations/implementation-status.test.ts
git commit -m "docs: record admin tag management closed loop"
```

---

### Task 6: Final Verification

**Files:**
- No planned file changes.

**Interfaces:**
- Consumes all prior tasks.
- Produces verification evidence for handoff.

- [ ] **Step 1: Run focused tests**

Run:

```bash
npm test -- src/lib/content/tag-service.test.ts src/lib/content/admin-tags-api.test.ts src/lib/content/admin-tags.test.ts src/lib/admin/admin-shell.test.ts src/lib/admin/admin-shell-loader.test.ts
```

Expected: PASS.

- [ ] **Step 2: Run full checks**

Run:

```bash
npm test
npm run check
npm run build
npm run performance:budget
```

Expected: all commands exit `0`.

- [ ] **Step 3: Local SPA smoke test**

Start dev server in the project-required background mode:

```bash
npm run astro -- dev --background
```

Open `/admin/tags/` in an authenticated admin browser session. Verify:

- The page renders inside the existing admin shell navigation.
- Search filters tags by name and slug.
- Visibility filter switches between all/public/internal.
- Creating a public tag appears in the list.
- Editing a tag changes name/visibility and keeps content count.
- Delete opens an impact preview with content count before deleting.
- Confirm delete removes the tag after matching `expectedContentCount`.

Stop the dev server:

```bash
npm run astro -- dev stop
```

- [ ] **Step 4: Refresh codebase memory**

Run the MCP index tool for this repository:

```text
index_repository
```

Expected: index refresh succeeds, so future sessions see the new tag API and shell payload.

---

## Self-Review

**Spec coverage:** This plan maps `docs/design.md` 8.1 and 8.2 to concrete service, API, shell and UI work: public/internal tags, backend organization, search filtering, stable rename without breaking `content_tags`, and delete impact preview before destructive action.

**Scope control:** The plan does not add taxonomy hierarchy, RBAC, bulk content relabeling, public tag page redesign or new state libraries. Those are outside the stated gap.

**Risk controls:** Service tests protect stable tag ids across rename. API tests protect auth, private cache, same-origin writes and stale delete-preview conflicts. Shell loader tests ensure `/admin/tags/` has its own payload and does not remain an operations card.
