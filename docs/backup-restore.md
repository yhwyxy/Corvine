# Backup and Restore

本文记录 Corvine Phase 6 已实现的导出、导入 dry-run、本地恢复演练和版本恢复边界。这里描述的是当前真实能力，不包含媒体对象复制、生产库恢复或完整版本管理 UI。

## Export Shapes

后台导出接口都需要 admin session，并通过 same-origin guard。响应设置 `Cache-Control: private, no-store`，成功导出会写入 audit log，包含导出类型、内容数量和媒体数量。

- `GET /api/admin/export`：默认返回兼容响应，包含 `export.type = "site-backup"` 和 `siteBackup`。
- `GET /api/admin/export?format=json`：返回稳定 JSON backup。
- `GET /api/admin/export?format=markdown`：返回 Markdown 离线资产包结构。
- `GET /api/admin/content/[id]/export`：返回单篇内容导出。

## JSON Backup Contract

JSON backup 包含：

- `schemaVersion`
- `exportedAt`
- `rowCounts`
- `tables`

当前导出的内容资产表包括：

- `contentItems`
- `contentRevisions`
- `contentRedirects`
- `contentShares`
- `knowledgeNodes`
- `mediaAssets`
- `mediaVariants`
- `contentAnalysis`
- `publicTagIndex`

导出按稳定字段排序，便于 diff 和重复生成。运行时敏感数据不会导出：session、password、secret、token 等表或字段不进入 backup；`contentShares.passwordHash` 会被移除。

## Markdown Package

Markdown package 面向离线迁移，覆盖所有可迁移内容，不限于已公开内容。每篇 Markdown frontmatter 包含：

- `id`
- `type`
- `slug`
- `title`
- `status`
- `visibility`
- `listed`
- `revision`
- `tags`
- `createdAt`
- `updatedAt`
- `publishedAt`

包结构保持稳定：

```txt
manifest.json
backup/content.json
content/<type>/<slug>.md
media/manifest.json
attachments/...
```

Markdown 中的媒体引用会改写为相对 `attachments/...` 路径。`media/manifest.json` 是媒体导入的事实源，记录 asset、variant、source object key、hash 和 attachment path；不要从 Markdown 文件名反推媒体身份。

## Import Dry Run

JSON backup 导入先生成 dry-run plan，不写数据库。plan 输出 create/update/skip/conflict 计数和稳定排序的逐项原因。

dry-run 会检查：

- 不支持的 `schemaVersion`
- 重复 content id
- 现有 id 冲突
- type/slug 冲突
- revision 缺失
- content body 缺失
- 已存在且内容等价时 skip

## Media Conflict Dry Run

媒体导入以 `media/manifest.json` 为准：

- 同 `source_object_key` 且同 hash：reuse/skip。
- 同 `source_object_key` 但 hash 不同：报告 conflict，规划新的 asset/object key，禁止覆盖。
- manifest 缺少必要字段：dry-run 失败。
- Markdown 媒体引用重写计划按稳定顺序输出。

## Local Restore Rehearsal

恢复脚本默认 dry-run：

```bash
npm run restore:backup -- backup.json
```

显式 apply 只允许写入本地 file database：

```bash
TURSO_DATABASE_URL=file:./data/content.sqlite npm run restore:backup -- backup.json --apply --yes
```

保护规则：

- dry-run 不写数据库。
- apply 必须传 `--apply --yes`。
- apply 只允许 `TURSO_DATABASE_URL` 为 `file:` 的本地数据库。
- dry-run plan 存在 conflict 时禁止 apply。
- 内容、revision 和媒体 metadata 在一次 batch write 中写入；失败时不应留下部分恢复结果。
- 当前不复制媒体对象二进制，也不从远端 bucket 下载附件。

## Revision Restore

版本恢复 API：

```txt
POST /api/admin/content/[id]/revisions/[revisionId]/restore
```

行为边界：

- 需要 admin session。
- 需要 same-origin 请求。
- 恢复旧 revision 到当前草稿态 `content_items`。
- 恢复前创建 `reason = "restore"` 的当前草稿快照。
- 不修改 `published_revision_id`，公开页只有显式发布后才变化。
- 成功恢复写入 audit log。
