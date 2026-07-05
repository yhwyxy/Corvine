# Implementation Status

## Phase 4 Closeout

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

- `NoopCacheInvalidator` 还没有连接真实 CDN provider；当前提供接口、内存测试实现和 worker 执行闭环。
- Fast guard index 是进程内实现，适合单实例和本地开发；多实例部署仍依赖 SQL fallback。
- Rate limiter 是进程内固定窗口实现，适合基础防护；Vercel 多实例或边缘环境需要替换为 Redis/KV 等共享 backend。
- Private media revoke 当前标记 public variant 不可公开，并触发 cache invalidation；对象删除和生命周期清理由后续媒体清理任务承担。
- Sanitization 当前覆盖 public renderer 与 Markdown serializer 的基础白名单；未来可加入更完整的 rich text policy 和导入净化流程。
- Audit log 目前有写入与测试读取能力，尚未提供后台查询 UI、筛选和导出视图。

## Deferred

- 真实 CDN purge provider 接入和 provider-specific error 分类。
- Worker daemon / scheduler runtime，以及后台 job/event 诊断页面。
- Redis/KV backed guard index 和 rate limiter。
- 媒体真实 resize/format pipeline、公开 variant 删除任务和对象存储生命周期策略。
- 更完整的审计查询界面、保留策略和安全事件告警。
- autosave。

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
- AI editor integration 以建议复制/应用和摘要替换为主，没有做流式编辑器深度集成。
- Usage observability 提供最近记录和基础过滤 API，没有成本告警、配额策略或完整可视化仪表盘。

## Phase 5 Deferred

- 真实图谱布局引擎。
- 流式 AI 编辑器深度集成。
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

- Restore apply 只恢复数据库中的内容、版本和媒体 metadata；媒体对象二进制复制和跨 bucket 同步尚未实现。
- 媒体 manifest 导入目前是 dry-run/计划能力，不执行真实对象复制，也不会覆盖已有 object key。
- Revision restore 已提供 service 和 API，可被现有 revisions UI 调用；尚未新增完整的后台历史版本可视化管理界面。
- Markdown package 规划 `attachments/` 路径并重写引用，当前导出契约以 manifest 和路径计划为准，不打包远端对象二进制。
- 公开性能保护以测试和 build artifact 检查为主，尚未接入 Lighthouse CI 或真实 RUM 指标。

## Phase 6 Deferred

- 真实媒体对象迁移、跨存储复制和失败重试。
- 完整版本历史管理 UI、筛选和批量恢复体验。
- Lighthouse CI、bundle budget dashboard 和生产 RUM 监控。

## Verification

Phase 6 收口要求 Task 9 提交前以及最终合并回 `main` 后运行：

- `npm test`
- `npm run check`
- `npm run build`
- `index_repository`

最近一次 Phase 6 验证记录在 `docs: update phase 6 implementation status` 提交及最终 merge 后的命令输出中。
