# Implementation Status

## Current Status

### Implemented

- Media variant publish gate：上传生成的 image variants 默认 private；发布内容只公开正文引用的 media variant，归档会撤销引用 variant 并清理 public object。
- Unified media access policy：公开 media variant route 和后台 source preview proxy 都通过 `canAccessMedia` 判定；公开页面仍只读取 public variant，私有源文件预览继续走 admin-only 后端鉴权转发并使用 `private, no-store`，成功响应标记 `X-Corvine-Media-Access: admin-source-proxy`。
- Admin tag management closed loop：`tags` / `content_tags` 支持 public/internal 标签创建、搜索、编辑、删除影响预览和确认删除；后台 `/admin/tags/` 已接入 React SPA shell，可过滤标签并通过 `/api/admin/tags` 写入闭环保持 private admin cache。
- Admin React SPA shell：后台 `/admin/**` 现在由 `src/pages/admin/[...slug].astro` 统一校验管理员 session、设置 `private, no-store`，并挂载单个 React `AdminAppShell`；内容工作台、Plate 编辑器、媒体库、任务、审计、设置、标签、版本和分享设置通过 shell route model 与 `/api/admin/shell` 保持同一 SPA 路由边界。
- AI streaming writing：AI provider 支持 streaming contract，admin writing API 支持 `continue`、`translate` 和 SSE opt-in，usage/audit 仍完整记录。
- Portable Markdown rich blocks：table、Mermaid、math、internal link、custom JSON block 已进入 ContentBlock、Markdown/export、Plate round-trip 和 public renderer。
- Cloudflare compatibility smoke check：`npm run check:cloudflare-compat` 阻断公开/edge-candidate 源码中的 Node-only 运行时假设。
- Performance observability storage：`/api/rum` 可持久化匿名 Web Vitals 到 `rum_metrics`，并提供 path/time 聚合 service；`npm run lighthouse:local` 输出本地 Lighthouse 验收命令。
- RUM operations dashboard：匿名 RUM 指标继续写入 `rum_metrics`；后台新增 `/api/admin/performance/rum` 和 `/admin/performance/`，按 Core Web Vitals 阈值生成 ok/warning/critical 状态和退化提示。
- Phase 7 production hardening：生产配置诊断、通用 HTTP CDN purge provider、worker runtime、shared guard/rate-limit backend、audit operations、media restore apply、revision/autosave、AI safeguards、performance budget 和 operations runbook 已落地。
- Persistent site settings：后台 `/admin/settings/` 已从 runtime diagnostics 入口升级为持久化 settings 模型，提供 `canonicalizeSiteSettings` / `validateSiteSettings` / diagnostics，并通过 `/api/admin/settings` 管理站点名称、描述、主题模式、强调色和 RUM 开关记录。

### Foundation Only

- Lighthouse 仍是本地 helper 与文档化流程，仓库不内置 Lighthouse 依赖、CI 阈值执行器或历史报告归档。
- Shared guard/rate-limit backend 已有 memory 与 HTTP JSON KV 接口；托管 Redis/KV provider 适配和运维模板仍未内置。
- AI provider 管理仍以环境变量和代码配置为主，后台多 provider 管理界面未实现。
- 公开 mindmap / knowledge graph 是轻量展示，不包含真实图谱布局引擎。
- Markdown media package 已有 manifest 和路径规划；远端对象批量同步、断点续传和跨 bucket 复制仍依赖外部运维流程。

### Deferred

- 多用户/团队权限、评论系统、复杂 RBAC。
- 在线任意 MDX 组件编辑。
- Cloudflare Workers 全量迁移和完整 authenticated media proxy。
- 成本告警、AI provider 管理 UI、性能 dashboard、Lighthouse 自动化阈值流水线与历史报告。
- 批量版本搜索/筛选/恢复体验。
- 远端媒体对象批量同步、断点续传和跨 bucket 迁移编排。

## Phase 8 Progress

- Media variant publish gate：图片上传会生成 `thumb`、`grid`、`article` 变体，但默认保持 private；发布内容时仅将正文引用的 public media path 对应变体标记为可公开读取，归档仍会撤销引用变体并清理 public object。
- Durable tag model and admin management：新增 `tags` 与 `content_tags`，支持 public/internal tag 管理、内容分配、删除影响预览和后台可操作 UI/API；发布快照、public tag index 与公共内容读取会优先使用 durable public tag，未迁移内容继续兼容 `tagsJson`。
- Admin React SPA shell：后台 `/admin/**` 现在由 `src/pages/admin/[...slug].astro` 统一校验管理员 session、设置 `private, no-store`，并挂载单个 React `AdminAppShell`；内容工作台、Plate 编辑器、媒体库、任务、审计、设置、标签、版本和分享设置通过 shell route model 与 `/api/admin/shell` 保持同一 SPA 路由边界。
- AI streaming writing：AI provider 新增 `streamText` contract，admin writing API 支持 `continue`、`translate` 和 SSE opt-in；非流式 JSON 路径保持兼容，stream 完成后继续记录 usage 与 audit。
- Portable Markdown rich blocks：`ContentBlock` 覆盖 table、Mermaid、math、internal link 和 custom JSON block；Markdown/export、Plate round-trip 与 public renderer 均使用结构化安全输出，public HTML 跳过 custom payload。
- Cloudflare compatibility smoke check：新增 `npm run check:cloudflare-compat`，扫描公开/edge-candidate 源码中的 `bcrypt`、`node:sqlite`、公开 pages 直接 `fs` 和非媒体适配层 `sharp` 用法，作为 Cloudflare/edge 相邻部署前的轻量阻断检查。
- Performance observability storage：`/api/rum` 在 `CORVINE_RUM_ENABLED=true` 时持久化匿名 Web Vitals 指标到 `rum_metrics`，只保存 metric name/value/rating/path/metric id/created_at，并提供按 path/time 聚合的 service；`npm run lighthouse:local` 输出本地 Lighthouse 验收命令。

## Phase 4 Closeout Historical Snapshot

Phase 4 的目标是把缓存失效、安全边界和后台写路径从 foundation 推进到可运行安全闭环。本阶段保持 KISS/YAGNI：优先把高风险路径纳入一致的服务、任务、测试和审计模型；外部 CDN、Redis/KV、多实例协调和完整后台诊断 UI 留给后续阶段。

## Done

- Cache purge worker：`cache_purge` job 现在可以 claim、lease、retry、complete，并通过 `CacheInvalidator` 执行 path/tag purge。
- Cache invalidation lifecycle：`cache_invalidation_events` 支持 `pending -> processing -> done/failed` 状态流，job 与 event 状态可对齐。
- Archive visibility invalidation：归档会覆盖详情页、列表、RSS、sitemap、search、内容 tag 和 active share tag；归档内容的 active share access 会被阻断。
- Content update guard fast index：SQL guard 仍是事实源，热路径增加进程内短 TTL index，并在公开详情页和分享页优先查询。
- Private media boundaries：公开媒体 route 只读取 public variants；source route 需要 admin session；内容归档会标记引用的公开 variant 为不可公开并登记媒体 cache invalidation。
- Public content sanitization：公开 HTML 和 Markdown 输出拒绝 `javascript:`、后台 source URL、未知 raw html block 和不安全 image/link URL。
- Same-origin admin writes：所有 admin `POST/PATCH/DELETE` API 统一校验 `Origin` 或 `Sec-Fetch-Site`，跨站写请求返回 `403`。
- Admin rate limiting foundation：登录失败和 bootstrap 写入口加入进程内 limiter，超限返回 `429` 和 `Retry-After`。
- Audit logs：新增 `audit_logs` 表和 service，记录 login success/failure、publish/archive、share create/revoke、media upload、content export 和 site export。

## Foundation Only

- Phase 7 已接入通用 HTTP CDN provider；provider-specific SDK 与托管配置模板仍留给后续。
- Fast guard index 是进程内实现，适合单实例和本地开发；多实例部署仍依赖 SQL fallback。
- Rate limiter 是进程内固定窗口实现，适合基础防护；Vercel 多实例或边缘环境需要替换为 Redis/KV 等共享 backend。
- Private media revoke 当前标记 public variant 不可公开，并触发 cache invalidation；对象删除和生命周期清理由后续媒体清理任务承担。
- Sanitization 当前覆盖 public renderer 与 Markdown serializer 的基础白名单；未来可加入更完整的 rich text policy 和导入净化流程。
- Phase 7 已提供 audit 查询、筛选和导出；安全事件告警仍留给后续。

## Deferred

- Provider-specific CDN SDK 适配。
- Redis/KV backed guard index 和 rate limiter。
- 未引用媒体清理任务和对象存储生命周期策略。
- 安全事件告警。

## Phase 5 Done

- `content_analysis` 数据模型和 service：支持 `summary`、`mindmap`、`knowledge_graph`，按内容 hash 复用结果并识别 stale。
- AI provider adapter：新增 `generateText`、`generateJson`、OpenAI-compatible fetch provider 和 `FakeAiProvider`。
- AI usage tracking：新增 `ai_usage_logs`，成功调用记录 token，缺失 usage 归零，并可关联 audit log。
- Content analysis worker：claim `content_analysis_generate` job，调用 provider 生成结构化结果，写入 analysis，支持 retry/fail，并跳过 stale payload。
- Admin content analysis API：后台 GET 返回 analysis freshness，POST enqueue generation job，包含 admin session、same-origin guard 和 audit。
- Admin AI writing API：提供写作 action 白名单、输入长度限制、fake provider fallback、usage 和 audit。
- Admin AI panel foundation：编辑器新增 AI 动作入口、建议复制/应用、analysis 状态和生成按钮。
- Public content insights：公开详情页只展示 fresh generated analysis，stale、private、draft 不展示，并提供轻量 SVG/React island。
- Admin AI observability：新增 jobs、audit、AI usage API，admin only、private cache headers、最近记录、稳定排序和基础过滤。

## Phase 5 Foundation Only

- AI provider 管理仍是代码和环境变量级别，后台多 provider 管理 UI 未实现。
- 公开 mindmap / knowledge graph 是轻量 SVG 展示，不包含真实图谱布局引擎。
- AI editor integration 以建议复制/应用和摘要替换为主，尚未做逐字符写入 Plate 文档的复杂协作体验。
- Usage observability 提供最近记录和基础过滤 API，没有成本告警、配额策略或完整可视化仪表盘。

## Phase 5 Deferred

- 真实图谱布局引擎。
- 更深的 Plate 文档协作式 AI 写入体验。
- 多 provider 管理 UI。
- 成本告警和配额策略。

## Phase 6 Done

- Stable JSON backup：`exportSiteBackup` 输出 `schemaVersion`、`exportedAt`、`rowCounts` 和稳定排序的内容资产表，包括 content items、revisions、redirects、shares、knowledge nodes、media assets、media variants、content analysis 和 public tag index；share password hash 会被移除，session、password、secret、token 等运行时敏感数据不进入备份。
- Full Markdown export package：Markdown 离线包覆盖 draft、private、public 和 unlisted 等可迁移内容，每篇包含 id、type、slug、title、status、visibility、listed、revision、tags、createdAt、updatedAt、publishedAt frontmatter，并将媒体引用重写为稳定相对路径。
- Media package manifest：Markdown 包包含 `media/manifest.json` 和 `attachments/` 路径规划，manifest 记录 asset、variant、source object key、hash 和 attachment path，作为后续导入的媒体事实源。
- Hardened export API：后台导出 API 需要 admin session 和 same-origin guard，响应使用 `private, no-store`，支持 JSON backup、Markdown package 和单篇导出，并写入 export type、content count、media count 审计信息。
- Content import dry-run：JSON backup 导入会先生成稳定 dry-run plan，不写数据库；会检查 schemaVersion、重复 id、id/slug 冲突、revision 缺失和 content body 缺失，并输出 create/update/skip/conflict 计数与逐项原因。
- Media import conflict dry-run：媒体导入以 manifest 为准；同 object key 且同 hash 复用，object key 相同但 hash 不同报告 conflict 并规划新的 asset/object key，禁止覆盖现有媒体，同时输出 Markdown 媒体引用重写计划。
- Local restore rehearsal：新增 `npm run restore:backup`，默认只 dry-run；在无 conflict 且显式 `--apply --yes` 时写入本地 file database，并通过本地环境保护避免误写生产。
- Revision restore：后台 service/API 支持从旧 revision 恢复到当前草稿，恢复前创建 `reason='restore'` 的当前草稿快照，且不会修改 `published_revision_id`；API 具备 admin、same-origin 和 audit guard。
- Public performance guards：公开内容页构建检查禁止引入 admin、Plate、editor 后台入口；媒体图片输出保留尺寸信息并为变体生成 `srcset`/`sizes`，避免首屏无意变重和 CLS 风险。

## Phase 6 Foundation Only

- Markdown package 规划 `attachments/` 路径并重写引用，当前导出契约以 manifest 和路径计划为准，不打包远端对象二进制。
- 远端对象到远端对象的批量同步、断点续传和跨 bucket 复制仍由外部运维流程承担。

## Phase 6 Deferred

- 批量版本搜索、筛选和批量恢复体验。
- 远端媒体对象批量同步的失败重试编排。

## Phase 7 Done

- Production runtime diagnostics：生产模式必须显式配置 `TURSO_DATABASE_URL`；运行时配置诊断会报告数据库、管理员 bootstrap、媒体 storage 和 S3/R2 变量的结构化 issue；`GET /api/admin/diagnostics` 提供 admin only、private/no-store 的 DB/media/cache/job 基础状态。
- Configurable CDN purge provider：cache invalidator 保留 noop fallback，并新增通用 HTTP purge provider；path/tag purge 支持超时、非 2xx 和网络失败分类，错误进入 cache event 与 job `last_error`，由 worker retry/backoff 处理。
- Job worker runtime：新增 worker runtime 和 `npm run worker`，支持 single-run 与 daemon，具备 claim、lease、execute、retry、terminal failed、expired lease takeover 和 graceful shutdown；admin jobs API 返回 running/failed/lease 诊断。
- Shared guard and rate limit backend：content update guard index 与 admin rate limiter 抽象为 shared backend，默认 memory，支持 HTTP JSON KV backend；backend 写入失败时管理员写保护 fail-closed。
- Audit log operations：admin audit API 支持 action、target、actor、entity、时间范围、分页、CSV/JSON 导出和 metadata 脱敏；retention service 支持 dry-run/apply，并只清理过期低价值登录成功日志。
- Real media variant pipeline：图片上传通过 `sharp` 生成 `thumb`、`grid`、`article` WebP variants，记录 width/height/format/byteSize；非图片跳过 resize；归档内容会 revoke 并清理引用的 public variant object。
- Media object restore apply：media restore 以 `media/manifest.json` 为事实源，从本地 `attachments/` 复制对象到 local/S3 storage；同 key 同 hash 复用，同 key 不同 hash 禁止覆盖，apply 前必须 dry-run 无 conflict。
- Revision history and autosave：后台编辑页展示 revision list 并提供 restore action；autosave 会创建 `reason='autosave'` revision，保留最近 N 个 autosave，不删除 publish/manual/restore revision，且不污染 published revision。
- AI operations safeguards：admin AI status API 不回显 secret；usage 支持时间范围聚合；`CORVINE_AI_DAILY_TOKEN_BUDGET` 超限后拒绝新 AI 写作请求；生产环境未配置 provider 时不会使用 fake fallback。
- Production performance budgets：新增 build 后公开 bundle budget 脚本；公开 chunk 禁止 admin/editor/Plate 引用；新增默认关闭的匿名 RUM endpoint；部署文档记录 Lighthouse 本地验收和 CI 使用方式。
- Production operations runbook：新增 `docs/operations.md`，集中记录 CDN、worker、shared backend、media pipeline、audit retention、AI quota、performance budget、RUM 和恢复演练步骤。

## Phase 7 Foundation Only

- RUM endpoint 当前已有 env 开关、匿名 payload 校验、持久化和 path/time 聚合 service；后台 dashboard 与告警仍未实现。
- Lighthouse 目前有本地 helper 和 CI 接入说明，仓库未引入 Lighthouse 依赖或托管报表。
- `performance:budget` 是构建产物脚本级预算检查，没有后台 dashboard 或历史趋势存储。

## Phase 7 Deferred

- 后台性能仪表盘、告警和长期报表。
- Lighthouse 自动化阈值流水线和历史报告归档。
- 远端媒体对象批量同步、断点续传和跨 bucket 迁移编排。

## Verification

Phase 8 收口要求最终提交前以及合并回 `main` 后运行：

- `npm test`
- `npm run check`
- `npm run build`
- `npm run performance:budget`
- `index_repository`

最近一次 Phase 8 验证记录在 `docs: reconcile design alignment status` 提交及最终 merge 后的命令输出中。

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

## 剩余偏差修复（2026-07-07）

针对 design.md vs 实现的最后 3 项偏差完成修复：

- §7.3 canEditContent / canPublishContent 守卫函数：抽取为 policy.ts 纯策略函数，
  4 个 API 路由调用点已接入（[id].ts, publish.ts, archive.ts, restore.ts）
- §12.2 CSRF 保护：登记为有意取舍（Origin + Sec-Fetch-Site 校验替代 CSRF token），
  design.md §12.2 添加实现说明，§6.4 取舍表新增行
- §13.1 私有媒体签名 URL：实现 HMAC 签名 URL（generateSignedAccessUrl +
  verifySignedAccessToken），新增 /media/signed/[token].[signature] 路由

验证: npm run check 0 errors; npm test 290/291 (唯一失败为既有 #15);
npm run build 通过。
