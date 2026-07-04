# Phase 1 Public Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a usable Astro public foundation for Corvine that reflects the content model, visibility rules, and public routes described in `docs/design.md`.

**Architecture:** Keep this first slice dependency-light: seed content stands in for the future Turso repository, pure TypeScript functions enforce visibility and canonical path rules, and Astro pages consume those functions. Public pages remain mostly HTML/CSS with no client-side app bundle.

**Tech Stack:** Astro 7, Tailwind CSS 4, TypeScript, Node built-in test runner.

## Global Constraints

- Turso remains the future source of truth; this task only creates the repository boundary and local seed data.
- Public UI must not expose admin-only concepts or reference project names.
- Public listing, routes, and search-like surfaces must use published/listed visibility rules.
- Knowledge canonical URLs must not depend on folder depth; use `/kb/p/:slug`.
- No new runtime dependencies in this slice.

---

### Task 1: Content Domain Boundary

**Files:**
- Create: `src/lib/content/types.ts`
- Create: `src/lib/content/seed.ts`
- Create: `src/lib/content/policy.ts`
- Create: `src/lib/content/public-content.test.ts`
- Modify: `package.json`

**Interfaces:**
- Produces: `ContentItem`, `ContentShare`, `PublicContentType`, `canViewContent()`, `canIndexContent()`, `getListedContent()`, `getContentByTypeAndSlug()`, `getPublicPath()`.

- [ ] **Step 1: Write failing tests**

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canIndexContent,
  canViewContent,
  getContentByTypeAndSlug,
  getListedContent,
  getPublicPath,
} from './policy.ts';
import { contentItems, contentShares } from './seed.ts';

test('public listed content is indexable and appears in public lists', () => {
  const listed = getListedContent();
  assert.ok(listed.every((item) => item.status === 'published'));
  assert.ok(listed.every((item) => item.visibility === 'public'));
  assert.ok(listed.every((item) => item.listed));
  assert.ok(listed.some((item) => item.slug === 'edge-cache-journal'));
});

test('anonymous visitors cannot index private drafts or unlisted share content', () => {
  const draft = contentItems.find((item) => item.status === 'draft');
  const unlisted = contentItems.find((item) => item.visibility === 'unlisted');
  assert.ok(draft);
  assert.ok(unlisted);
  assert.equal(canIndexContent(draft), false);
  assert.equal(canIndexContent(unlisted), false);
});

test('enabled unlisted share can be viewed but expired share cannot', () => {
  const unlisted = contentItems.find((item) => item.visibility === 'unlisted');
  assert.ok(unlisted);
  const activeShare = contentShares.find((share) => share.contentId === unlisted.id && share.enabled);
  const expiredShare = contentShares.find((share) => share.shareCode === 'expired-field-note');
  assert.ok(activeShare);
  assert.ok(expiredShare);
  assert.equal(canViewContent({ content: unlisted, share: activeShare }), true);
  assert.equal(canViewContent({ content: unlisted, share: expiredShare }), false);
});

test('content lookup and canonical paths follow type-specific public URLs', () => {
  const post = getContentByTypeAndSlug('post', 'edge-cache-journal');
  const knowledge = getContentByTypeAndSlug('knowledge', 'durable-slugs');
  assert.ok(post);
  assert.ok(knowledge);
  assert.equal(getPublicPath(post), '/blog/edge-cache-journal/');
  assert.equal(getPublicPath(knowledge), '/kb/p/durable-slugs/');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`

Expected: FAIL because `src/lib/content/policy.ts` and `seed.ts` do not exist yet.

- [ ] **Step 3: Implement minimal content boundary**

Create typed seed data and pure policy helpers. Keep the API small so a Turso-backed implementation can replace only the repository layer later.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`

Expected: PASS.

### Task 2: Public Astro Pages

**Files:**
- Create: `src/layouts/SiteLayout.astro`
- Create: `src/components/ContentCard.astro`
- Create: `src/pages/blog/[slug].astro`
- Create: `src/pages/kb/p/[slug].astro`
- Create: `src/pages/dynamics/index.astro`
- Modify: `src/pages/index.astro`
- Modify: `src/styles/global.css`

**Interfaces:**
- Consumes: `getListedContent()`, `getContentByTypeAndSlug()`, `getPublicPath()`, `contentItems`.
- Produces: public homepage, blog detail page, knowledge detail page, and dynamics timeline.

- [ ] **Step 1: Build layout and cards**

Use Tailwind v4 theme tokens in `global.css`; import the stylesheet once from `SiteLayout.astro`.

- [ ] **Step 2: Build route pages**

Use `getStaticPaths()` for seed-backed dynamic routes. Later SSR/Turso can replace the repository without changing visible route contracts.

- [ ] **Step 3: Verify build**

Run: `npm run build`

Expected: PASS with generated routes for home, blog detail, knowledge detail, and dynamics list.

- [ ] **Step 4: Start dev server**

Run: `npx astro dev --background`

Expected: server available at the reported localhost URL.
