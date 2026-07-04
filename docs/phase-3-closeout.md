# Phase 3 Closeout

Phase 3 的目标是把媒体、搜索、发布产物和基础导出补齐到可用闭环。本阶段保持 KISS/YAGNI：先完成数据边界、API、后台入口和可验证导出契约，不引入队列、CDN purge、真实图片裁切流水线或恢复导入器。

## 已完成能力

- 媒体数据模型：`media_assets` 保存私有源文件元数据，`media_variants` 保存公开变体元数据。
- 存储 adapter：本地文件系统 adapter 与 S3/R2 compatible adapter 均实现 `MediaStorage`。
- 媒体上传 API：管理员可通过 `/api/admin/media` 上传和列出媒体，私有源文件通过 `/api/admin/media/:id/source` 鉴权代理预览。
- 媒体库：`/admin/media/` 支持文件选择和拖拽上传、预览、媒体元数据与 Markdown 图片引用。
- 编辑器图片插入：内容编辑器支持选择或拖入图片，上传后追加为 image block。
- 公开变体与 `srcset` 底座：服务层可从私有 source 创建公开 variant，公开 route `/media/:assetId/:variantKey` 只读取 `media_variants`。
- 公开搜索索引：`/search.json` 只导出 public + listed 的发布快照，不泄漏草稿当前态。
- 后台搜索：`/api/admin/search` 需要管理员 session，可搜索草稿、私有和当前编辑态。
- RSS / sitemap：`/rss.xml` 与 `/sitemap.xml` 只读取公开可索引内容的发布快照。
- 导出：单篇发布快照导出继续可用；新增全量 site backup，包含 JSON 备份、Markdown 文件列表和媒体 manifest。

## 重要边界

- 私有 source object key 不出现在公开媒体 URL 中。
- 公开媒体 route 必须通过 `media_variants` 解析，不能直接读取 `media_assets.source_object_key`。
- 公开搜索、RSS 和 sitemap 均走 public repository，读取 `published_revision_id` 对应的发布快照。
- 后台搜索和 JSON 备份可以读取当前编辑态，但必须要求管理员 session。
- 图片变体目前是“复制 source 到 public variant key”的最小实现；真实 resize/format pipeline 留给后续。
- 全量导出目前覆盖 backup contract，不包含恢复导入 dry-run。

## 后续 Phase 4 候选

- CDN purge 和 cache invalidation events。
- 内容更新 guard，避免发布/撤回后旧缓存回填。
- 图片真实变体生成任务和异步 job 队列。
- 媒体删除、撤回公开变体、审计日志。
- JSON backup 恢复 dry-run 与冲突处理。
