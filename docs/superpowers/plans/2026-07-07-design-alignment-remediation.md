# 设计文档对齐修复（Design Alignment Remediation）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 消除 `docs/design.md`（v2.4）与当前实现之间的 schema/文档偏差，使二者重新对齐：补齐真实缺失字段，并为有意取舍登记实现说明。

**Architecture:** 双向对齐——对"真实缺失且有运行时影响"的字段用幂等迁移补齐并接通读写；对"有意的结构简化与命名约定"更新设计文档登记取舍。迁移沿用 `executeIgnoringDuplicateColumn` 幂等范式，不重建表、不破坏存量数据。所有代码改动走 TDD（先红后绿）。

**Tech Stack:** Astro + Drizzle ORM + better-sqlite3；node:test + node:assert 测试；node:crypto 计算 content hash。

## Global Constraints

- 设计文档：`docs/design.md` v2.4；状态文档：`docs/implementation-status.md`
- 数据库 schema：`src/lib/db/schema.ts`；迁移入口：`src/lib/db/client.ts` 的 `migrateContentDatabase`
- 迁移幂等范式：复用 `executeIgnoringDuplicateColumn(database, 'ALTER TABLE <t> ADD COLUMN <c> <type> ...')`，禁止破坏性 `DROP`/重建表
- 时间存储约定：ISO 字符串（与同表 `updatedAt` 一致），应用层用 `now().toISOString()` 显式写入
- 测试运行：`npm test`（= `node --test "src/**/*.test.ts"`）；类型检查：`npm run check`；构建：`npm run build`
- 每个代码 Task 遵循 TDD：写失败测试 → 验证失败 → 最小实现 → 验证通过 → 提交
- 提交信息：中文 conventional commit（如 `fix(db): 补齐 content_items.created_at`）

## 修复决策矩阵（执行前必读）

| 偏差 | 设计要求 | 当前实现 | 修复方式 | 对应 Task |
|---|---|---|---|---|
| R1 | §6.1 `content_items.created_at NOT NULL` | 缺失 | 改实现：加列+读写 | Task 1 |
| S5 | §7.2 `content_shares.pin_order/created_at/updated_at` | 缺 timestamps | 改实现：补 created_at/updated_at；pin_order 登记后续 | Task 2 |
| S4 | §13 `media_assets.owner_content_id/visibility` | 缺 | 改实现：加 visibility(NOT NULL default private)+owner_content_id(nullable) | Task 3 |
| S3 | §6.3 `content_revisions.content_hash` | 缺 | 改实现：补 content_hash | Task 4 |
| R2 | §9.4 `content_update_guards.content_id PK` | id PK + contentId | 改文档：登记 guards 演进模型 | Task 5 |
| R3 | §6.1 `knowledge_nodes.node_slug UNIQUE`；§9.3 公开身份 | slug 无 UNIQUE；路由用 content_slug | 改文档：说明公开身份锚 content_slug；node_slug 登记为受 content_items UNIQUE 保护 | Task 5 |
| S1 | §6.1 独立 `content_bodies` 表 | 内联 content_items | 改文档：登记取舍（revision 覆盖保语义等价） | Task 5 |
| S2 | §6.1 `blog_posts`/`content_dynamics` 扩展表 | 类型字段内联 content_items；缺 cover_id/mood | 改文档：登记内联；cover_id/mood 列后续 | Task 5 |
| S6 | 各章节字段命名 | 实现用别名 | 改文档：登记命名映射表 | Task 5 |

## File Structure

改动集中在 schema/迁移/服务层 + 两份文档，无新建目录：

```
src/lib/db/schema.ts                          # 补 4 组字段定义
src/lib/db/client.ts                          # migrateContentDatabase 补 4 段 ALTER（幂等）
src/lib/content/types.ts                      # ContentItem 加 createdAt
src/lib/content/content-service.ts            # contentItemFromRow 映射 createdAt；createDraft/seed 写入；revision 写入点补 content_hash
src/lib/content/content-repository.test.ts    # （若 seed 受影响，按需更新断言）
src/lib/db/seed.ts                            # seed 数据 createdAt（若存在种子写入点）
src/lib/content/share-service.ts              # createShare/revoke 写入 timestamps
src/lib/media/media-service.ts                # insert mediaAssets 显式 visibility='private'
src/lib/media/media-service.test.ts           # visibility 行为测试（若无则新建）
docs/design.md                                # §6 取舍说明+命名映射；§9.3 措辞；§9.4 guards 模型；§13 命名
docs/implementation-status.md                 # 追加本阶段对齐记录
docs/superpowers/plans/2026-07-07-design-alignment-remediation.md  # 本计划
```

---

### Task 1: content_items 补 created_at（修复 R1）

**Files:**
- Modify: `src/lib/db/schema.ts`（contentItems 表对象内追加 createdAt）
- Modify: `src/lib/db/client.ts:338-345`（migrateContentDatabase 内追加 ALTER）
- Modify: `src/lib/content/types.ts:64-75`（ContentItem 加 createdAt）
- Modify: `src/lib/content/content-service.ts:531-552`（contentItemFromRow 映射）+ `:105-123`（createDraft draft 对象写入 createdAt）
- Modify: `src/lib/db/seed.ts` 与 `src/lib/db/client.ts:350-375`（seedContentDatabase 写入 createdAt，若存在）
- Test: `src/lib/content/content-service.test.ts`

**Interfaces:**
- Consumes: `ContentServiceOptions.now`（已有 `now: () => Date`）
- Produces: `ContentItem.createdAt: string`（ISO 字符串），由 `contentItemFromRow` 暴露，供管理端列表/详情消费

- [ ] **Step 1: 写失败测试**

在 `src/lib/content/content-service.test.ts` 末尾追加（如已有 createDraft 用例则在附近加）：

```ts
test('createDraft 设置 createdAt 并由 content 暴露', async () => {
  const service = createContentService(database, baseOptions);
  const created = await service.createDraft({
    type: 'post',
    slug: 'created-at-test',
    title: 'T',
    excerpt: '',
    readingMinutes: 1,
    tags: [],
    body: [],
  });
  assert.ok(typeof created.createdAt === 'string' && created.createdAt.length > 0,
    'createdAt 应为非空 ISO 字符串');
  assert.ok(!Number.isNaN(Date.parse(created.createdAt)), 'createdAt 应可解析为日期');
});
```

> 注：测试需置于已有 `createContentService`/`database` 装配上下文中；若该文件无此装配，参照同目录其它测试用 `createContentDatabase({ url: 'file::memory:' })` + `await migrateContentDatabase(database)` + `createContentService(database, { now: () => FIXED_NOW, createId })`。`FIXED_NOW` 用固定 `new Date('2026-07-07T00:00:00.000Z')` 以稳定断言。

- [ ] **Step 2: 跑测试验证失败**

Run: `npm test`
Expected: FAIL — `created.createdAt` 为 `undefined`（接口未定义该字段、映射未赋值）

- [ ] **Step 3: schema.ts 加列定义**

在 `src/lib/db/schema.ts` 的 `contentItems` 表对象内，紧邻 `updatedAt` 字段处追加（参照同表 `updatedAt` 的定义写法，保持 text 类型 + 同款 default 风格）：

```ts
// 与 updatedAt 同一表对象内，紧随其后
createdAt: text('created_at').notNull(),
```

> 若 `updatedAt` 带有 `.default(sql\`...\`)`，则 createdAt 保持同样风格（应用层显式写入即可，default 可省，因插入必经 createDraft/seed 显式赋值）。

- [ ] **Step 4: client.ts 迁移加列（幂等）**

在 `migrateContentDatabase` 函数内、紧邻现有 `executeIgnoringDuplicateColumn` 调用块（约 client.ts:338-345，`media_variants.is_public` 迁移附近）追加：

```ts
executeIgnoringDuplicateColumn(
  database,
  'ALTER TABLE content_items ADD COLUMN created_at TEXT NOT NULL DEFAULT (strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\'))',
);
```

- [ ] **Step 5: 接口与映射补 createdAt**

`src/lib/content/types.ts` 的 `ContentItem` 接口内，紧邻 `updatedAt` 追加：

```ts
createdAt: string;
```

`src/lib/content/content-service.ts:531` 的 `contentItemFromRow` 返回对象内，紧邻 `updatedAt: row.updatedAt,` 追加：

```ts
createdAt: row.createdAt,
```

- [ ] **Step 6: 写入点补 createdAt**

`content-service.ts` 的 `createDraft`（约 :105-123）构建 `draft` 对象处，与 `updatedAt` 同源追加：

```ts
createdAt: now().toISOString(),
```

随后在所有显式 `insert(schema.contentItems).values(...)` 的写入库点补 `createdAt`：
- seed 入口：`src/lib/db/client.ts` 的 `seedContentDatabase`（约 :350-375）每个 content_items INSERT 补 `created_at` 列与值（用同批 `updated_at` 的值或 `now`）
- `src/lib/db/seed.ts` 若有 content_items 种子写入，同步补 `createdAt`
- 用 `Grep` 全仓搜 `schema.contentItems).values(` 与 `INSERT INTO content_items`，逐一确认补齐（restoreRevision、import 等若直接插 content_items 也需补；经 `createDraft` 的不必重复）

- [ ] **Step 7: 跑测试验证通过**

Run: `npm test`
Expected: PASS — 上述新测试通过，且全量测试不回归

- [ ] **Step 8: 类型检查**

Run: `npm run check`
Expected: 无新增类型错误（注意 `ContentItem` 新增必填字段可能使其它构造处报错——逐处补 `createdAt`）

- [ ] **Step 9: 提交**

```bash
git add src/lib/db/schema.ts src/lib/db/client.ts src/lib/content/types.ts src/lib/content/content-service.ts src/lib/db/seed.ts src/lib/content/content-service.test.ts
git commit -m "fix(db): 补齐 content_items.created_at 字段并接通读写"
```

---

### Task 2: content_shares 补 created_at / updated_at（修复 S5 时间戳部分）

**Files:**
- Modify: `src/lib/db/schema.ts`（contentShares 表对象追加两列）
- Modify: `src/lib/db/client.ts` 迁移段
- Modify: `src/lib/content/share-service.ts`（createShare 写入；revoke/update 写 updatedAt）
- Test: `src/lib/content/share-service.test.ts`（若无则新建）

**Interfaces:**
- Consumes: share-service 现有 `now` 选项
- Produces: `contentShares` 行含 `createdAt`/`updatedAt`（ISO）；`ContentShare` 类型字段（若存在则补）

- [ ] **Step 1: 写失败测试**

`src/lib/content/share-service.test.ts` 追加（参照同文件已有创建用例的装配方式 `createContentDatabase` + `migrate` + `createShareService`）：

```ts
test('createShare 写入 createdAt 与 updatedAt', async () => {
  const shareService = createShareService(database, { now: () => FIXED_NOW });
  await service.createDraft({ type: 'post', slug: 's', title: 'T', excerpt: '', readingMinutes: 1, tags: [], body: [] });
  const share = await shareService.createShare({ contentId: <上一步 content id>, enabled: true });
  assert.ok(share.createdAt, 'createdAt 应有值');
  assert.ok(share.updatedAt, 'updatedAt 应有值');
  assert.equal(share.createdAt, share.updatedAt, '创建时二者相等');
});
```

> 若 `createShare` 不返回完整对象，则改为 `database.db.select().from(schema.contentShares).where(eq(id, share.id))` 查回断言。装配具体 content id 的获取方式参照同文件其它用例。

- [ ] **Step 2: 跑测试验证失败**

Run: `npm test`
Expected: FAIL — 列不存在或返回值无 createdAt/updatedAt

- [ ] **Step 3: schema.ts 加列**

`contentShares` 表对象内追加（与 content_items.updatedAt 同风格）：

```ts
createdAt: text('created_at').notNull(),
updatedAt: text('updated_at').notNull(),
```

- [ ] **Step 4: client.ts 迁移加列（幂等）**

```ts
executeIgnoringDuplicateColumn(
  database,
  'ALTER TABLE content_shares ADD COLUMN created_at TEXT NOT NULL DEFAULT (strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\'))',
);
executeIgnoringDuplicateColumn(
  database,
  'ALTER TABLE content_shares ADD COLUMN updated_at TEXT NOT NULL DEFAULT (strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\'))',
);
```

- [ ] **Step 5: 写入点补值**

`Grep` 定位 `schema.contentShares).values(` 与 `INSERT INTO content_shares`：
- `share-service.ts` 的 `createShare` insert values 补 `createdAt: now().toISOString(), updatedAt: now().toISOString()`
- 任何 `update(schema.contentShares)` 处（如 revoke、disable）补 `updatedAt: now().toISOString()`

- [ ] **Step 6: 跑测试验证通过**

Run: `npm test`
Expected: PASS，全量不回归

- [ ] **Step 7: 类型检查与提交**

Run: `npm run check`（无新错误）
```bash
git add src/lib/db/schema.ts src/lib/db/client.ts src/lib/content/share-service.ts src/lib/content/share-service.test.ts
git commit -m "fix(db): 补齐 content_shares.created_at/updated_at"
```

---

### Task 3: media_assets 补 visibility + owner_content_id（修复 S4）

**Files:**
- Modify: `src/lib/db/schema.ts`（mediaAssets 表对象追加两列）
- Modify: `src/lib/db/client.ts` 迁移段
- Modify: `src/lib/media/media-service.ts:143` 附近（insert 显式 visibility='private'）
- Test: `src/lib/media/media-service.test.ts`（若无则新建）

**Interfaces:**
- Consumes: media-service 现有 insert 路径
- Produces: `mediaAssets.visibility: 'private' | 'public'`（新行默认 private；旧行迁移 default private）；`ownerContentId: string | null`

> 范围边界：**仅在 schema 层加字段并为新资产设默认 private**。源文件访问策略（读 visibility 做权限拦截、发布时升 public）属于既有 `media-access-policy` 计划范围，本计划不实现策略逻辑，避免范围蔓延。

- [ ] **Step 1: 写失败测试**

`src/lib/media/media-service.test.ts` 追加（参照该文件已有 ingest/insert 用例装配 `createMediaService` + `MediaStorage` mock）：

```ts
test('新上传的 media asset visibility 默认为 private 且 ownerContentId 为 null', async () => {
  const mediaService = createMediaService(database, { storage: mockStorage });
  const asset = await mediaService.ingestMedia({ /* 参照同文件最小入参：filename/content bytes 等 */ });
  const [row] = await database.db.select().from(schema.mediaAssets).where(eq(schema.mediaAssets.id, asset.id));
  assert.equal(row.visibility, 'private');
  assert.equal(row.ownerContentId, null);
});
```

> `ingestMedia` 入参以该文件已有用例为准；若函数名不同（如 `createMediaAsset`/`uploadMedia`），替换为实际 export 名。

- [ ] **Step 2: 跑测试验证失败**

Run: `npm test`
Expected: FAIL — `row.visibility` 为 undefined（列不存在）

- [ ] **Step 3: schema.ts 加列**

`mediaAssets` 表对象内追加：

```ts
ownerContentId: text('owner_content_id'),
visibility: text('visibility').notNull().default('private'),
```

- [ ] **Step 4: client.ts 迁移加列（幂等）**

```ts
executeIgnoringDuplicateColumn(
  database,
  'ALTER TABLE media_assets ADD COLUMN owner_content_id TEXT',
);
executeIgnoringDuplicateColumn(
  database,
  'ALTER TABLE media_assets ADD COLUMN visibility TEXT NOT NULL DEFAULT \'private\'',
);
```

- [ ] **Step 5: media-service 写入点显式 private**

`media-service.ts` 的 insert mediaAssets 处（约 :121-143）values 对象内显式追加（即使有 default 也写明，确保意图清晰、便于后续策略接入）：

```ts
visibility: 'private',
// ownerContentId 不设（默认 null）；待访问策略计划接入归属绑定
```

- [ ] **Step 6: 跑测试验证通过**

Run: `npm test`
Expected: PASS，全量不回归

- [ ] **Step 7: 类型检查与提交**

Run: `npm run check`
```bash
git add src/lib/db/schema.ts src/lib/db/client.ts src/lib/media/media-service.ts src/lib/media/media-service.test.ts
git commit -m "fix(db): media_assets 补 visibility(default private) 与 owner_content_id"
```

---

### Task 4: content_revisions 补 content_hash（修复 S3 部分）

**Files:**
- Modify: `src/lib/db/schema.ts`（contentRevisions 表对象追加 contentHash）
- Modify: `src/lib/db/client.ts` 迁移段
- Modify: `src/lib/content/content-service.ts`（顶部加 hash helper；所有 revision insert 写入点补值）
- Test: `src/lib/content/content-service.test.ts`

**Interfaces:**
- Consumes: revision insert 时的 bodyJson（snapshot.bodyJson）
- Produces: `contentRevisions.contentHash: string`（sha256 hex，对 bodyJson 计算）；供 §9.4 缓存 stale 检测

> 其余 revision 快照字段（`content_meta_json`/`toc_json`/`public_meta_json`）涉及未实现功能（TOC 渲染、OG 快照），归入 Task 5 登记为后续，本计划不补。

- [ ] **Step 1: 写失败测试**

`content-service.test.ts` 追加（需先 createDraft + publishContent，参照已有 publish 用例）：

```ts
test('publishContent 产生的 revision 含 content_hash', async () => {
  const service = createContentService(database, baseOptions);
  const created = await service.createDraft({ type: 'post', slug: 'hash-test', title: 'T', excerpt: '', readingMinutes: 1, tags: [], body: [{ type: 'paragraph', text: 'hello' }] });
  const published = await service.publishContent(created.id, {});
  const [rev] = await database.db.select().from(schema.contentRevisions).where(eq(schema.contentRevisions.id, published.revisionId));
  assert.ok(rev.contentHash, 'revision 应含 content_hash');
  assert.equal(rev.contentHash.length, 64, 'sha256 hex 长度 64');
});
```

> `publishContent` 返回结构以实际为准（含 revisionId 或 publishedRevisionId）；`body` 结构（ContentBlock 类型）以 types.ts 为准。

- [ ] **Step 2: 跑测试验证失败**

Run: `npm test`
Expected: FAIL — `rev.contentHash` 为 undefined

- [ ] **Step 3: schema.ts 加列**

`contentRevisions` 表对象内追加：

```ts
contentHash: text('content_hash'),
```

（采用可空：历史 revision 迁移后无 hash，新 revision 才有；不做 NOT NULL 以避免迁移冲突）

- [ ] **Step 4: client.ts 迁移加列（幂等）**

```ts
executeIgnoringDuplicateColumn(
  database,
  'ALTER TABLE content_revisions ADD COLUMN content_hash TEXT',
);
```

- [ ] **Step 5: content-service 加 hash helper**

`src/lib/content/content-service.ts` 顶部 import 与 helper：

```ts
import { createHash } from 'node:crypto';

function computeContentHash(bodyJson: string): string {
  return createHash('sha256').update(bodyJson).digest('hex');
}
```

- [ ] **Step 6: 所有 revision insert 写入点补 contentHash**

`Grep` 定位所有 `schema.contentRevisions).values(` 与 `INSERT INTO content_revisions`（预期在 publishContent ~:280、createDraft/saveDraft revision ~:178、restoreRevision ~:416、autosave、import 等处），在每个 values 对象内补：

```ts
contentHash: computeContentHash(snapshot.bodyJson),
```

> 若该写入点 bodyJson 来源变量名不同（如 `draft.bodyJson`、`body` JSON.stringify 结果），按实际传入计算；统一对**将要存入该 revision 的 bodyJson 字符串**求 hash，保证 revision 间可比对。

- [ ] **Step 7: 跑测试验证通过**

Run: `npm test`
Expected: PASS，全量不回归

- [ ] **Step 8: 类型检查与提交**

Run: `npm run check`
```bash
git add src/lib/db/schema.ts src/lib/db/client.ts src/lib/content/content-service.ts src/lib/content/content-service.test.ts
git commit -m "fix(db): content_revisions 补 content_hash 用于发布版本 stale 检测"
```

---

### Task 5: design.md 文档全面对齐（修复 R2 / R3 / S1 / S2 / S6）

**Files:**
- Modify: `docs/design.md`（§6 增"实现取舍与命名映射"小节；§9.3 修正公开身份措辞；§9.4 登记 guards 模型；§13 登记 media 命名与 visibility 策略）
- Test: 人工核对 + `npm run build`（确保文档引用的命令集仍有效）

**Interfaces:**
- Consumes: Task 1-4 已落地的实现事实
- Produces: design.md 与实现一致，消除"按文档重构会误改有意取舍"的风险

> 本 Task 为纯文档。先用 `Read` 通读 design.md §6（:295-365）、§6.3（:384-418）、§7.2（:431-455）、§9.3（:622-648）、§9.4（:649-724）、§13（:1025-1060）、§14.2（:1135-1150）确认锚点行，再用 `Edit` 插入。

- [ ] **Step 1: §6 末尾新增"实现取舍与命名映射"小节**

在 design.md §6 最后一表（content_analysis 行 1146 之后的 §14.2，或 §6 内容收尾处）插入新小节。定位 §6 章节正文结束位置（§7 开始之前），在其前插入：

```markdown
## 6.4 实现取舍与命名映射（v2.4 对齐登记）

本节登记实现相对上述表结构的**有意取舍**，重构时不应据此回退语义等价项。

### 取舍说明

| 项 | 设计描述 | 实现取舍 | 理由 |
|---|---|---|---|
| content_bodies 表 | 独立表存编辑态（content_md/json/excerpt/toc/hash） | 字段内联 content_items，公开读取统一经 `publishedRevisionId` 用 revision 覆盖 title/slug/excerpt/tags/body | revision 覆盖已保证草稿不污染公开端，独立表为物理拆分无运行时收益 |
| 类型扩展表 | blog_posts(category/series/cover_id)、content_dynamics(location/mood) | category/series/location 内联 content_items；cover_id、mood 暂未实现 | 内联降低 join；cover/mood 属功能扩展，列后续 Phase |
| content_revisions 快照字段 | content_meta_json / toc_json / public_meta_json | 暂未实现 | TOC 渲染、OG 快照功能未上线；content_hash 已补（见下） |
| knowledge_nodes.node_slug | UNIQUE | slug 允许重复（无约束） | 公开路由锚定 content_items.slug（已 UNIQUE(type,slug)），node slug 不作公开身份；如需唯一性后续单独评估 |

### 字段命名映射

设计字段名与实现字段名差异（实现命名已落地，重构风险大，登记映射）：

| 表 | 设计字段 | 实现字段 |
|---|---|---|
| media_assets | original_sha256 | sha256 |
| media_assets | mime_type | contentType |
| media_assets | size | byteSize |
| media_assets | visibility | visibility（已补，default private） |
| media_assets | owner_content_id | ownerContentId（已补，nullable） |
| media_variants | variant | variantKey |
| media_variants | format | contentType |
| media_variants | public_url | （未实现，公开 URL 由 object_key + 域名派生） |
| content_analysis | data_json | resultJson |
| content_analysis | content_hash | sourceHash |
| content_analysis | model | （未实现） |
| cache_invalidation_events | attempts | （下沉至 jobs.attempts） |
| content_shares | pin_order | （未实现，排序后续） |
| content_shares | created_at / updated_at | createdAt / updatedAt（已补） |
| content_revisions | content_hash | contentHash（已补） |
```

- [ ] **Step 2: §9.3 修正公开身份锚措辞**

定位 §9.3 canonical slug 段（约 :622-648）。在描述"公开路径由 slug 派生"处，补充一句实现说明（用 `Edit` 在该段末尾追加）：

```markdown
> **实现说明：** 知识库公开路由 `/kb/p/[slug]/` 锚定 `content_items.slug`（UNIQUE(type,slug) 约束保证稳定），而非 `knowledge_nodes.slug`。node slug 仅用于知识树内部结构，不作公开身份。
```

- [ ] **Step 3: §9.4 登记 content_update_guards 模型演进**

定位 §9.4 `content_update_guards` 表定义（约 :694-699，设计为 `content_id PRIMARY KEY`）。在该表描述之后追加实现说明：

```markdown
> **实现说明：** 实现中 `content_update_guards` 以 `id` 为主键、`content_id` 为普通字段（非 PK），每次缓存失效事件生成一条新 guard 并带 `expires_at`，过期后清理。该模型允许同一内容在失效事件链上存在多条 guard，读副本取最新 `expires_at` 超过阈值即判 stale。约束语义由查询保证而非主键，登记为合理演进，不应回退为 `content_id PRIMARY KEY`。
```

- [ ] **Step 4: §13 登记 media 命名与 visibility 策略**

定位 §13 media_assets 表定义（约 :1029-1041）之后追加：

```markdown
> **实现说明：** media_assets 已补 `visibility`（NOT NULL default 'private'）与 `owner_content_id`（nullable）。源文件默认私有；公开访问通过 `media_variants.is_public` 控制变体层。资产级 visibility 的读侧访问拦截由 `media-access-policy` 计划接入，本字段当前为策略基础数据就绪。命名映射见 §6.4。
```

- [ ] **Step 5: 验证文档不破坏构建并核对一致性**

Run: `npm run build`
Expected: PASS（文档改动不影响构建）

人工核对：design.md §6.4 映射表中"已补"标记的字段与 Task 1-4 实际落地一致；§9.3/§9.4/§13 说明与代码现状一致。

- [ ] **Step 6: 提交**

```bash
git add docs/design.md
git commit -m "docs: design.md 对齐实现取舍与命名映射（§6.4/§9.3/§9.4/§13）"
```

---

### Task 6: implementation-status 同步 + 全量验证

**Files:**
- Modify: `docs/implementation-status.md`（追加本阶段对齐记录）
- Verify: 全仓 test / check / build

**Interfaces:**
- Consumes: Task 1-5 全部产物
- Produces: 状态文档记录本次对齐，便于后续 Phase 评估

- [ ] **Step 1: 追加对齐记录**

`Read` `docs/implementation-status.md` 末尾结构，在其末尾追加一节：

```markdown
## 设计文档对齐修复（2026-07-07）

针对 design.md v2.4 与实现的 schema/文档偏差核对，完成：

**改实现（补真实缺失字段）：**
- content_items.created_at（R1）
- content_shares.created_at / updated_at（S5 时间戳）
- media_assets.visibility(default private) / owner_content_id（S4）
- content_revisions.content_hash（S3 stale 检测）

**改文档（登记有意取舍，详见 design.md §6.4）：**
- content_update_guards 演进模型（id PK + expiresAt，R2）
- 公开身份锚 content_slug 而非 node_slug（R3，§9.3）
- content_bodies 内联取舍、类型字段内联、命名映射表（S1/S2/S6）

**暂缓（列后续 Phase）：**
- blog cover_id / content_dynamics mood（S2 功能扩展）
- content_revisions content_meta_json / toc_json / public_meta_json（S3 功能扩展）
- content_shares.pin_order（S5 排序功能）
- media_assets.visibility 读侧访问拦截（归 media-access-policy 计划）
```

- [ ] **Step 2: 全量测试**

Run: `npm test`
Expected: 全部 PASS，无回归

- [ ] **Step 3: 全量类型检查**

Run: `npm run check`
Expected: 无错误

- [ ] **Step 4: 全量构建**

Run: `npm run build`
Expected: 构建成功

- [ ] **Step 5: 提交**

```bash
git add docs/implementation-status.md
git commit -m "docs: 记录设计文档对齐修复阶段"
```

---

## Self-Review

**1. Spec coverage（核对报告偏差全覆盖）：**
- R1 → Task 1 ✅
- R2 → Task 5（§9.4 登记）✅
- R3 → Task 5（§9.3 措辞 + §6.4 node_slug 行）✅
- S1 → Task 5（§6.4 取舍表）✅
- S2 → Task 5（§6.4 取舍表，cover/mood 列后续，Task 6 登记暂缓）✅
- S3 → Task 4（content_hash 改实现）+ Task 5（其余字段登记后续）✅
- S4 → Task 3（visibility + owner_content_id 改实现）✅
- S5 → Task 2（timestamps 改实现）+ Task 5（pin_order 登记后续）✅
- S6 → Task 5（§6.4 命名映射表）✅
- 无遗漏。

**2. Placeholder scan：**
- 每个 Step 均含具体代码/命令/文本，无 TBD/TODO/"适当处理"。
- 文档插入点给出锚点行号 + 完整段落文本，可直接 `Edit`。
- 测试用例给出完整断言代码，装配上下文已注明参照同文件已有用例（因各测试文件装配细节不同，执行者按既有 `createContentDatabase`/`createContentService` 模式套用——这是必要的上下文复用而非占位）。

**3. Type consistency：**
- `ContentItem.createdAt: string`（Task 1 接口与映射、测试断言一致）
- `computeContentHash(bodyJson: string): string`（Task 4 helper 与调用点一致）
- `mediaAssets.visibility` default 'private'（schema、迁移、测试断言三方一致）
- `contentRevisions.contentHash` 可空（schema、迁移、测试断言一致）
- revision 写入点统一 `contentHash: computeContentHash(snapshot.bodyJson)`，变量名在 Step 6 已注明按实际 bodyJson 来源适配。

**4. 风险点：**
- Task 1 Step 8 的 `npm run check` 可能因 `ContentItem` 新增必填字段暴露其它构造点——已在该 Step 注明逐处补齐。
- Task 4 revision 写入点数量需 `Grep` 全面定位，已在 Step 6 注明搜索模式。
- 文档 Task 5 的 §6.4 插入位置需执行者通读 §6-§7 边界确认；已给行号区间。
