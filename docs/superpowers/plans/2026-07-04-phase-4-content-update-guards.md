# Phase 4 Content Update Guards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add short-lived content update guards and cache version markers for public content/share cache responses.

**Architecture:** Add `content_update_guards` to the existing libSQL/Drizzle database and expose it through `src/lib/cache/content-update-guards.ts`. Content/share services synchronously record guards next to existing cache invalidation events; cache header helpers accept optional guard/version inputs and switch guarded responses to `private, no-store`.

**Tech Stack:** Astro 7, TypeScript, Node test runner, `@libsql/client`, Drizzle ORM, SQLite/libSQL.

## Global Constraints

- Work on the existing `phase4-content-update-guards` git branch; do not create a worktree.
- Do not add Redis/KV/LRU fast guard index.
- Do not add CDN provider integration or a worker daemon.
- Do not add full route-by-route SQL guard lookup for every public list/feed route.
- Do not generate content hashes; version headers use existing stable facts.
- Use strict TDD: write failing tests, verify RED, implement minimal code, verify GREEN.
- Rebuild codebase-memory index after implementation.

---

## File Structure

- Create `src/lib/cache/content-update-guards.ts`: guard types, service factory, row mapping, record/find/list methods.
- Create `src/lib/cache/content-update-guards.test.ts`: focused guard service tests.
- Modify `src/lib/db/schema.ts`: add `contentUpdateGuards` table.
- Modify `src/lib/db/client.ts`: add migration SQL and indexes.
- Modify `src/lib/content/content-service.ts`: inject/create guard service and record publish/archive guards.
- Modify `src/lib/content/content-service.test.ts`: assert publish/archive guards.
- Modify `src/lib/content/share-service.ts`: inject/create guard service and record share create/revoke guards.
- Modify `src/lib/content/share-service.test.ts`: assert share guards.
- Modify `src/lib/http/cache.ts`: add guard-aware no-store and version marker headers.
- Modify `src/lib/http/cache.test.ts`: assert version/guard header behavior.

## Task 1: Guard Schema And Service

**Files:**
- Create: `src/lib/cache/content-update-guards.test.ts`
- Create: `src/lib/cache/content-update-guards.ts`
- Modify: `src/lib/db/schema.ts`
- Modify: `src/lib/db/client.ts`

**Interfaces:**
- Consumes: `ContentDatabase` and Drizzle schema.
- Produces: `createContentUpdateGuardService(database, options)`.

- [ ] **Step 1: Write failing guard service tests**

Create `src/lib/cache/content-update-guards.test.ts` with tests for:

```ts
test('content update guard service records guards with a default expiry', async () => {
  const { service } = await createGuardFixture();

  const guard = await service.recordGuard({
    reason: 'publish',
    contentId: 'content-1',
    path: '/blog/guarded/',
    cacheTags: ['content:content-1'],
    version: 'revision-1',
  });

  assert.deepEqual(guard, {
    id: 'guard-1',
    reason: 'publish',
    contentId: 'content-1',
    shareCode: undefined,
    path: '/blog/guarded/',
    cacheTags: ['content:content-1'],
    version: 'revision-1',
    createdAt: '2026-07-04T12:00:00.000Z',
    expiresAt: '2026-07-04T12:00:30.000Z',
  });
});

test('content update guard service finds active guards by content share or path', async () => {
  const { service } = await createGuardFixture();

  const guard = await service.recordGuard({
    reason: 'share_create',
    contentId: 'content-1',
    shareCode: 'share-code-1',
    path: '/p/share-code-1/',
    cacheTags: ['share:share-code-1', 'content:content-1'],
    version: 'share:share-code-1:create:2026-07-04T12:00:00.000Z',
  });

  assert.deepEqual(await service.findActiveGuard({ contentId: 'content-1' }), guard);
  assert.deepEqual(await service.findActiveGuard({ shareCode: 'share-code-1' }), guard);
  assert.deepEqual(await service.findActiveGuard({ path: '/p/share-code-1/' }), guard);
});

test('content update guard service ignores expired guards and returns newest active match', async () => {
  const { service, setNow } = await createGuardFixture();

  await service.recordGuard({
    reason: 'publish',
    contentId: 'content-1',
    path: '/blog/guarded/',
    cacheTags: ['content:content-1'],
    version: 'revision-old',
    ttlSeconds: 10,
  });
  setNow('2026-07-04T12:00:11.000Z');
  assert.equal(await service.findActiveGuard({ contentId: 'content-1' }), undefined);

  const first = await service.recordGuard({
    reason: 'publish',
    contentId: 'content-1',
    path: '/blog/guarded/',
    cacheTags: ['content:content-1'],
    version: 'revision-1',
  });
  setNow('2026-07-04T12:00:12.000Z');
  const second = await service.recordGuard({
    reason: 'archive',
    contentId: 'content-1',
    path: '/blog/guarded/',
    cacheTags: ['content:content-1'],
    version: 'archive:2026-07-04T12:00:12.000Z',
  });

  assert.notEqual(first.id, second.id);
  assert.deepEqual(await service.findActiveGuard({ contentId: 'content-1' }), second);
  assert.deepEqual(await service.listActiveGuards(), [second, first]);
});
```

Use this fixture:

```ts
async function createGuardFixture(initialNow = '2026-07-04T12:00:00.000Z') {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let id = 0;
  let currentNow = initialNow;
  const service = createContentUpdateGuardService(database, {
    now: () => new Date(currentNow),
    createId: () => {
      id += 1;
      return `guard-${id}`;
    },
  });

  return {
    service,
    setNow(value: string) {
      currentNow = value;
    },
  };
}
```

- [ ] **Step 2: Run guard service tests to verify RED**

Run:

```bash
node --test src/lib/cache/content-update-guards.test.ts
```

Expected: FAIL because `src/lib/cache/content-update-guards.ts` does not exist.

- [ ] **Step 3: Implement schema, migration, and service**

Add `contentUpdateGuards` to `src/lib/db/schema.ts` with columns from the spec. Add matching `CREATE TABLE` and indexes to `migrateContentDatabase()`.

Implement `src/lib/cache/content-update-guards.ts` with:

```ts
export type ContentUpdateGuardReason =
  | 'publish'
  | 'archive'
  | 'share_create'
  | 'share_revoke';

export function createContentUpdateGuardService(
  database: ContentDatabase,
  options: ContentUpdateGuardServiceOptions = {},
): ContentUpdateGuardService
```

`recordGuard()` inserts a row, defaulting `ttlSeconds` to `defaultTtlSeconds ?? 30`.

`findActiveGuard()` selects rows where `expiresAt > now` and any provided `contentId`, `shareCode`, or `path` matches, ordered by `createdAt DESC, id DESC`, returning the first row.

`listActiveGuards()` selects all unexpired rows ordered by `createdAt DESC, id DESC`.

- [ ] **Step 4: Run guard service tests to verify GREEN**

Run:

```bash
node --test src/lib/cache/content-update-guards.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit Task 1**

Run:

```bash
git add src/lib/cache/content-update-guards.test.ts src/lib/cache/content-update-guards.ts src/lib/db/schema.ts src/lib/db/client.ts
git commit -m "feat: add content update guard service"
```

## Task 2: Record Guards From Content And Share Mutations

**Files:**
- Modify: `src/lib/content/content-service.test.ts`
- Modify: `src/lib/content/content-service.ts`
- Modify: `src/lib/content/share-service.test.ts`
- Modify: `src/lib/content/share-service.ts`

**Interfaces:**
- Consumes: `ContentUpdateGuardService.recordGuard()`.
- Produces: content/share mutations synchronously create guards.

- [ ] **Step 1: Write failing content service guard assertions**

In `src/lib/content/content-service.test.ts`, import `createContentUpdateGuardService`.

Add assertions to the existing publish cache event test:

```ts
const guards = await createContentUpdateGuardService(database).listActiveGuards();
const publishGuard = guards.find((guard) => guard.reason === 'publish');

assert.deepEqual(
  publishGuard && {
    reason: publishGuard.reason,
    contentId: publishGuard.contentId,
    path: publishGuard.path,
    cacheTags: publishGuard.cacheTags,
    version: publishGuard.version,
  },
  {
    reason: 'publish',
    contentId: draft.id,
    path: '/blog/publish-cache-event/',
    cacheTags: [
      `content:${draft.id}`,
      'content-type:post',
      'slug:post:publish-cache-event',
      'search',
      'rss',
      'sitemap',
    ],
    version: 'revision-content-fixed-1-fixed',
  },
);
```

Add assertions to the archive cache event test:

```ts
const guards = await createContentUpdateGuardService(database).listActiveGuards();
const archiveGuard = guards.find((guard) => guard.reason === 'archive');

assert.deepEqual(
  archiveGuard && {
    reason: archiveGuard.reason,
    contentId: archiveGuard.contentId,
    path: archiveGuard.path,
    version: archiveGuard.version,
  },
  {
    reason: 'archive',
    contentId: draft.id,
    path: '/dynamics/archive-cache-event/',
    version: 'archive:2026-07-03T12:00:00.000Z',
  },
);
```

- [ ] **Step 2: Write failing share service guard assertions**

In `src/lib/content/share-service.test.ts`, import `createContentUpdateGuardService`.

Add to the share cache event test:

```ts
const guards = await createContentUpdateGuardService(fixture.database).listActiveGuards();
const shareGuards = guards.filter((guard) => guard.shareCode === share.shareCode);

assert.deepEqual(
  shareGuards.map(({ reason, contentId, shareCode, path, cacheTags, version }) => ({
    reason,
    contentId,
    shareCode,
    path,
    cacheTags,
    version,
  })),
  [
    {
      reason: 'share_revoke',
      contentId,
      shareCode: share.shareCode,
      path: `/p/${share.shareCode}/`,
      cacheTags: [`share:${share.shareCode}`, `content:${contentId}`],
      version: `share:${share.shareCode}:revoke:2026-07-03T12:00:00.000Z`,
    },
    {
      reason: 'share_create',
      contentId,
      shareCode: share.shareCode,
      path: `/p/${share.shareCode}/`,
      cacheTags: [`share:${share.shareCode}`, `content:${contentId}`],
      version: `share:${share.shareCode}:create:2026-07-03T12:00:00.000Z`,
    },
  ],
);
```

- [ ] **Step 3: Run content/share tests to verify RED**

Run:

```bash
node --test src/lib/content/content-service.test.ts src/lib/content/share-service.test.ts
```

Expected: FAIL because content/share services do not record guards.

- [ ] **Step 4: Implement guard writes in content/share services**

Modify `ContentServiceOptions` and `ShareServiceOptions` to accept `contentUpdateGuards?: ContentUpdateGuardService`.

Default to `createContentUpdateGuardService(database, { now })`.

For publish/archive/share create/share revoke, compute the same cache tags already passed to `cacheInvalidationEvents.recordEvent()` and call `contentUpdateGuards.recordGuard()` with the reason/version rules from the spec.

- [ ] **Step 5: Run content/share tests to verify GREEN**

Run:

```bash
node --test src/lib/content/content-service.test.ts src/lib/content/share-service.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit Task 2**

Run:

```bash
git add src/lib/content/content-service.test.ts src/lib/content/content-service.ts src/lib/content/share-service.test.ts src/lib/content/share-service.ts
git commit -m "feat: record content update guards"
```

## Task 3: Cache Version And Guarded Header Helpers

**Files:**
- Modify: `src/lib/http/cache.test.ts`
- Modify: `src/lib/http/cache.ts`

**Interfaces:**
- Consumes: optional `version` and guard-like `{ reason, version }`.
- Produces: `X-Corvine-Cache-Version`, `X-Corvine-Cache-Guard`, and guarded `private, no-store`.

- [ ] **Step 1: Write failing cache header tests**

In `src/lib/http/cache.test.ts`, extend existing tests:

```ts
assert.equal(headers['X-Corvine-Cache-Version'], 'revision-edge-cache');
```

for `contentDetailCacheHeaders({ ..., version: 'revision-edge-cache' })`.

Add:

```ts
test('guarded content detail cache headers prevent shared cache writes', () => {
  const headers = contentDetailCacheHeaders({
    contentId: 'post-edge-cache',
    type: 'post',
    slug: 'edge-cache-journal',
    version: 'revision-edge-cache',
    guard: {
      reason: 'publish',
      version: 'revision-edge-cache',
    },
  });

  assert.equal(headers['Cache-Control'], 'private, no-store');
  assert.equal(
    headers['Cache-Tag'],
    'content:post-edge-cache,content-type:post,slug:post:edge-cache-journal',
  );
  assert.equal(headers['X-Corvine-Cache-Guard'], 'publish');
  assert.equal(headers['X-Corvine-Cache-Version'], 'revision-edge-cache');
});
```

Extend share headers test with `version`, and add guarded share equivalent.

- [ ] **Step 2: Run cache tests to verify RED**

Run:

```bash
node --test src/lib/http/cache.test.ts
```

Expected: FAIL because helper signatures and headers do not support versions/guards.

- [ ] **Step 3: Implement cache helper support**

In `src/lib/http/cache.ts`, add:

```ts
interface CacheGuardHeaderInput {
  reason: string;
  version: string;
}
```

Extend content/share helper inputs with `version?: string` and `guard?: CacheGuardHeaderInput`.

Return `Cache-Control: 'private, no-store'` when guard exists, preserve existing `Cache-Tag`, set `X-Corvine-Cache-Guard`, and set `X-Corvine-Cache-Version` to `guard.version ?? version`.

- [ ] **Step 4: Run cache tests to verify GREEN**

Run:

```bash
node --test src/lib/http/cache.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit Task 3**

Run:

```bash
git add src/lib/http/cache.test.ts src/lib/http/cache.ts
git commit -m "feat: add cache guard headers"
```

## Task 4: Full Verification And Integration

- [ ] **Step 1: Run full tests**

Run:

```bash
npm test
```

Expected: all tests pass.

- [ ] **Step 2: Run Astro check**

Run:

```bash
npm run check
```

Expected: 0 errors, 0 warnings, 0 hints.

- [ ] **Step 3: Run production build**

Run:

```bash
npm run build
```

Expected: build completes successfully.

- [ ] **Step 4: Rebuild codebase-memory index**

Run:

```text
index_repository(repo_path="/Users/yhw/Code/Github/Corvine", mode="moderate")
```

Expected: index status returns `ready`.

- [ ] **Step 5: Merge back to main with no-ff**

Run:

```bash
git switch main
git merge --no-ff phase4-content-update-guards -m "merge: phase4 content update guards"
```

Expected: merge commit is created.

- [ ] **Step 6: Verify main after merge**

Run:

```bash
npm test
npm run check
npm run build
```

Expected: all pass on `main`.

- [ ] **Step 7: Rebuild codebase-memory index on main**

Run:

```text
index_repository(repo_path="/Users/yhw/Code/Github/Corvine", mode="moderate")
```

Expected: index status returns `ready`.

## Self-Review

- Spec coverage: table/service, guard lookup, content/share write integration, cache headers, verification, and index rebuild are covered.
- Placeholder scan: no unresolved placeholder text is intended.
- Type consistency: `createContentUpdateGuardService`, `ContentUpdateGuardService`, `recordGuard`, `findActiveGuard`, and `listActiveGuards` names are consistent.
