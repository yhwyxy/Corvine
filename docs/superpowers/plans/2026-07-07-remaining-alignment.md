# 剩余偏差修复实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复设计文档 vs 实现的最后 3 项偏差——抽取 canEditContent/canPublishContent 守卫函数、登记 CSRF 取舍、实现 HMAC 签名 URL。

**Architecture:** T1 在 policy.ts 新增纯策略函数（与现有 canViewContent 同构），API 路由调用；T2 仅改 design.md 文档；T3 在 media-service.ts 新增 HMAC 签名方法 + 新增签名验证路由。

**Tech Stack:** TypeScript, Astro API routes, node:crypto (createHmac/createHash), vitest/node:test

## Global Constraints

- 遵循现有 TDD 流程（先写失败测试 → 验证红 → 最小实现 → 验证绿 → 提交）
- 使用 git worktree 隔离工作区（`.worktrees/remaining-alignment`）
- 每个任务独立提交
- 最终 `npm run check` + `npm test` + `npm run build` 全量通过
- 遵循 KISS / YAGNI / SOLID 原则
- 测试命令：`npm test`（= `node --test "src/**/*.test.ts"`）

---

## Task 1: canEditContent / canPublishContent 守卫函数

**Files:**
- Modify: `src/lib/content/policy.ts`（新增两个导出函数）
- Modify: `src/lib/content/policy.test.ts`（新增测试用例）
- Modify: `src/pages/api/admin/content/[id].ts:57-59`（调用 canEditContent）
- Modify: `src/pages/api/admin/content/[id]/publish.ts:24`（调用 canPublishContent）
- Modify: `src/pages/api/admin/content/[id]/archive.ts:22`（调用 canEditContent）
- Modify: `src/pages/api/admin/content/[id]/revisions/[revisionId]/restore.ts:22`（调用 canEditContent）

**Interfaces:**
- Produces: `canEditContent(input: EditContentInput): boolean` 和 `canPublishContent(input: EditContentInput): boolean`
- `EditContentInput = { user?: 'admin' | 'anonymous'; content: { status: 'draft' | 'published' | 'revoked'; publishedRevisionId?: string } }`

- [ ] **Step 1: 在 policy.test.ts 中编写失败测试**

在 `src/lib/content/policy.test.ts` 末尾追加：

```typescript
// ── canEditContent / canPublishContent ─────────────────────────────

test('canEditContent allows admin regardless of content status', () => {
  assert.equal(canEditContent({ user: 'admin', content: { status: 'draft' } }), true);
  assert.equal(canEditContent({ user: 'admin', content: { status: 'published' } }), true);
  assert.equal(canEditContent({ user: 'admin', content: { status: 'revoked' } }), true);
});

test('canEditContent denies anonymous', () => {
  assert.equal(canEditContent({ user: 'anonymous', content: { status: 'draft' } }), false);
  assert.equal(canEditContent({ user: 'anonymous', content: { status: 'published' } }), false);
});

test('canEditContent denies when user omitted', () => {
  assert.equal(canEditContent({ content: { status: 'draft' } }), false);
});

test('canPublishContent allows admin', () => {
  assert.equal(canPublishContent({ user: 'admin', content: { status: 'draft' } }), true);
  assert.equal(canPublishContent({ user: 'admin', content: { status: 'published' } }), true);
});

test('canPublishContent denies anonymous', () => {
  assert.equal(canPublishContent({ user: 'anonymous', content: { status: 'draft' } }), false);
});

test('canPublishContent denies when user omitted', () => {
  assert.equal(canPublishContent({ content: { status: 'draft' } }), false);
});
```

在文件顶部 import 中添加 `canEditContent, canPublishContent`。

- [ ] **Step 2: 运行测试验证红色**

```bash
npm test 2>&1 | grep -E "canEditContent|canPublishContent|not ok"
```

预期：新测试失败（函数未定义）。

- [ ] **Step 3: 在 policy.ts 中实现两个函数**

在 `canViewContent` 函数之前（约第 52 行前）插入：

```typescript
export interface EditContentInput {
  user?: 'admin' | 'anonymous';
  content: {
    status: 'draft' | 'published' | 'revoked';
    publishedRevisionId?: string;
  };
}

export function canEditContent({ user }: EditContentInput): boolean {
  return user === 'admin';
}

export function canPublishContent({ user }: EditContentInput): boolean {
  return user === 'admin';
}
```

- [ ] **Step 4: 运行测试验证绿色**

```bash
npm test 2>&1 | grep -E "# (pass|fail|tests)"
```

预期：全部通过（除既有的 #15 不稳定用例）。

- [ ] **Step 5: 在 API 路由中调用守卫**

**`src/pages/api/admin/content/[id].ts`** 第 57-59 行，PATCH 分支：

```typescript
// 原
if (!session) {
  return json({ error: 'Unauthorized' }, { status: 401 });
}

// 改为
if (!session || !canEditContent({ user: 'admin', content: existing })) {
  return json({ error: 'Unauthorized' }, { status: 401 });
}
```

文件顶部 import 添加：`import { canEditContent } from '../../../../../lib/content/policy.ts';`

**`src/pages/api/admin/content/[id]/publish.ts`** 第 24 行后：

```typescript
// 原
if (!session) {
  return json({ error: 'Unauthorized' }, { status: 401 });
}

// 改为
if (!session || !canPublishContent({ user: 'admin', content: existing })) {
  return json({ error: 'Unauthorized' }, { status: 401 });
}
```

需要先查询 existing content（在 publish 调用前）。当前 publish.ts 在第 35 行才调用 `publishContent(id)`。改为：

```typescript
const { requireAdminSession, requireSameOriginRequest } = await import('../../../../lib/auth/request-guard.ts');
const { canPublishContent } = await import('../../../../lib/content/policy.ts');
const { createContentService } = await import('../../../../lib/content/content-service.ts');
const { getContentDatabase } = await import('../../../../lib/db/runtime.ts');

export const POST: APIHandler = async ({ request, params }) => {
  requireSameOriginRequest(request);
  const session = requireAdminSession(request);
  if (!session) {
    return json({ error: 'Unauthorized' }, { status: 401 });
  }

  const id = params.id;
  const database = getContentDatabase();
  const service = createContentService(database);
  const existing = await service.getContent(id);
  if (!existing || !canPublishContent({ user: 'admin', content: existing })) {
    return json({ error: 'Unauthorized' }, { status: 401 });
  }

  const result = await service.publishContent(id);
  return json({ ok: true, content: result });
};
```

**`src/pages/api/admin/content/[id]/archive.ts`** 同理，在第 22 行后添加 canEditContent 检查。

**`src/pages/api/admin/content/[id]/revisions/[revisionId]/restore.ts`** 同理，在第 22 行后添加 canEditContent 检查。

- [ ] **Step 6: 运行检查和测试**

```bash
npm run check && npm test
```

预期：check 0 errors；测试全通过。

- [ ] **Step 7: 提交**

```bash
git add -A && git commit -m "feat(policy): add canEditContent/canPublishContent guards (§7.3)"
```

---

## Task 2: CSRF 文档登记

**Files:**
- Modify: `docs/design.md`（§12.2 添加实现说明 + §6.4 取舍表新增行）

**Interfaces:** 无代码变更。

- [ ] **Step 1: 在 design.md §12.2 添加实现说明**

找到 §12.2 的「CSRF token for mutations」相关段落，在其后添加：

```markdown
> **实现说明**：CSRF 防护使用 `requireSameOriginRequest` 校验 `Origin` + `Sec-Fetch-Site` 头（浏览器自动设置，JavaScript 无法伪造），替代设计中的 CSRF token 方案。等效安全级别，无额外 token 管理开销。安全方法（GET/HEAD/OPTIONS）直接放行；有 `Origin` 头时校验同源；无 `Origin` 头时校验 `Sec-Fetch-Site` 为 `same-origin` / `same-site` / `none`。
```

- [ ] **Step 2: 在 design.md §6.4 取舍表新增 CSRF 行**

在「取舍说明」表格末尾新增一行：

```markdown
| CSRF 防护 | CSRF token for mutations | Origin + Sec-Fetch-Site 头校验 | 浏览器原生头不可伪造，等效安全，无 token 管理开销 |
```

- [ ] **Step 3: 运行检查验证无破坏**

```bash
npm run check && npm test
```

预期：check 0 errors；测试全通过（无代码变更，仅文档）。

- [ ] **Step 4: 提交**

```bash
git add docs/design.md && git commit -m "docs(design): register CSRF Origin/Sec-Fetch-Site as intentional tradeoff (§12.2 + §6.4)"
```

---

## Task 3: 私有媒体 HMAC 签名 URL

**Files:**
- Modify: `src/lib/media/types.ts`（新增 `SignedAccessUrlOptions` 类型）
- Modify: `src/lib/media/media-service.ts`（新增 `generateSignedAccessUrl` + `verifySignedAccessToken` 方法）
- Modify: `src/lib/media/media-service.test.ts`（新增签名 URL 测试）
- Create: `src/pages/media/signed/[token].[signature].ts`（签名验证路由）
- Modify: `src/lib/media/storage.ts`（`MediaStorage` 接口新增可选 `getSignedUrl`）

**Interfaces:**
- Produces: `generateSignedAccessUrl(assetId, variantKey, options?): string`
- Produces: `verifySignedAccessToken(token, signature): { assetId: string; variantKey: string; expiresAt: number } | null`
- Consumes: 环境变量 `MEDIA_SIGNING_SECRET`

- [ ] **Step 1: 在 media-service.test.ts 编写失败测试**

在测试文件末尾追加：

```typescript
// ── Signed access URLs ─────────────────────────────────────────────

test('generateSignedAccessUrl produces a verifiable URL', async () => {
  const { service } = await createMediaFixture();
  const bytes = new TextEncoder().encode('sign-test');
  const asset = await service.createSourceAsset({
    filename: 'sign.png',
    contentType: 'image/png',
    body: bytes,
  });

  const url = service.generateSignedAccessUrl(asset.id, 'original', {
    secret: 'test-secret-key-32-chars-long!!',
    expiresIn: 3600,
  });

  assert.ok(url.startsWith('/media/signed/'));
  const parts = url.replace('/media/signed/', '').split('.');
  assert.equal(parts.length, 2); // token.signature
});

test('generateSignedAccessUrl throws when secret is empty', async () => {
  const { service } = await createMediaFixture();
  const bytes = new TextEncoder().encode('sign-test');
  const asset = await service.createSourceAsset({
    filename: 'sign.png',
    contentType: 'image/png',
    body: bytes,
  });

  assert.throws(
    () => service.generateSignedAccessUrl(asset.id, 'original'),
    (thrown: unknown) => thrown instanceof Error && thrown.message === 'MEDIA_SIGNING_SECRET is not configured',
  );
});

test('verifySignedAccessToken returns null for tampered signature', () => {
  const result = verifySignedAccessToken(
    'dGVzdA==',       // base64url("test")
    'tampered-sig',
    'test-secret-key-32-chars-long!!',
  );
  assert.equal(result, null);
});

test('verifySignedAccessToken returns null for expired token', () => {
  const secret = 'test-secret-key-32-chars-long!!';
  const expiresAt = Math.floor(Date.now() / 1000) - 10; // 10 秒前过期
  const payload = `asset-1.original.${expiresAt}`;
  const token = Buffer.from(payload).toString('base64url');
  const signature = createHmac('sha256', secret).update(token).digest('base64url');

  const result = verifySignedAccessToken(token, signature, secret);
  assert.equal(result, null);
});

test('verifySignedAccessToken returns payload for valid token', () => {
  const secret = 'test-secret-key-32-chars-long!!';
  const expiresAt = Math.floor(Date.now() / 1000) + 3600; // 1 小时后过期
  const payload = `asset-1.original.${expiresAt}`;
  const token = Buffer.from(payload).toString('base64url');
  const signature = createHmac('sha256', secret).update(token).digest('base64url');

  const result = verifySignedAccessToken(token, signature, secret);
  assert.deepEqual(result, { assetId: 'asset-1', variantKey: 'original', expiresAt });
});
```

在文件顶部 import 中添加：`import { createHmac } from 'node:crypto';` 和 `import { verifySignedAccessToken } from './media-service.ts';`

- [ ] **Step 2: 运行测试验证红色**

```bash
npm test 2>&1 | grep -E "signed|Signed|not ok" | head -10
```

预期：新测试失败（方法未定义）。

- [ ] **Step 3: 在 types.ts 添加类型**

在 `CreateSourceAssetInput` 之后添加：

```typescript
export interface SignedAccessUrlOptions {
  secret: string;
  expiresIn?: number; // 默认 3600 秒
}
```

- [ ] **Step 4: 在 media-service.ts 实现签名方法**

在文件顶部添加 import：

```typescript
import { createHmac } from 'node:crypto';
```

在 `createMediaService` 返回对象末尾（`listPublicVariants` 方法之后）添加：

```typescript
    generateSignedAccessUrl(
      assetId: string,
      variantKey: string,
      options?: { secret?: string; expiresIn?: number },
    ): string {
      const secret = options?.secret ?? process.env.MEDIA_SIGNING_SECRET;
      if (!secret) {
        throw new Error('MEDIA_SIGNING_SECRET is not configured');
      }
      const expiresIn = options?.expiresIn ?? 3600;
      const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
      const payload = `${assetId}.${variantKey}.${expiresAt}`;
      const token = Buffer.from(payload).toString('base64url');
      const signature = createHmac('sha256', secret).update(token).digest('base64url');
      return `/media/signed/${token}.${signature}`;
    },
```

在 `createMediaService` 函数之外（文件顶层）导出验证函数：

```typescript
export function verifySignedAccessToken(
  token: string,
  signature: string,
  secret: string,
): { assetId: string; variantKey: string; expiresAt: number } | null {
  try {
    const expectedSignature = createHmac('sha256', secret).update(token).digest('base64url');
    if (signature !== expectedSignature) {
      return null;
    }
    const payload = Buffer.from(token, 'base64url').toString('utf-8');
    const parts = payload.split('.');
    if (parts.length !== 3) {
      return null;
    }
    const [assetId, variantKey, expiresAtStr] = parts;
    const expiresAt = Number(expiresAtStr);
    if (!assetId || !variantKey || !Number.isFinite(expiresAt)) {
      return null;
    }
    if (expiresAt < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return { assetId, variantKey, expiresAt };
  } catch {
    return null;
  }
}
```

- [ ] **Step 5: 运行测试验证绿色**

```bash
npm test 2>&1 | grep -E "# (pass|fail|tests)"
```

预期：全部通过。

- [ ] **Step 6: 创建签名验证路由**

创建 `src/pages/media/signed/[token].[signature].ts`：

```typescript
import type { APIRoute } from 'astro';
import { verifySignedAccessToken } from '../../../lib/media/media-service.ts';
import { createMediaService } from '../../../lib/media/media-service.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';
import { resolveMediaStorage } from '../../../lib/media/runtime.ts';
import { getContentTypeFromFilename } from '../../../lib/media/local-storage.ts';

export const GET: APIRoute = async ({ params }) => {
  const { token, signature } = params;
  if (!token || !signature) {
    return new Response('Bad request', { status: 400 });
  }

  const secret = import.meta.env.MEDIA_SIGNING_SECRET;
  if (!secret) {
    return new Response('Signing not configured', { status: 500 });
  }

  const payload = verifySignedAccessToken(token, signature, secret);
  if (!payload) {
    return new Response('Invalid or expired link', { status: 403 });
  }

  const database = getContentDatabase();
  const storage = resolveMediaStorage();
  const service = createMediaService(database, { storage });

  const variant = await service.getPublicVariant(payload.assetId, payload.variantKey);
  if (!variant) {
    // 签名 URL 允许访问非 public 变体（这是签名的目的）
    const privateVariant = await service.getVariant(payload.assetId, payload.variantKey);
    if (!privateVariant) {
      return new Response('Not found', { status: 404 });
    }
    const body = await storage.getObject(privateVariant.objectKey);
    return new Response(body, {
      headers: {
        'Content-Type': privateVariant.contentType || getContentTypeFromFilename(privateVariant.objectKey),
        'Cache-Control': 'private, max-age=3600',
      },
    });
  }

  const body = await storage.getObject(variant.objectKey);
  return new Response(body, {
    headers: {
      'Content-Type': variant.contentType || getContentTypeFromFilename(variant.objectKey),
      'Cache-Control': 'private, max-age=3600',
    },
  });
};
```

- [ ] **Step 7: 运行检查和全量测试**

```bash
npm run check && npm test && npm run build
```

预期：check 0 errors；测试全通过；build 成功。

- [ ] **Step 8: 提交**

```bash
git add -A && git commit -m "feat(media): add HMAC signed access URLs for private media (§13.1)"
```

---

## Task 4: implementation-status.md 同步

**Files:**
- Modify: `docs/implementation-status.md`（追加本次修复记录）
- Modify: `docs/design.md`（§6.4 取舍表追加签名 URL 行）

**Interfaces:** 无代码变更。

- [ ] **Step 1: 在 implementation-status.md 追加记录**

在文件末尾追加：

```markdown

## 剩余偏差修复（2026-07-07）

针对 design.md vs 实现的最后 3 项偏差完成修复：

- §7.3 canEditContent / canPublishContent 守卫函数：抽取为 policy.ts 纯策略函数，
  4 个 API 路由调用点已接入
- §12.2 CSRF 保护：登记为有意取舍（Origin + Sec-Fetch-Site 校验替代 CSRF token）
- §13.1 私有媒体签名 URL：实现 HMAC 签名 URL（generateSignedAccessUrl +
  verifySignedAccessToken），新增 /media/signed/[token].[signature] 路由

验证: npm run check 0 errors; npm test 通过; npm run build 通过。
```

- [ ] **Step 2: 在 design.md §6.4 追加签名 URL 取舍行**

在取舍说明表格末尾追加：

```markdown
| 私有媒体访问 | 短期签名 URL | HMAC 签名 URL + 鉴权代理并存 | 签名用于外部分享，代理用于 admin 浏览 |
```

- [ ] **Step 3: 运行全量验证**

```bash
npm run check && npm test && npm run build
```

预期：全量通过。

- [ ] **Step 4: 提交**

```bash
git add -A && git commit -m "docs(status): record remaining alignment remediation (guards + CSRF + signed URLs)"
```
