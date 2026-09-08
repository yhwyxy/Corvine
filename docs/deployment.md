# Deployment

本文记录 Corvine 当前部署约束和 Phase 6 后的备份恢复注意事项。
集中运维步骤见 [Production Operations Runbook](./operations.md)。

## Runtime

项目使用 Astro Node adapter，要求 Node.js `>=22.12.0`。常用命令：

```bash
npm test
npm run check
npm run check:cloudflare-compat
npm run build
```

本地开发服务器按项目约定使用后台模式：

```bash
npm run astro -- dev --background
```

生产构建和启动：

```bash
set -a
. /etc/corvine/corvine.env
set +a
npm ci
npm run build
npm start
```

必须在构建前加载与 systemd 相同的环境文件。`CORVINE_SITE_URL` 会编译进服务端产物，确保
canonical URL、RSS 和 sitemap 使用同一来源；修改域名或 `CORVINE_MAX_REQUEST_BODY_BYTES`
后需要重新执行构建，再重启 Web 与 worker 服务。

仓库提供了 `deploy/systemd/corvine.service`、
`deploy/systemd/corvine-worker.service` 和 `deploy/caddy/Caddyfile.example` 样例。
生产部署时应让 Node 只监听 `127.0.0.1:4321`，由 Caddy/Nginx 负责 HTTPS 和公网入口；
Web 与 worker 使用独立 systemd 服务并启用失败自动重启。

公网部署时，Caddy/Nginx 必须覆盖并转发 `X-Forwarded-For`、`X-Real-IP` 和
`X-Forwarded-Host`、`X-Forwarded-Proto`。只有确认 Node 端口仅监听 loopback、请求只能来自
该反向代理时，才在环境文件中设置
`CORVINE_TRUST_PROXY=true`；直连 Node 时应用会忽略这些头。应用 middleware 会为响应添加
`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy`，
并仅在 HTTPS 请求上添加 HSTS；Caddy 样例也在 TLS 边界添加 HSTS 作为双层保护。

Caddy 样例会在 12 MB 处拒绝请求体，Astro Node adapter 通过构建期变量
`CORVINE_MAX_REQUEST_BODY_BYTES` 使用相同的 12 MiB 默认上限。业务层的
`CORVINE_MAX_UPLOAD_BYTES` 默认 10 MiB，必须小于请求体上限，以保留 multipart 元数据开销。
修改请求体上限后必须重新构建应用。

生产运行时通过 `NODE_ENV=production`、`PROD=true` 或 `CORVINE_RUNTIME_ENV=production`
识别。生产模式会在数据库入口校验 `TURSO_DATABASE_URL` 是否显式配置；本地模式仍允许
使用默认 `file:./.data/corvine.sqlite`，避免开发环境误报。

通过 `CORVINE_SITE_URL` 配置公网域名（用于 canonical URL、RSS 和 sitemap）；未配置时本地默认
使用 `https://corvine.app`。运行时修改该变量不会改变已有构建中的公开 URL，必须重新构建。

配置校验会返回结构化 issue，覆盖数据库、管理员 bootstrap 以及 S3/R2 媒体存储变量。

## Docker Compose

仓库根目录的 `compose.yaml` 使用同一套 Caddy、Web 和 worker 拓扑支持本地体验与单机生产部署。
要求 Docker Engine 24+ 和 Docker Compose v2.20+。Web 只暴露在 Compose 内部网络，所有公网
请求都经过 Caddy，因此容器内固定启用 `CORVINE_TRUST_PROXY=true`。

本地零外部依赖启动：

```bash
docker compose up -d --build
```

默认入口是 `http://localhost:8080`。SQLite 数据库和本地媒体文件保存在 `corvine-data` named
volume 中，容器重新创建不会丢失。查看服务状态、日志和健康接口：

```bash
docker compose ps
docker compose logs -f web worker caddy
curl --fail http://localhost:8080/health/live
curl --fail http://localhost:8080/health/ready
```

生产部署先复制并编辑环境文件，至少替换域名；如需首次创建管理员，同时临时填写邮箱和长随机密码：

```bash
cp deploy/docker/corvine.env.example deploy/docker/corvine.env
docker compose --env-file deploy/docker/corvine.env config --quiet
docker compose --env-file deploy/docker/corvine.env up -d --build
```

`CORVINE_CADDY_ADDRESS` 使用真实域名时，Caddy 会在宿主机 80/443 端口处理 HTTPS。首次管理员
bootstrap 完成后，从 `deploy/docker/corvine.env` 删除 `CORVINE_ADMIN_EMAIL` 和
`CORVINE_ADMIN_PASSWORD`，再运行以下命令重新创建服务：

```bash
docker compose --env-file deploy/docker/corvine.env up -d --force-recreate web worker
```

升级代码或依赖后重新构建并启动：

```bash
docker compose --env-file deploy/docker/corvine.env up -d --build
```

`CORVINE_SITE_URL` 和 `CORVINE_MAX_REQUEST_BODY_BYTES` 会写入构建产物。修改域名或请求体上限时
必须带同一环境文件重新构建镜像；`CORVINE_PROXY_MAX_REQUEST_BODY_SIZE` 应与应用请求体上限保持
一致，并大于 `CORVINE_MAX_UPLOAD_BYTES`。

停止服务不会删除数据：

```bash
docker compose down
```

不要在生产环境运行 `docker compose down -v`；该命令会删除 SQLite、媒体和 Caddy 证书所在的
named volume。部署升级前仍应通过后台导出 JSON/Markdown backup，并单独备份媒体对象或
`corvine-data` volume。

单机 Compose 默认使用 `file:/app/.data/corvine.sqlite` 和 `/app/.data/media`。需要无状态容器或
横向扩容时，通过同一环境文件切换到 Turso、S3/R2 和 shared backend；不要让多个主机共享本地
SQLite volume。

## Vercel

Vercel 部署建议：

- Build command：`npm run build`
- Node.js 版本：`22.12.0` 或更新的 22.x/当前 LTS
- 部署前在 CI 或本地运行 `npm test`、`npm run check` 和 `npm run check:cloudflare-compat`
- 生产环境不要运行 `npm run restore:backup -- --apply --yes`

## Cloudflare / Edge Smoke Check

Corvine 当前生产目标仍是 Astro Node adapter；`npm run check:cloudflare-compat` 只提供 Cloudflare/edge
相邻部署前的轻量源码检查，不代表完整 Workers 迁移。脚本会扫描公开/edge-candidate 源码，
拒绝 `bcrypt`、`node:sqlite`、公开 `src/pages` route 直接 `fs` 访问，以及媒体 variant
适配层之外的直接 `sharp` 用法。

## Turso / libSQL

数据库由 `@libsql/client` 连接：

- `TURSO_DATABASE_URL`：生产 Turso URL，或本地 `file:...` 数据库。
- `TURSO_AUTH_TOKEN`：连接远端 Turso 时使用；本地 `file:` 数据库不需要。

如果未设置 `TURSO_DATABASE_URL`，应用默认使用本地 `file:./.data/corvine.sqlite`。生产部署必须显式设置远端数据库 URL。

## Admin Bootstrap

首次创建管理员需要：

- `CORVINE_ADMIN_EMAIL`
- `CORVINE_ADMIN_PASSWORD`

`POST /api/admin/bootstrap` 带 same-origin guard 和 rate limit。已有管理员后 bootstrap 会返回冲突，不会重复创建。
如果只配置了邮箱或密码其中一项，运行时配置诊断会报告结构化错误；两项必须同时提供。

## Media Storage

媒体存储通过 `CORVINE_MEDIA_STORAGE` 选择：

- 未设置或非 `s3`：使用本地文件系统。
- `s3`：使用 S3/R2 compatible storage。

本地文件系统变量：

- `CORVINE_MEDIA_ROOT`：本地媒体根目录，默认 `./.data/media`。

S3/R2 compatible 变量：

- `CORVINE_MEDIA_STORAGE=s3`
- `CORVINE_S3_ENDPOINT`
- `CORVINE_S3_BUCKET`
- `CORVINE_S3_REGION`，默认 `auto`
- `CORVINE_S3_ACCESS_KEY_ID`
- `CORVINE_S3_SECRET_ACCESS_KEY`

Bucket 应保持私有。公开页面只应引用发布流程产生的 public variant 或可公开资源。
当 `CORVINE_MEDIA_STORAGE=s3` 时，缺少任一必需 S3/R2 变量都会被运行时配置校验报告为
`missing_s3_storage_env`。

图片上传会通过 `sharp` 生成公开的 WebP variants：

- `thumb`：最长宽度 320px。
- `grid`：最长宽度 720px。
- `article`：最长宽度 1200px。

媒体源对象仍写入 private source key；公开页面只读取 `media_variants` 中 `is_public=true`
的 variant。每个 variant 会记录实际输出的 `contentType`、`byteSize`、`width` 和 `height`。
非图片上传只保存源对象，不进入 resize pipeline。

归档已发布内容时，正文中引用的公开媒体 variant 会被标记为 private，并在当前 media storage
后端支持时删除对应 public object。本地存储和 S3/R2 compatible storage 都支持该清理路径。

## Diagnostics

后台只读诊断入口：

```txt
GET /api/admin/diagnostics
```

该接口要求管理员 session，未登录返回 `401`。响应始终设置 `Cache-Control: private, no-store`，
并返回数据库、媒体、cache invalidation 和 jobs 的基础状态，以及当前运行时配置 issue。

审计日志入口：

```txt
GET /api/admin/audit
```

支持 `action`、`target`、`actor`、`entityType`、`entityId`、`from`、`to`、`limit`、`offset`
过滤。`format=json` 或 `format=csv` 会返回导出附件，导出时会递归脱敏 metadata 中包含
`password`、`secret`、`token`、`key` 的字段。审计保留策略由 `AuditLogService.applyRetention`
执行，支持 dry-run；当前 apply 只清理过期的低价值 `auth.login.success` 记录，保留失败和内容变更类日志。

后台 jobs 诊断入口：

```txt
GET /api/admin/jobs
```

除 jobs 列表外，响应包含 `summary`，用于查看 `pending`、`leased`、`running`、`failed`、
`retryable` 和最早 lease 过期时间。该接口同样要求管理员 session，并使用 private/no-store。

## AI Operations

后台 AI 写作接口支持 OpenAI-compatible provider：

- `OPENAI_API_KEY`
- `OPENAI_MODEL`
- `OPENAI_BASE_URL`，可选，默认 `https://api.openai.com/v1`

生产环境不会使用 fake provider fallback。如果 `NODE_ENV=production` 且未同时配置 API key
和 model，`POST /api/admin/ai/write` 会返回 `503`，避免生产请求静默落到测试 provider。
本地和测试环境在未配置 provider 时仍保留 fake fallback，便于离线开发。

可选的每日 token budget：

- `CORVINE_AI_DAILY_TOKEN_BUDGET`

当当天 UTC token 总量达到或超过该数值时，新的后台 AI 写作请求会返回 `429`。用量统计可通过
管理员接口按时间范围聚合：

```txt
GET /api/admin/ai/usage?from=2026-07-05T00:00:00.000Z&to=2026-07-06T00:00:00.000Z
```

Provider 状态只读接口：

```txt
GET /api/admin/ai/status
```

该接口要求管理员 session，响应使用 private/no-store，只返回 provider 是否已配置、model、
是否存在 API key 以及当前环境是否允许 fake fallback；不会回显 secret。

## Backup Before Deploy

涉及 schema、导入导出或媒体策略变更前，先从后台导出 JSON backup：

```txt
GET /api/admin/export?format=json
```

建议同时导出 Markdown package，便于人工审阅内容和媒体引用规划：

```txt
GET /api/admin/export?format=markdown
```

导出的 JSON backup 不包含 session、password、secret、token 等运行时敏感数据，也不会包含媒体对象二进制。媒体迁移需要单独处理对象存储复制。

## Restore Rehearsal

恢复演练应在本地 file database 上执行：

```bash
npm run restore:backup -- backup.json
TURSO_DATABASE_URL=file:./data/content.sqlite npm run restore:backup -- backup.json --apply --yes
```

流程建议：

- 先 dry-run，确认 create/update/skip/conflict 计数。
- conflict 未清零前不要 apply。
- apply 只写本地 `file:` 数据库，保护生产 Turso。
- 验证公开页面和后台内容后，再决定是否通过受控迁移流程更新生产。

## Cache And CDN

缓存失效模型具备 `CacheInvalidator` 接口、cache invalidation events 和 worker 闭环。未配置 CDN
provider 时使用 noop fallback，保持本地和测试环境不依赖外部服务。

通用 HTTP purge provider：

- `CORVINE_CDN_PURGE_PROVIDER=http`
- `CORVINE_CDN_PURGE_URL`：接收 purge 请求的 HTTPS endpoint。
- `CORVINE_CDN_PURGE_TOKEN`：可选 bearer token。
- `CORVINE_CDN_PURGE_TIMEOUT_MS`：可选超时，默认 `5000`。

provider 会分别发送 path 和 tag purge 请求：

```json
{ "paths": ["/notes/example/"] }
```

```json
{ "tags": ["content:content-id", "rss"] }
```

非 2xx、网络失败和超时会分类为 `cdn_purge_http_status`、`cdn_purge_network` 或
`cdn_purge_timeout`，并写入 cache event error 与 job `last_error`，由 job retry/backoff 继续处理。

公开页面构建阶段有性能保护：公共内容入口不得引入 admin、Plate、editor 后台代码；媒体图片应保留尺寸信息，并对可识别变体输出 `srcset`/`sizes`。

## Performance Budgets And RUM

构建后运行公开 bundle budget 检查：

```bash
npm run build
npm run performance:budget
```

默认预算为公开 JavaScript `80 KB`，可用 `CORVINE_PUBLIC_JS_BUDGET_KB` 或
`--max-public-js-kb` 覆盖。脚本只检查公开 chunk 命名模式匹配的客户端 JS，并拒绝这些 chunk
中出现 admin、editor 或 Plate 相关引用；后台编辑器 chunk 不计入公开预算。

Lighthouse 本地验收建议：

```bash
npm run build
npm run preview
npm run lighthouse:local -- --url http://localhost:4321/
```

`lighthouse:local` 不引入 Lighthouse 依赖；如果本地未安装，会打印可直接执行的 `npx lighthouse`
命令。重点检查公开首页、公开内容详情页和知识库详情页。CI 中可复用同一构建产物，并在 Lighthouse
阈值失败时阻断部署。

轻量 RUM endpoint 默认关闭：

- `CORVINE_RUM_ENABLED=true`

开启后，公开页面可向 `POST /api/rum` 发送匿名指标。endpoint 只持久化 `rum_metrics` 中的匿名字段，
不会保存 IP、user agent、session、actor、referrer 或 cookie：

```json
{
  "name": "LCP",
  "value": 1234,
  "rating": "good",
  "path": "/blog/edge-cache-journal/",
  "id": "metric-id"
}
```

允许的指标名为 `CLS`、`FCP`、`INP`、`LCP` 和 `TTFB`。`path` 必须是公开路径，不允许
`/admin/`、`/api/admin/`、query string 或 hash；payload 中带有 email、user、session、token
等识别字段会被拒绝。

## Worker Runtime

后台 worker 可单次运行或 daemon 运行：

```bash
npm run worker -- --once
npm run worker
```

当前 runtime 注册 cache purge worker；它会通过 jobs 表完成 claim、lease、execute、retry backoff
与 terminal failed 状态流转。daemon 模式在空闲时等待后继续轮询，并处理 `SIGINT`/`SIGTERM`
优雅退出。

可选变量：

- `CORVINE_WORKER_ID`：worker lease owner，默认自动生成。
- `CORVINE_WORKER_LEASE_SECONDS`：lease 时长，默认 `30`。
- `CORVINE_WORKER_RETRY_DELAY_SECONDS`：失败重试间隔，默认 `60`。

可选参数：

- `--once`：只执行一次所有注册 worker。
- `--idle-delay-ms=1000`：daemon 空闲等待时间。

## Shared Guard And Rate Limit Backend

默认情况下，content update guard 快速索引和 admin rate limiter 使用进程内 memory backend，适合本地
开发和单实例部署。

多实例部署可配置通用 HTTP JSON KV backend：

- `CORVINE_SHARED_BACKEND=http`
- `CORVINE_SHARED_BACKEND_URL`
- `CORVINE_SHARED_BACKEND_TOKEN`，可选 bearer token

HTTP backend 接收 JSON 操作：

```json
{ "operation": "get", "key": "rate-limit:admin-login:..." }
```

```json
{ "operation": "set", "key": "content-update-guards", "value": [], "ttlMs": 30000 }
```

rate limiter 在 shared backend 失败时 fail-closed：管理员写路径不会因为 KV/Redis-compatible
backend 故障而放宽保护。content update guard index 作为快速路径使用；公开页面仍会回退查询数据库中的
active guard。
