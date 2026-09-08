# Production Operations Runbook

本文是 Corvine Phase 7 已实现生产能力的集中运维入口。这里不记录未实现的团队权限、评论系统、复杂 RBAC、在线任意 MDX 组件编辑、Cloudflare Workers 全量迁移或完整 authenticated media proxy。
当前实现范围以 [Implementation Status](./implementation-status.md#current-status) 为准。

## Preflight

生产发布前执行：

```bash
npm test
npm run check
npm run check:cloudflare-compat
npm run build
npm run performance:budget
```

生产运行时必须显式配置 `TURSO_DATABASE_URL`。本地开发仍允许默认 `file:./.data/corvine.sqlite`，避免误报。只读诊断入口为 `GET /api/admin/diagnostics`，需要 admin session，响应使用 `Cache-Control: private, no-store`。

## Docker Compose operations

Docker Compose 单机部署运行 `caddy`、`web` 和 `worker`，其中 Web 与 worker 共享 `corvine-data`
named volume。日常检查命令：

```bash
docker compose --env-file deploy/docker/corvine.env ps
docker compose --env-file deploy/docker/corvine.env logs -f web worker caddy
curl --fail https://corvine.example.com/health/live
curl --fail https://corvine.example.com/health/ready
```

发布新版本时使用同一环境文件执行 `docker compose --env-file deploy/docker/corvine.env up -d --build`。
域名和请求体上限属于构建期配置，变化后不能只重启容器。停止服务使用 `docker compose down` 并保留
named volume；不要在生产环境使用会删除数据卷的 `docker compose down -v`。

SQLite 和本地媒体模式只适用于单机单 Web 实例。多主机部署必须改用 Turso、S3/R2 和 shared
backend。备份仍以后台 JSON/Markdown 导出和媒体对象副本为准；named volume 快照只能作为额外保护。

## Cloudflare compatibility smoke check

Cloudflare/edge 相邻部署前运行：

```bash
npm run check:cloudflare-compat
```

该脚本是源码级 smoke check，不替代完整 Cloudflare Workers 构建或迁移。它会扫描公开/edge-candidate 路径，拒绝 `bcrypt`、`node:sqlite`、公开 `src/pages` route 直接 `fs` 访问，以及 `src/lib/media/image-variants.ts` 之外的直接 `sharp` 用法。

## CDN purge provider

未配置 CDN 时使用 noop fallback。通用 HTTP provider 使用：

- `CORVINE_CDN_PURGE_PROVIDER=http`
- `CORVINE_CDN_PURGE_URL`
- `CORVINE_CDN_PURGE_TOKEN`，可选
- `CORVINE_CDN_PURGE_TIMEOUT_MS`，可选

provider 会发送 path/tag purge payload。非 2xx、网络失败和超时会写入 cache event error 与 job `last_error`，由 job retry/backoff 继续处理。

## Worker daemon

后台 worker runtime 支持单次和 daemon：

```bash
npm run worker -- --once
npm run worker
```

当前注册 `cache_purge` worker。它会 claim eligible job、写入 lease、执行 purge、失败后按 backoff retry，超过最大次数进入 terminal failed。`GET /api/admin/jobs` 返回 `pending`、`leased`、`running`、`failed`、`retryable` 和 lease 诊断。

## Shared guard and rate limit backend

默认 memory backend 适合本地和单实例部署。多实例可配置 HTTP JSON KV backend：

- `CORVINE_SHARED_BACKEND=http`
- `CORVINE_SHARED_BACKEND_URL`
- `CORVINE_SHARED_BACKEND_TOKEN`，可选

shared guard index 是快速路径，数据库 guard 仍是事实源。rate limiter 写入 shared backend 失败时 fail-closed，管理员写保护不会被放宽。

## Media variant pipeline

图片上传后通过 `sharp` 生成 WebP variants：

- `thumb`
- `grid`
- `article`

每个 variant 记录 `contentType`、`byteSize`、`width` 和 `height`。非图片只保存 private source object，不进入 resize pipeline。归档已发布内容时，正文引用的 public variant 会被标记为 private，并在 local/S3 storage 支持时删除公开 object。

## Media object restore apply

media object restore apply 以 `media/manifest.json` 为事实源，从本地 `attachments/` 复制对象到当前 local/S3 media storage。

规则：

- apply 前重新 dry-run；存在 conflict 时拒绝写入。
- source attachment 校验 `sha256` 和 `byteSize`。
- variant attachment 校验 `byteSize`。
- 同 key 同 hash 复用。
- 同 key 不同 hash 禁止覆盖，需先处理 conflict。
- 缺失附件会报错且不写 metadata。

## Audit retention

`GET /api/admin/audit` 支持 action、target、actor、entity、时间范围、分页以及 CSV/JSON 导出。导出会递归脱敏 metadata 中的 password、secret、token、key 字段。

audit retention 当前由 `AuditLogService.applyRetention` 执行，支持 dry-run/apply。apply 只删除过期低价值 `auth.login.success` 记录，保留失败登录、内容变更和其他高价值审计记录。

## AI daily token budget

OpenAI-compatible provider 使用：

- `OPENAI_API_KEY`
- `OPENAI_MODEL`
- `OPENAI_BASE_URL`，可选

生产环境未配置 provider 时，`POST /api/admin/ai/write` 返回 `503`，不会使用 fake fallback。每日 token budget 使用：

- `CORVINE_AI_DAILY_TOKEN_BUDGET`

达到预算后新的后台 AI 写作请求返回 `429`。`GET /api/admin/ai/status` 不回显 secret；`GET /api/admin/ai/usage?from=...&to=...` 返回时间范围聚合。

## Performance budget

构建后运行：

```bash
npm run performance:budget
```

默认公开 JS budget 为 `80 KB`，可用 `CORVINE_PUBLIC_JS_BUDGET_KB` 或 `--max-public-js-kb` 覆盖。脚本只检查公开 chunk 命名模式匹配的客户端 JS，并拒绝这些 chunk 中出现 admin、editor 或 Plate 相关引用。

Lighthouse 本地演练：

```bash
npm run build
npm run preview
npm run lighthouse:local -- --url http://localhost:4321/
```

`lighthouse:local` 会校验 URL，并在本地未安装 Lighthouse 时打印可直接执行的 `npx lighthouse`
命令。在 preview URL 上检查公开首页、公开内容详情页和知识库详情页。CI 可复用同一构建产物执行 Lighthouse 阈值。

## RUM endpoint

RUM endpoint 默认关闭：

- `CORVINE_RUM_ENABLED=true`

开启后，公开页面可 `POST /api/rum` 发送匿名指标，并写入 `rum_metrics`。当前只保存 `name`、`value`、`rating`、`path`、`metric_id` 和 `created_at`，不保存 IP、user agent、session、actor、referrer 或 cookie。允许 `CLS`、`FCP`、`INP`、`LCP`、`TTFB`，并拒绝 `/admin/`、`/api/admin/`、query/hash 路径以及 email、user、session、token 等识别字段。

## Recovery rehearsal

恢复演练先在本地 file database 上进行。

JSON backup dry-run：

```bash
npm run restore:backup -- backup.json
```

带媒体 manifest dry-run：

```bash
npm run restore:backup -- backup.json --media-manifest media/manifest.json
```

本地内容 apply：

```bash
TURSO_DATABASE_URL=file:./data/content.sqlite npm run restore:backup -- backup.json --apply --yes
```

本地内容和媒体对象 apply：

```bash
TURSO_DATABASE_URL=file:./data/content.sqlite \
CORVINE_MEDIA_ROOT=./data/media \
npm run restore:backup -- backup.json \
  --media-manifest media/manifest.json \
  --attachments-root ./attachments \
  --apply --yes
```

验证本地恢复：

```bash
npm test
npm run check
npm run build
```

生产迁移注意事项：

- conflict 未清零前不要 apply。
- `--apply --yes` 受保护，只允许本地 `file:` database。
- JSON backup 不包含 session、password、secret、token，也不包含媒体二进制。
- 媒体对象迁移需要携带 Markdown package 的 `attachments/` 和 `media/manifest.json`。
- 本地验证公开页面、后台内容、媒体 variant 和导出后，再执行受控生产迁移。
