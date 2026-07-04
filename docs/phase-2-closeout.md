# Phase 2 Closeout

Phase 2 的目标是把 Corvine 从“公开内容读取 + 基础后台能力”推进到一个可用的单管理员内容工作台。收口状态如下。

## 已完成能力

- 草稿和发布快照分离：`content_items` 保存当前草稿，`content_revisions` 保存发布快照，公开读取只使用 `published_revision_id`。
- 发布链路：支持发布、slug 变更重定向、公开标签快照、公开列表和详情缓存头。
- 内容编辑：`/admin/content/[id]/edit/` 使用 PlateJS React island 编辑正文，并支持 slug、标题、副标题、摘要、阅读时间、标签、分类、系列、地点等元数据保存。
- 内容工作台：`/admin/content/` 使用 React island 承载后台内容列表、搜索、状态筛选、类型筛选、统计摘要和操作入口。
- 内容操作入口：工作台串起创建、编辑、发布、归档、版本列表、导出、分享创建、公开页和知识树入口。
- 分享闭环：已发布内容可创建非公开分享，可在分享页查看和撤销。
- 导出契约：已发布版本可导出离线资产包，草稿不会导出。
- 知识库树：支持 folder/article 节点的创建、读取、更新、移动和删除约束。
- 后台边界：管理页和管理 API 使用管理员会话和 private cache headers。

## 收口页面

- `/admin/content/`：后台内容工作台 React shell。
- `/admin/content/[id]/edit/`：受保护 Plate 编辑页。
- `/admin/content/[id]/revisions/`：发布版本列表。
- `/admin/content/[id]/shares/`：分享列表与撤销。

## 收口 API

- `POST /api/admin/content`：按类型创建默认草稿。
- `PATCH /api/admin/content/[id]`：更新草稿正文和完整元数据。
- `POST /api/admin/content/[id]/publish`：发布内容并生成 revision。
- `POST /api/admin/content/[id]/archive`：归档公开内容。
- `GET /api/admin/content/[id]/export`：导出已发布内容资产包。
- `POST /admin/content/[id]/shares/`：创建分享入口。
- `POST /api/admin/shares/[id]/revoke`：撤销分享。
- `/api/admin/knowledge/tree`：知识树 CRUD。

## 测试覆盖

- `content-service.test.ts` 覆盖草稿、发布 revision、slug redirect、公开标签快照、归档和完整元数据更新。
- `admin-content-api.test.ts` 覆盖后台内容列表、创建、归档。
- `admin-workbench.test.ts` 覆盖工作台行模型、创建入口、统计摘要和筛选模型。
- `admin-editor.test.ts` 覆盖编辑器 payload 归一化。
- `share-service.test.ts` 与分享 API 测试覆盖分享创建、密码、过期、撤销和列表。
- `knowledge-tree-service.test.ts` 与知识树 API 测试覆盖知识节点关系模型。
- `export-service.test.ts` 与导出 API 测试覆盖离线资产包契约。

## 后续 Phase 3 候选

- 将后台从 React island 工作台升级为完整客户端路由 SPA。
- 增加媒体库、封面图和图片上传。
- 增加全文搜索、内部标签、AI 摘要和知识图谱分析。
- 增加编辑器自动保存、revision restore 和手动保存快照。
