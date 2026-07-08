# Media Access Policy Alignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 补齐统一媒体访问策略入口，让公开媒体变体、管理员私有源文件预览和未来分享媒体代理都通过 `canAccessMedia({ user, media, share })` 判定。

**Architecture:** 将 `canAccessMedia` 放入现有 `src/lib/content/policy.ts`，与 `canViewContent` / `canIndexContent` 同层。公开 `/media/:assetId/:variantKey` 路由改为读取任意 variant 后交给 policy 判定；管理员 source route 继续作为后端鉴权转发，但也显式调用 policy；媒体 service 增加 `getVariant()`，避免访问控制被埋在 `getPublicVariant()` 查询条件里。

**Tech Stack:** Astro API routes, TypeScript, existing media service/storage, existing `node:test`, no new dependency.

## Global Constraints

- 设计来源：`docs/design.md` 7.3 要求公开路由、API、搜索索引共用 `canAccessMedia({ user, media, share })`。
- 设计来源：`docs/design.md` 13.1 要求私有预览使用短期 signed URL 或后端鉴权转发；本计划选择后端鉴权转发，保持 `/api/admin/media/:id/source`。
- 公开页面仍只能引用公开 `media_variants`，不得直连 `source_object_key`。
- 不实现完整 authenticated media proxy；只建立统一策略入口和当前路由接入点。
- 不改变 media schema，不改变对象 key 生成策略。

---

## File Structure

- Modify `src/lib/content/policy.ts`
  - Add `canAccessMedia`.
- Modify `src/lib/content/public-content.test.ts`
  - Add policy unit tests, or create `src/lib/content/media-policy.test.ts` if keeping tests focused is clearer.
- Modify `src/lib/media/media-service.ts`
  - Add `getVariant(assetId, variantKey)` returning public or private variants.
- Modify `src/lib/media/media-variant.test.ts`
  - Cover `getVariant` versus `getPublicVariant`.
- Modify `src/pages/media/[assetId]/[variantKey].ts`
  - Use `getVariant` + `canAccessMedia` instead of relying only on `getPublicVariant`.
- Modify `src/lib/media/media-public-api.test.ts`
  - Verify private variants remain 404 and public variants still stream.
- Modify `src/pages/api/admin/media/[id]/source.ts`
  - Use `canAccessMedia({ user: 'admin', media: { kind: 'source' } })` before reading source object.
- Modify `src/lib/media/media-api.test.ts`
  - Verify admin source proxy remains private/no-store and unauthenticated access remains 401.
- Modify `docs/implementation-status.md`
  - Record the unified policy entry.
- Modify `src/lib/operations/implementation-status.test.ts`
  - Add status regression assertion.

---

### Task 1: Add `canAccessMedia` Policy

**Files:**
- Modify: `src/lib/content/policy.ts`
- Create: `src/lib/content/media-policy.test.ts`

**Interfaces:**
- Produces:
  - `type ContentViewer = 'anonymous' | 'admin'`
  - `interface MediaAccessSubject { kind: 'source' | 'variant'; isPublic?: boolean }`
  - `interface MediaAccessInput { user?: ContentViewer; media: MediaAccessSubject; share?: ContentShare; now?: Date }`
  - `function canAccessMedia(input: MediaAccessInput): boolean`

- [ ] **Step 1: Write failing tests**

Create `src/lib/content/media-policy.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessMedia } from './policy.ts';
import type { ContentShare } from './types.ts';

const activeShare = {
  id: 'share-1',
  contentId: 'content-1',
  shareCode: 'share-code',
  enabled: true,
  listed: false,
  passwordProtected: false,
  expiresAt: undefined,
  revokedAt: undefined,
} satisfies ContentShare;

test('media policy allows anonymous access only to public variants', () => {
  assert.equal(canAccessMedia({ media: { kind: 'variant', isPublic: true } }), true);
  assert.equal(canAccessMedia({ media: { kind: 'variant', isPublic: false } }), false);
  assert.equal(canAccessMedia({ media: { kind: 'source' } }), false);
});

test('media policy lets admins access private previews through backend proxy', () => {
  assert.equal(canAccessMedia({ user: 'admin', media: { kind: 'source' } }), true);
  assert.equal(canAccessMedia({ user: 'admin', media: { kind: 'variant', isPublic: false } }), true);
});

test('media policy can allow active share-scoped private variants without exposing source objects', () => {
  assert.equal(
    canAccessMedia({
      media: { kind: 'variant', isPublic: false },
      share: activeShare,
      now: new Date('2026-07-05T12:00:00.000Z'),
    }),
    true,
  );
  assert.equal(
    canAccessMedia({
      media: { kind: 'source' },
      share: activeShare,
      now: new Date('2026-07-05T12:00:00.000Z'),
    }),
    false,
  );
});

test('media policy rejects revoked or expired share access', () => {
  assert.equal(
    canAccessMedia({
      media: { kind: 'variant', isPublic: false },
      share: { ...activeShare, revokedAt: '2026-07-05T12:01:00.000Z' },
    }),
    false,
  );
  assert.equal(
    canAccessMedia({
      media: { kind: 'variant', isPublic: false },
      share: { ...activeShare, expiresAt: '2026-07-05T11:59:00.000Z' },
      now: new Date('2026-07-05T12:00:00.000Z'),
    }),
    false,
  );
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```bash
npm test -- src/lib/content/media-policy.test.ts
```

Expected: FAIL because `canAccessMedia` is not exported.

- [ ] **Step 3: Implement policy**

In `src/lib/content/policy.ts`, add:

```ts
export type ContentViewer = 'anonymous' | 'admin';

export interface MediaAccessSubject {
  kind: 'source' | 'variant';
  isPublic?: boolean;
}

export interface MediaAccessInput {
  user?: ContentViewer;
  media: MediaAccessSubject;
  share?: ContentShare;
  now?: Date;
}

export function canAccessMedia({
  user = 'anonymous',
  media,
  share,
  now = new Date(),
}: MediaAccessInput): boolean {
  if (user === 'admin') {
    return true;
  }

  if (media.kind === 'source') {
    return false;
  }

  if (media.isPublic) {
    return true;
  }

  return Boolean(share && isActiveShareRecord(share, now));
}

function isActiveShareRecord(share: ContentShare, now: Date): boolean {
  if (!share.enabled || share.revokedAt) {
    return false;
  }

  if (share.expiresAt && Date.parse(share.expiresAt) <= now.getTime()) {
    return false;
  }

  return true;
}
```

If `ContentShare` is already imported by existing policy types, reuse that import; otherwise import it from `./types.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run:

```bash
npm test -- src/lib/content/media-policy.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/content/policy.ts src/lib/content/media-policy.test.ts
git commit -m "feat: add unified media access policy"
```

---

### Task 2: Route Public Variants Through Policy

**Files:**
- Modify: `src/lib/media/media-service.ts`
- Modify: `src/lib/media/media-variant.test.ts`
- Modify: `src/pages/media/[assetId]/[variantKey].ts`
- Modify: `src/lib/media/media-public-api.test.ts`

**Interfaces:**
- Produces:
  - `createMediaService(...).getVariant(assetId: string, variantKey: string): Promise<MediaVariant | undefined>`

- [ ] **Step 1: Write failing service and route tests**

In `src/lib/media/media-variant.test.ts`, add:

```ts
test('media service can load private variants for policy evaluation without making them public', async () => {
  const { service } = await createVariantFixture();
  const source = await service.createSourceAsset({
    filename: 'draft.png',
    contentType: 'image/png',
    body: new TextEncoder().encode('source bytes'),
  });
  const variant = await service.createPublicVariant({
    assetId: source.id,
    variantKey: 'article-1200w',
  });
  await service.markPublicVariantPrivate(source.id, 'article-1200w');

  assert.equal(await service.getPublicVariant(source.id, 'article-1200w'), undefined);
  assert.deepEqual(await service.getVariant(source.id, 'article-1200w'), {
    ...variant,
    isPublic: false,
  });
});
```

In `src/lib/media/media-public-api.test.ts`, ensure this behavior is asserted:

```ts
test('public media route rejects private variants through media policy', async () => {
  const { service } = await createPublicMediaFixture();
  const asset = await service.createSourceAsset({
    filename: 'private.png',
    contentType: 'image/png',
    body: new TextEncoder().encode('private bytes'),
  });
  await service.createPublicVariant({
    assetId: asset.id,
    variantKey: 'article-1200w',
  });
  await service.markPublicVariantPrivate(asset.id, 'article-1200w');

  const route = await import('../../pages/media/[assetId]/[variantKey].ts');
  const response = await route.GET({
    params: { assetId: asset.id, variantKey: 'article-1200w' },
  } as never);

  assert.equal(response.status, 404);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```bash
npm test -- src/lib/media/media-variant.test.ts src/lib/media/media-public-api.test.ts
```

Expected: FAIL because `getVariant` does not exist.

- [ ] **Step 3: Implement `getVariant`**

In `src/lib/media/media-service.ts`, add next to `getPublicVariant`:

```ts
async getVariant(
  assetId: string,
  variantKey: string,
): Promise<MediaVariant | undefined> {
  const row = await database.db.query.mediaVariants.findFirst({
    where: and(
      eq(schema.mediaVariants.assetId, assetId),
      eq(schema.mediaVariants.variantKey, variantKey),
    ),
  });

  return row ? mediaVariantFromRow(row) : undefined;
},
```

Keep `getPublicVariant` unchanged for existing callers that explicitly want only public rows.

- [ ] **Step 4: Use policy in public route**

In `src/pages/media/[assetId]/[variantKey].ts`, replace the variant fetch/check with:

```ts
const service = await getMediaService();
const variant = await service.getVariant(assetId, variantKey);

if (!variant || !canAccessMedia({
  media: { kind: 'variant', isPublic: variant.isPublic },
})) {
  return notFoundResponse();
}
```

Add:

```ts
import { canAccessMedia } from '../../lib/content/policy.ts';
```

- [ ] **Step 5: Run tests to verify they pass**

Run:

```bash
npm test -- src/lib/media/media-variant.test.ts src/lib/media/media-public-api.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/media/media-service.ts src/lib/media/media-variant.test.ts src/pages/media/[assetId]/[variantKey].ts src/lib/media/media-public-api.test.ts
git commit -m "refactor: gate public media route with policy"
```

---

### Task 3: Gate Admin Source Preview Through Policy

**Files:**
- Modify: `src/pages/api/admin/media/[id]/source.ts`
- Modify: `src/lib/media/media-api.test.ts`

**Interfaces:**
- Consumes:
  - `canAccessMedia({ user: 'admin', media: { kind: 'source' } })`

- [ ] **Step 1: Add focused test assertion**

In `src/lib/media/media-api.test.ts`, extend the existing admin source test to assert:

```ts
assert.equal(sourceResponse.headers.get('Cache-Control'), 'private, no-store');
assert.equal(sourceResponse.headers.get('X-Corvine-Media-Access'), 'admin-source-proxy');
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```bash
npm test -- src/lib/media/media-api.test.ts
```

Expected: FAIL because `X-Corvine-Media-Access` is missing.

- [ ] **Step 3: Implement policy gate and marker header**

In `src/pages/api/admin/media/[id]/source.ts`, import policy:

```ts
import { canAccessMedia } from '../../../../../lib/content/policy.ts';
```

After loading `asset`, add:

```ts
if (!canAccessMedia({ user: 'admin', media: { kind: 'source' } })) {
  return Response.json({ error: 'Media asset not found' }, {
    status: 404,
    headers: privateCacheHeaders(),
  });
}
```

In the success response headers, add:

```ts
'X-Corvine-Media-Access': 'admin-source-proxy',
```

- [ ] **Step 4: Run tests**

Run:

```bash
npm test -- src/lib/content/media-policy.test.ts src/lib/media/media-api.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/pages/api/admin/media/[id]/source.ts src/lib/media/media-api.test.ts
git commit -m "refactor: gate admin media source proxy with policy"
```

---

### Task 4: Status Documentation and Verification

**Files:**
- Modify: `docs/implementation-status.md`
- Modify: `src/lib/operations/implementation-status.test.ts`

- [ ] **Step 1: Add failing status test**

Add to `src/lib/operations/implementation-status.test.ts`:

```ts
test('implementation status records unified media access policy', () => {
  const status = readFileSync('docs/implementation-status.md', 'utf8');

  assert.match(status, /Unified media access policy/i);
  assert.match(status, /canAccessMedia/);
  assert.match(status, /admin-source-proxy/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```bash
npm test -- src/lib/operations/implementation-status.test.ts
```

Expected: FAIL until docs are updated.

- [ ] **Step 3: Update docs**

In `docs/implementation-status.md`, add an Implemented bullet:

```md
- Unified media access policy：公开 media variant route 和后台 source preview proxy 都通过 `canAccessMedia` 判定；公开页面仍只读取 public variant，私有源文件预览继续走 admin-only 后端鉴权转发并使用 `private, no-store`。
```

- [ ] **Step 4: Run full verification**

Run:

```bash
npm test -- src/lib/content/media-policy.test.ts src/lib/media/media-variant.test.ts src/lib/media/media-public-api.test.ts src/lib/media/media-api.test.ts src/lib/operations/implementation-status.test.ts
npm run check
npm run build
npm run performance:budget
```

Expected: all commands exit `0`.

- [ ] **Step 5: Commit**

```bash
git add docs/implementation-status.md src/lib/operations/implementation-status.test.ts
git commit -m "docs: record media access policy alignment"
```

---

## Self-Review

**Spec coverage:** Covers `docs/design.md` 7.3 and 13.1 by adding `canAccessMedia`, wiring public media route through it, and making the admin source preview an explicit backend auth proxy.

**Intentional limits:** Does not implement full authenticated media proxy or signed URL storage. It leaves share-scoped private variant support as a policy capability without adding a public route for it.

**Risk controls:** Tests assert anonymous source access is false, public route still 404s private variants, and admin source preview remains `private, no-store`.
