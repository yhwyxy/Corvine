# Phase 8 Design Alignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the remaining practical gaps between the current Corvine implementation and `docs/design.md` without expanding into explicitly excluded product scope.

**Architecture:** Keep the current Astro + React island + libSQL/Turso architecture, but tighten the contracts that diverge from the design: media publication, tag entities, admin operational surfaces, AI streaming, portable Markdown blocks, runtime compatibility checks, and performance observability. Each task ships a focused behavior slice with tests first, then implementation, then docs/status updates.

**Tech Stack:** Astro 7, React 19, TypeScript 6, Drizzle/libSQL, Node test runner, Sharp, codebase-memory-mcp.

## Global Constraints

- Use `codebase-memory-mcp` for code discovery first; only use `rg`/file reads for docs, config, or when graph results are insufficient.
- Follow TDD for every behavior change: write failing tests, run and confirm failure, implement, run and confirm pass.
- Do not create a worktree; create or switch to branch `phase8-design-alignment`.
- Each task must be one independent commit using the exact commit message listed in that task.
- After a task is committed, automatically start the next task. Do not ask whether to continue.
- Run the listed task verification before each commit.
- Final task must run `npm test`, `npm run check`, `npm run build`, `npm run performance:budget`, and `index_repository`.
- Do not add multi-user/team permissions, comments, complex RBAC, arbitrary online MDX component editing, full Cloudflare Workers migration, or complete authenticated media proxy.

---

## File Structure

- `src/lib/media/*`: publish-gated media variant lifecycle, source preview behavior, tests.
- `src/lib/content/tags*`: durable tag entities, public/internal visibility, tag assignment helpers.
- `src/pages/api/admin/tags*.ts`: admin tag management API.
- `src/components/admin/*`: admin tag/settings/observability UI models and React components.
- `src/pages/admin/*`: admin operational pages or shell entry points.
- `src/lib/ai/*` and `src/pages/api/admin/ai/write.ts`: streaming contract and expanded writing actions.
- `src/lib/content/types.ts`, `markdown-serializer.ts`, `plate-editor-state.ts`: portable block model for table, Mermaid, math, internal link, and custom block export.
- `scripts/*cloudflare*`, `scripts/*lighthouse*`, `scripts/check-performance-budget.mjs`: deployment/runtime smoke checks.
- `src/lib/performance/*`, `src/pages/api/rum.ts`: RUM storage and aggregation.
- `docs/design.md`, `docs/implementation-status.md`, `docs/deployment.md`, `docs/operations.md`: documentation reconciliation.

---

### Task 1: Publish-Gated Media Variants

**Commit:** `fix: gate media variants behind publish state`

**Files:**
- Modify: `src/lib/media/media-service.ts`
- Modify: `src/lib/media/media-service.test.ts`
- Modify: `src/lib/content/content-service.ts`
- Modify: `src/lib/content/content-service.test.ts`
- Modify: `src/pages/media/[assetId]/[variantKey].ts`
- Modify: `docs/implementation-status.md`

**Interfaces:**
- Produces: `markMediaVariantRefsPublic(blocks: ContentBlock[]): Promise<MediaVariant[]>`
- Produces: `createStoredVariant(..., isPublic?: boolean)` internal helper defaults to `false`
- Consumes: existing `extractMediaVariantRefsFromContentBlocks(blocks)`

- [ ] **Step 1: Write failing media service test**

Add a test in `src/lib/media/media-service.test.ts`:

```ts
test('media service keeps generated image variants private until publish', async () => {
  const { service } = await createMediaFixture();

  const asset = await service.createSourceAsset({
    filename: 'draft.jpg',
    contentType: 'image/jpeg',
    body: createTinyJpegFixture(),
  });
  const publicVariants = await service.listPublicVariants(asset.id);

  assert.deepEqual(publicVariants, []);
});
```

Expected failure before implementation: public variants are returned immediately after upload.

- [ ] **Step 2: Write failing publish test**

Add a test in `src/lib/content/content-service.test.ts`:

```ts
test('publishing content makes referenced media variants publicly readable', async () => {
  const fixture = await createContentServiceFixture();
  const media = await createMediaService(fixture.database, {
    storage: fixture.mediaStorage,
    imageVariantProcessor: fixture.imageVariantProcessor,
  }).createSourceAsset({
    filename: 'cover.jpg',
    contentType: 'image/jpeg',
    body: createTinyJpegFixture(),
  });

  const draft = await fixture.service.createDraft({
    type: 'post',
    title: 'Media gate',
    body: [{ type: 'image', url: `/media/${media.id}/article`, alt: 'Cover' }],
  });
  await fixture.service.publishContent(draft.id);

  const publicVariants = await createMediaService(fixture.database, {
    storage: fixture.mediaStorage,
  }).listPublicVariants(media.id);
  assert.equal(publicVariants.some((variant) => variant.variantKey === 'article'), true);
});
```

Expected failure before implementation: referenced variant remains private or the helper does not exist.

- [ ] **Step 3: Implement minimal media lifecycle**

In `media-service.ts`:
- Add `markMediaVariantRefsPublic(blocks)`.
- Make upload-generated variants private by default.
- Preserve `markPublicVariantPrivate` behavior for archive.
- Public route remains unchanged because it already checks `getPublicVariant()`.

- [ ] **Step 4: Wire publishContent**

In `content-service.ts`, after successful publish snapshot creation and before cache invalidation, call the media helper for published content blocks. Keep failures explicit; do not silently ignore storage/database errors.

- [ ] **Step 5: Run verification**

Run:

```bash
npm test src/lib/media/media-service.test.ts src/lib/content/content-service.test.ts
npm run check
```

Expected: all tests pass, Astro check reports 0 errors.

- [ ] **Step 6: Commit**

```bash
git add src/lib/media src/lib/content docs/implementation-status.md
git commit -m "fix: gate media variants behind publish state"
```

---

### Task 2: Durable Public/Internal Tag Model

**Commit:** `feat: add durable tag management model`

**Files:**
- Modify: `src/lib/db/client.ts`
- Modify: `src/lib/db/schema.ts`
- Create: `src/lib/content/tag-service.ts`
- Create: `src/lib/content/tag-service.test.ts`
- Modify: `src/lib/content/content-service.ts`
- Modify: `src/lib/content/content-service.test.ts`
- Modify: `docs/implementation-status.md`

**Interfaces:**
- Produces: `createTagService(database).upsertTag(input)`
- Produces: `assignContentTags(contentId, tags, options)`
- Produces: `listTags({ visibility?: 'public' | 'internal' })`
- Produces: `previewDeleteTag(tagId): { contentCount: number }`

- [ ] **Step 1: Write failing schema/service tests**

Create `src/lib/content/tag-service.test.ts`:

```ts
test('tag service stores durable public and internal tags', async () => {
  const database = await createMigratedTestDatabase();
  const tags = createTagService(database);

  await tags.upsertTag({ name: 'Architecture', visibility: 'public' });
  await tags.upsertTag({ name: 'Draft Workflow', visibility: 'internal' });

  assert.deepEqual(await tags.listTags({ visibility: 'public' }), [
    { name: 'Architecture', slug: 'architecture', visibility: 'public', contentCount: 0 },
  ]);
  assert.deepEqual(await tags.listTags({ visibility: 'internal' }), [
    { name: 'Draft Workflow', slug: 'draft-workflow', visibility: 'internal', contentCount: 0 },
  ]);
});
```

Expected failure: service/schema missing.

- [ ] **Step 2: Write failing publish snapshot test**

Add to `content-service.test.ts`:

```ts
test('publishing only exposes public tags from durable tag assignments', async () => {
  const fixture = await createContentServiceFixture();
  const tags = createTagService(fixture.database);
  const draft = await fixture.service.createDraft({
    type: 'post',
    title: 'Tagged post',
    tags: ['Public One', 'Internal One'],
  });
  await tags.upsertTag({ name: 'Public One', visibility: 'public' });
  await tags.upsertTag({ name: 'Internal One', visibility: 'internal' });
  await tags.assignContentTags(draft.id, ['Public One', 'Internal One']);

  await fixture.service.publishContent(draft.id);
  const publicTags = await fixture.repository.listPublicTags();

  assert.deepEqual(publicTags.map((tag) => tag.slug), ['public-one']);
});
```

Expected failure: current implementation treats string tags as all public.

- [ ] **Step 3: Implement tables and service**

Add tables:

```sql
tags(id, name, slug, visibility, created_at, updated_at)
content_tags(content_id, tag_id, sort_order)
```

Keep `public_tag_index` as materialized public snapshot. Do not remove existing `tagsJson` yet; use it as compatibility input until admin UI fully migrates.

- [ ] **Step 4: Update publish public tag index**

During publish, resolve assigned durable tags and include only `visibility='public'` in `public_tag_index`, RSS, sitemap/search snapshots.

- [ ] **Step 5: Run verification**

```bash
npm test src/lib/content/tag-service.test.ts src/lib/content/content-service.test.ts src/lib/content/public-content.test.ts src/lib/content/search-api.test.ts
npm run check
```

- [ ] **Step 6: Commit**

```bash
git add src/lib/db src/lib/content docs/implementation-status.md
git commit -m "feat: add durable tag management model"
```

---

### Task 3: Admin Tag, Audit, Jobs, And Settings Surfaces

**Commit:** `feat: add admin operations surfaces`

**Files:**
- Create: `src/components/admin/AdminOperationsPanel.tsx`
- Create: `src/lib/content/admin-operations.ts`
- Create: `src/lib/content/admin-operations.test.ts`
- Create: `src/pages/admin/jobs.astro`
- Create: `src/pages/admin/audit.astro`
- Create: `src/pages/admin/settings.astro`
- Create: `src/pages/admin/tags.astro`
- Modify: `docs/implementation-status.md`

**Interfaces:**
- Produces: `createAdminOperationsModel(input)` returning cards/links/status summaries.
- Consumes: existing `/api/admin/jobs`, `/api/admin/audit`, `/api/admin/diagnostics`, `/api/admin/ai/status`, tag service.

- [ ] **Step 1: Write failing UI model test**

Create `src/lib/content/admin-operations.test.ts`:

```ts
test('admin operations model exposes design routes for jobs audit settings and tags', () => {
  const model = createAdminOperationsModel();

  assert.deepEqual(model.routes.map((route) => route.href), [
    '/admin/jobs/',
    '/admin/audit/',
    '/admin/settings/',
    '/admin/tags/',
  ]);
});
```

- [ ] **Step 2: Write failing page smoke tests**

Add tests that import the Astro page modules or model helpers used by each page. If Astro page import is awkward, test the model used by pages and add page files with the model.

- [ ] **Step 3: Implement model and pages**

Pages should:
- Require admin session.
- Set private/no-store.
- Use existing APIs/services.
- Avoid building a large SPA rewrite in this task.

- [ ] **Step 4: Run verification**

```bash
npm test src/lib/content/admin-operations.test.ts src/lib/ai/ai-observability-api.test.ts src/lib/audit/audit-log.test.ts
npm run check
```

- [ ] **Step 5: Commit**

```bash
git add src/components/admin src/lib/content src/pages/admin docs/implementation-status.md
git commit -m "feat: add admin operations surfaces"
```

---

### Task 4: AI Streaming Contract And Missing Writing Actions

**Commit:** `feat: add streaming ai writing support`

**Files:**
- Modify: `src/lib/ai/ai-provider.ts`
- Modify: `src/lib/ai/ai-provider.test.ts`
- Modify: `src/lib/ai/admin-ai-panel.ts`
- Modify: `src/lib/ai/admin-ai-panel.test.ts`
- Modify: `src/pages/api/admin/ai/write.ts`
- Modify: `src/lib/ai/ai-writing-api.test.ts`
- Modify: `src/components/admin/ContentAiPanel.tsx`
- Modify: `docs/implementation-status.md`

**Interfaces:**
- Produces: `AiProvider.streamText(input): AsyncIterable<GenerateTextChunk>`
- Produces: `GenerateTextChunk = { textDelta: string; done?: boolean; usage?: AiTokenUsage; model?: string }`
- Expands actions to include `continue` and `translate`.

- [ ] **Step 1: Write failing provider streaming tests**

In `ai-provider.test.ts`:

```ts
test('FakeAiProvider streams queued text responses as deltas', async () => {
  const provider = new FakeAiProvider({ textResponses: ['hello world'] });
  const chunks = [];
  for await (const chunk of provider.streamText({ prompt: 'say hi' })) {
    chunks.push(chunk);
  }

  assert.deepEqual(chunks.map((chunk) => chunk.textDelta).join(''), 'hello world');
  assert.equal(chunks.at(-1)?.done, true);
});
```

- [ ] **Step 2: Write failing API action tests**

In `ai-writing-api.test.ts`, verify `continue` and `translate` are accepted and usage is still recorded.

- [ ] **Step 3: Implement provider interface**

Add default stream support for providers. For OpenAI-compatible provider, support `stream: true` when requested by the API route. If streaming parser is too broad, keep first implementation SSE-line parser for OpenAI-compatible `chat.completions` chunks.

- [ ] **Step 4: Implement API streaming response**

Use `Accept: text/event-stream` or `?stream=1` to opt in. Non-streaming behavior must remain unchanged. Record usage after final chunk when usage is available; otherwise record zero usage with metadata `{ streamed: true }`.

- [ ] **Step 5: Update UI model/actions**

Add `continue` and `translate` to admin action whitelist and UI affordances. Keep existing non-stream UI path functional; stream UI can progressively append suggestion text.

- [ ] **Step 6: Run verification**

```bash
npm test src/lib/ai/ai-provider.test.ts src/lib/ai/admin-ai-panel.test.ts src/lib/ai/ai-writing-api.test.ts
npm run check
```

- [ ] **Step 7: Commit**

```bash
git add src/lib/ai src/pages/api/admin/ai/write.ts src/components/admin docs/implementation-status.md
git commit -m "feat: add streaming ai writing support"
```

---

### Task 5: Portable Markdown Rich Blocks

**Commit:** `feat: add portable markdown block coverage`

**Files:**
- Modify: `src/lib/content/types.ts`
- Modify: `src/lib/content/markdown-serializer.ts`
- Modify: `src/lib/content/markdown-serializer.test.ts`
- Modify: `src/lib/content/plate-editor-state.ts`
- Modify: `src/lib/content/plate-editor-state.test.ts`
- Modify: `src/lib/content/format.ts`
- Modify: `src/lib/content/public-content.test.ts`
- Modify: `docs/implementation-status.md`

**Interfaces:**
- Adds `ContentBlock` variants: `table`, `mermaid`, `math`, `internalLink`, `custom`.
- Serializer must produce stable Markdown for all new block types.
- Renderer must omit unsafe custom payloads on public pages.

- [ ] **Step 1: Write failing golden serializer test**

Extend `markdown-serializer.test.ts`:

```ts
test('markdown serializer covers portable rich blocks required by the design', () => {
  const blocks: ContentBlock[] = [
    { type: 'table', headers: ['Name', 'Value'], rows: [['Cache', 'Warm']] },
    { type: 'mermaid', text: 'graph TD; A-->B;' },
    { type: 'math', text: 'E = mc^2', display: true },
    { type: 'internalLink', contentId: 'content-1', text: 'Related note', href: '/kb/p/related/' },
    { type: 'custom', name: 'callout-json', data: { tone: 'info', text: 'Portable payload' } },
  ];

  assert.equal(serializeContentBlocksToMarkdown(blocks), EXPECTED_MARKDOWN);
});
```

Define `EXPECTED_MARKDOWN` in the test with explicit table, fenced Mermaid, math block, Markdown link, and fenced JSON custom block output.

- [ ] **Step 2: Write failing public renderer tests**

Verify public renderer:
- Renders table safely.
- Renders internal links with escaped text.
- Skips unknown/unsafe custom block names.

- [ ] **Step 3: Implement types and serializer**

Keep output deterministic. For custom block, use fenced JSON:

````md
```corvine-custom callout-json
{"tone":"info","text":"Portable payload"}
```
````

- [ ] **Step 4: Implement Plate conversion**

Map supported Plate nodes to new block types and back. Unknown custom nodes should round-trip only through explicit `custom` block, not raw HTML.

- [ ] **Step 5: Run verification**

```bash
npm test src/lib/content/markdown-serializer.test.ts src/lib/content/plate-editor-state.test.ts src/lib/content/public-content.test.ts src/lib/content/export-service.test.ts
npm run check
```

- [ ] **Step 6: Commit**

```bash
git add src/lib/content docs/implementation-status.md
git commit -m "feat: add portable markdown block coverage"
```

---

### Task 6: Cloudflare Compatibility Smoke Check

**Commit:** `chore: add cloudflare compatibility smoke check`

**Files:**
- Create: `scripts/check-cloudflare-compat.mjs`
- Create: `src/lib/operations/cloudflare-compat-docs.test.ts`
- Modify: `package.json`
- Modify: `docs/deployment.md`
- Modify: `docs/operations.md`
- Modify: `docs/implementation-status.md`

**Interfaces:**
- Produces script `npm run check:cloudflare-compat`.
- Script scans server/client source for forbidden Node-only runtime assumptions in public/edge-candidate paths.

- [ ] **Step 1: Write failing script test**

Create a test that runs the script against a temp fixture containing `import bcrypt from 'bcrypt'` and expects failure, then another fixture with Web Crypto usage and expects success.

- [ ] **Step 2: Implement script**

Check for:
- `bcrypt`
- `node:sqlite`
- direct `fs` access from `src/pages` public routes
- direct Sharp usage outside media variant adapter/runtime

Keep this a smoke check, not a full Cloudflare build.

- [ ] **Step 3: Add package script and docs**

Add:

```json
"check:cloudflare-compat": "node scripts/check-cloudflare-compat.mjs"
```

- [ ] **Step 4: Run verification**

```bash
npm test src/lib/operations/cloudflare-compat-docs.test.ts
npm run check:cloudflare-compat
npm run check
```

- [ ] **Step 5: Commit**

```bash
git add scripts/check-cloudflare-compat.mjs package.json docs src/lib/operations
git commit -m "chore: add cloudflare compatibility smoke check"
```

---

### Task 7: RUM Persistence And Lighthouse Automation

**Commit:** `feat: add performance observability storage`

**Files:**
- Modify: `src/lib/db/client.ts`
- Modify: `src/lib/db/schema.ts`
- Create: `src/lib/performance/rum-service.ts`
- Create: `src/lib/performance/rum-service.test.ts`
- Modify: `src/pages/api/rum.ts`
- Modify: `src/lib/performance/rum-api.test.ts`
- Create: `scripts/run-lighthouse-local.mjs`
- Modify: `package.json`
- Modify: `docs/deployment.md`
- Modify: `docs/operations.md`
- Modify: `docs/implementation-status.md`

**Interfaces:**
- Produces table `rum_metrics`.
- Produces `createRumService(database).recordMetric(metric)` and `aggregateMetrics({ from, to, path })`.
- Produces `npm run lighthouse:local -- --url http://localhost:4321/`.

- [ ] **Step 1: Write failing RUM service tests**

Test anonymous persistence, path filtering, stable aggregate ordering, and rejection of identifying fields.

- [ ] **Step 2: Write failing endpoint test**

When `CORVINE_RUM_ENABLED=true` and `TURSO_DATABASE_URL=file:...`, `POST /api/rum` persists a valid metric and returns 202.

- [ ] **Step 3: Implement schema and service**

Store only:
- `id`
- `name`
- `value`
- `rating`
- `path`
- `metric_id`
- `created_at`

Do not store IP, user agent, session, actor, referrer, or cookies.

- [ ] **Step 4: Implement Lighthouse helper**

Use a local script that verifies a URL is provided and prints the exact `npx lighthouse` command if Lighthouse is not installed. Do not add a new dependency unless explicitly approved.

- [ ] **Step 5: Run verification**

```bash
npm test src/lib/performance/rum-service.test.ts src/lib/performance/rum-api.test.ts
npm run build
npm run performance:budget
npm run check
```

- [ ] **Step 6: Commit**

```bash
git add src/lib/db src/lib/performance src/pages/api/rum.ts scripts/run-lighthouse-local.mjs package.json docs
git commit -m "feat: add performance observability storage"
```

---

### Task 8: Current Status Reconciliation

**Commit:** `docs: reconcile design alignment status`

**Files:**
- Modify: `docs/design.md`
- Modify: `docs/implementation-status.md`
- Modify: `docs/operations.md`
- Modify: `src/lib/operations/implementation-status.test.ts`

**Interfaces:**
- Produces a current-status section that does not contradict earlier phase notes.
- Keeps deferred list limited to true unimplemented design items.

- [ ] **Step 1: Write failing status consistency test**

Extend `implementation-status.test.ts` to fail if old Phase 4/5/6 deferred lines still claim completed Phase 7/8 capabilities are missing.

- [ ] **Step 2: Update docs**

Add a `Current Status` section at top of `docs/implementation-status.md` summarizing:
- Implemented
- Foundation only
- Deferred

Keep historical phase sections clearly labeled as historical snapshots, or remove stale Foundation/Deferred entries that now conflict.

- [ ] **Step 3: Run final verification**

```bash
npm test
npm run check
npm run build
npm run performance:budget
```

Then run:

```text
index_repository(repo_path="/Users/yhw/Code/Github/Corvine", mode="fast", persistence=true)
```

- [ ] **Step 4: Commit**

```bash
git add docs src/lib/operations/implementation-status.test.ts
git commit -m "docs: reconcile design alignment status"
```

---

## Final Merge

- [ ] Confirm clean branch status:

```bash
git status --short --branch
```

- [ ] Review commits:

```bash
git log --oneline main..HEAD
```

- [ ] Merge back:

```bash
git switch main
git merge --no-ff phase8-design-alignment -m "merge: phase8 design alignment"
```

- [ ] On `main`, rerun:

```bash
npm test
npm run check
npm run build
npm run performance:budget
```

- [ ] Re-index:

```text
index_repository(repo_path="/Users/yhw/Code/Github/Corvine", mode="fast", persistence=true)
```

## Self-Review Notes

- This plan covers the eight identified gaps: media public gating, durable tags, admin operations surfaces, AI streaming/actions, Markdown rich blocks, Cloudflare smoke, RUM/Lighthouse production observability, and status reconciliation.
- Explicitly deferred design items remain outside scope: multi-user/team permissions, comments, complex RBAC, arbitrary online MDX component editing, full Cloudflare Workers migration, complete authenticated media proxy.
- Each task includes TDD, verification, and a required commit message.
