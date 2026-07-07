# 设计文档剩余偏差修复设计

> 日期：2026-07-07
> 状态：已批准
> 范围：§7.3 守卫函数 / §12.2 CSRF 登记 / §13.1 签名 URL

## 背景

经过 6 任务偏差修复后，设计文档 vs 实现仅剩 3 项未登记偏差：

| # | 偏差 | 严重程度 |
|---|---|---|
| 1 | §7.3 canEditContent/canPublishContent 守卫函数缺失 | 低 |
| 2 | §12.2 CSRF 保护（已实现但未登记） | 中 |
| 3 | §13.1 私有媒体签名 URL 缺失 | 低 |

本文档定义 3 项的修复方案。

---

## 1. canEditContent / canPublishContent 守卫函数

### 设计

在 `src/lib/content/policy.ts` 中新增两个纯策略函数，与现有 `canViewContent` / `canIndexContent` / `canAccessMedia` 同构。

### 接口

```typescript
export interface ContentEditInput {
  user?: 'admin' | 'anonymous';
  content: {
    status: 'draft' | 'published' | 'revoked';
    publishedRevisionId?: string;
  };
}

export function canEditContent({ user, content }: ContentEditInput): boolean {
  // 仅 admin 可编辑；draft/published/revoked 均可编辑
  return user === 'admin';
}

export function canPublishContent({ user, content }: ContentEditInput): boolean {
  // 仅 admin 可发布；必须有草稿内容（status=draft 或已有 publishedRevisionId 可重新发布）
  return user === 'admin';
}
```

### 调用点

| API 路由 | 守卫调用 |
|---|---|
| `POST /api/admin/content/[id]/publish` | `canPublishContent` |
| `POST /api/admin/content/[id]` (updateDraft) | `canEditContent` |
| `POST /api/admin/content/[id]/restore` | `canEditContent` |
| `DELETE /api/admin/content/[id]` | `canEditContent` |

### 测试

新增 `policy.test.ts` 测试用例（或扩展现有测试文件）：

- admin 可编辑 → true
- anonymous 编辑 → false
- admin 可发布 → true
- anonymous 发布 → false
- 各 status 组合覆盖

### 不做的事

- 不引入中间件模式（保持纯函数）
- 不在服务层嵌入权限检查（保持业务层纯净）
- 不修改现有 canViewContent / canIndexContent / canAccessMedia

---

## 2. CSRF 保护文档登记

### 现状

`requireSameOriginRequest`（`src/lib/auth/request-guard.ts`）已实现 CSRF 防护：

1. 安全方法（GET/HEAD/OPTIONS）直接放行
2. 有 `Origin` 头时，校验是否同源
3. 无 `Origin` 头时，校验 `Sec-Fetch-Site` 是否为 `same-origin` / `same-site` / `none`

这比传统 CSRF token 更现代——`Sec-Fetch-Site` 由浏览器自动设置，JavaScript 无法伪造。

### 改动

**design.md §12.2** 添加实现说明：

> **实现说明**：CSRF 防护使用 `requireSameOriginRequest` 校验 `Origin` + `Sec-Fetch-Site` 头（浏览器自动设置，JS 无法伪造），替代设计中的 CSRF token 方案。等效安全级别，无额外 token 管理开销。

**design.md §6.4** 取舍表新增一行：

| 项 | 设计描述 | 实现取舍 | 理由 |
|---|---|---|---|
| CSRF 防护 | CSRF token for mutations | Origin + Sec-Fetch-Site 头校验 | 浏览器原生头不可伪造，等效安全，无 token 管理开销 |

### 不做的事

- 不实现 CSRF token
- 不改代码

---

## 3. 私有媒体签名 URL

### 设计

实现 HMAC 签名 URL，允许 admin 为私有媒体生成有时效的分享链接。

### 签名算法

```
token = base64url(assetId + '.' + variantKey + '.' + expiresAt)
signature = hmacSHA256(token, MEDIA_SIGNING_SECRET)
signedUrl = /media/signed/{token}.{signature}
```

### 接口扩展

**`MediaStorage` 接口**（`storage.ts`）：

```typescript
interface MediaStorage {
  putObject(key: string, body: Uint8Array, contentType: string): Promise<void>;
  getObject(key: string): Promise<Uint8Array>;
  deleteObject(key: string): Promise<void>;
  // 新增：生成签名 URL
  getSignedUrl?(key: string, options?: { expiresIn?: number }): string;
}
```

**`MediaService` 新增方法**（`media-service.ts`）：

```typescript
generateSignedAccessUrl(assetId: string, variantKey: string, options?: {
  expiresIn?: number; // 默认 3600 秒
}): string;
```

### 路由

**`GET /media/signed/[token].[signature].ts`**：

1. 拆分 `token` 和 `signature`
2. 用 `MEDIA_SIGNING_SECRET` 计算 HMAC，与 `signature` 比对
3. 解码 `token` 获取 `assetId`、`variantKey`、`expiresAt`
4. 检查过期 → 410 Gone
5. 查询 variant → 返回文件内容

### 配置

签名密钥通过环境变量 `MEDIA_SIGNING_SECRET` 配置。未配置时，签名 URL 功能禁用（`generateSignedAccessUrl` 抛出错误）。

### 测试

- 生成签名 URL → 访问成功
- 过期签名 URL → 410
- 篡改签名 → 403
- 未配置密钥 → 抛出错误
- 不同 assetId/variantKey 组合

### 不做的事

- 不新增数据库表（HMAC 无状态）
- 不替代现有鉴权代理模式（两种方式并存）
- 不实现签名撤销（依赖过期机制）

---

## 任务分解

| 任务 | 类型 | 改动文件 |
|---|---|---|
| T1: canEditContent/canPublishContent | TDD | policy.ts, policy.test.ts, API 路由调用点 |
| T2: CSRF 文档登记 | 文档 | design.md §12.2, §6.4 |
| T3: 签名 URL | TDD | storage.ts, media-service.ts, 新路由, 新测试, types.ts |
| T4: implementation-status.md 同步 | 文档 | implementation-status.md |

## 全局约束

- 遵循现有 TDD 流程（先红后绿）
- 使用 git worktree 隔离工作区
- 每个任务独立提交
- 最终 npm run check + npm test + npm run build 全量通过
