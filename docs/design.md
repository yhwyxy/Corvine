# Corvine 个人内容系统架构设计文档

> 面向个人知识、长文与微动态的内容工作台 · Astro + Turso · v2.4

---

## 目录

1. [项目定位](#1-项目定位)
2. [核心结论](#2-核心结论)
3. [设计原则](#3-设计原则)
4. [参考项目内化](#4-参考项目内化)
5. [总体架构](#5-总体架构)
6. [内容与数据模型](#6-内容与数据模型)
7. [可见性与分享层](#7-可见性与分享层)
8. [标签与知识组织](#8-标签与知识组织)
9. [运行与一致性设计](#9-运行与一致性设计)
10. [渲染与缓存策略](#10-渲染与缓存策略)
11. [功能模块](#11-功能模块)
12. [认证与安全](#12-认证与安全)
13. [媒体与文件存储](#13-媒体与文件存储)
14. [AI、思维导图与知识图谱](#14-ai思维导图与知识图谱)
15. [部署方案](#15-部署方案)
16. [开发计划](#16-开发计划)
17. [风险与边界](#17-风险与边界)

---

## 1. 项目定位

Corvine 不是普通的 Markdown 静态博客，而是一个**个人内容系统**：围绕一个人的长期写作、知识沉淀、微动态记录和选择性公开展开。它会参考成熟项目的有效机制，但最终产品形态、数据模型和交互语言都应服务于自己的核心场景，而不是保留参考项目的外观或组织痕迹。

目标形态：

- 单管理员个人内容工作台
- 博客、知识库、絮语统一管理
- 支持公开、私有、非公开分享、密码分享、过期分享
- 后台使用富文本编辑器和 AI 写作辅助
- 公开页面尽量轻量、少 JS、可 CDN 缓存
- Turso 作为主内容库，Astro 作为渲染层

一句话定义：

```txt
一个面向个人长期内容资产的工作台，而不是两个参考项目的功能拼盘。
```

---

## 2. 核心结论

### 2.1 主架构选择

采用：

```txt
Turso 主内容库
+ Astro SSR 渲染层
+ CDN 缓存
+ 精准缓存失效
+ 公开页 React Islands 承载必要交互
+ 后台单 React App shell 承载管理工作台
```

不采用：

```txt
Markdown Content Collections 作为主内容源
+ SQLite 只保存草稿
+ 发布时写入 src/content 并整站 rebuild
```

原因：

- 项目目标更接近个人内容应用，而不是纯文件博客。
- 在线后台、AI、媒体库、分享链接、私有内容都天然依赖数据库。
- 每次发布或修改文章就整站 rebuild 浪费资源，也会拖慢在线编辑体验。
- Content Collections 很适合本地 Markdown 博客，但不适合作为本项目的唯一真相源。

### 2.2 `src/content/` 的定位

当 Turso 作为主内容库后，`src/content/` 不再保存博客、知识库、絮语正文。

可选用途：

- About、站点说明等极少量静态页面
- 初始 seed 内容
- 导入导出中间格式

博客、知识库、絮语的真实内容存储在 Turso。

### 2.3 当前实现对齐状态

截至 Phase 8，Corvine 已把设计中的关键运行边界推进到可验证状态：

- 内容发布与公开读取已围绕不可变 revision、public tag index、公开缓存失效和媒体 publish gate 收口。
- 后台已有 jobs、audit、settings、tags、AI writing/status/usage 等私有 operations surfaces。
- Markdown/export 覆盖 table、Mermaid、math、internal link 和 custom JSON block，公开渲染保持安全白名单。
- 生产侧已有 runtime diagnostics、worker runtime、通用 HTTP CDN purge provider、Cloudflare compatibility smoke check、public bundle budget、匿名 RUM 存储和本地 Lighthouse helper。

仍明确不纳入当前范围：

- 多用户/团队权限、评论系统、复杂 RBAC。
- 在线任意 MDX 组件编辑。
- Cloudflare Workers 全量迁移和完整 authenticated media proxy。
- 性能 dashboard、Lighthouse 自动化报表、成本告警和远端媒体批量同步编排。

### 2.4 Astro 性能如何保留

Astro 的优势不只来自构建期静态文件，也来自：

- 服务端直接返回完整 HTML
- 公开页面默认少 JS
- React 只作为 Islands 按需加载
- 后台大包不进入公开页面
- CDN 可以缓存 SSR 生成的 HTML

公开内容页面采用 SSR + CDN 缓存后，访问路径为：

```txt
第一次访问：Astro SSR -> 查询 Turso -> 生成 HTML -> 写入 CDN 缓存
后续访问：CDN 直接返回缓存 HTML
内容更新：失效相关缓存，下次访问重新生成
```

这不是构建期静态页面，但大多数访问仍然拿到边缘缓存 HTML。

---

## 3. 设计原则

### 3.1 先定义自己的核心体验

Corvine 的核心体验不是“博客 + 知识库 + 絮语”三块并列菜单，而是一个统一的个人内容流：

- **记录**：快速捕捉短想法、图片、位置、状态。
- **写作**：沉淀长文、系列文章、公开表达。
- **组织**：把长期知识放进树形结构和互相关联的节点。
- **选择性公开**：每条内容都能被私有保存、公开展示或以链接分享。
- **洞察**：用 AI 摘要、思维导图、知识图谱辅助理解，而不是喧宾夺主。

因此，所有借鉴都必须被翻译成这套体验语言。

### 3.2 能力统一，界面克制

通用能力放在平台层：

- 可见性
- 分享
- 搜索
- 媒体
- 版本
- AI 分析
- 缓存失效

类型差异放在内容层：

- 博客有分类、系列、封面。
- 知识库有树形节点、排序、面包屑。
- 絮语有时间线、图片组、位置和轻量状态。

界面不展示参考项目痕迹，不使用外部项目的术语作为产品导航。后台可以有“内容”“知识库”“动态”“媒体”“分享”“洞察”，但不出现“Petrichor 模块”“astro-whono Bits”这类来源标签。

### 3.3 借鉴判定标准

一项机制只有满足以下条件才纳入设计：

- 能解决 Corvine 的真实工作流问题。
- 能融入统一内容模型，而不是为某个来源项目保留特殊通道。
- 能在 Astro + Turso + CDN 缓存模型下自然运行。
- 能被重命名、重组、简化为 Corvine 自己的产品语言。
- 第一版必须轻量可用，复杂知识网络能力只能作为演进方向。
- 不把 Next.js、Content Collections、本地文件写入等来源项目约束带进主架构。

---

## 4. 参考项目内化

### 4.1 从 Petrichor 内化的思想

| 来源机制 | 内化后的 Corvine 设计 |
|----------|-----------------------|
| 数据库保存内容 | Turso 是主内容库，不把 Markdown 文件作为事实源 |
| `contentMd + contentJson + contentMetaJson` | PlateJS JSON 作为编辑源，Markdown 作为渲染、搜索、导出快照 |
| 文章分享表 | 抽象成所有内容通用的 `content_shares` |
| 公开缓存失效 | 抽象成内容发布事件驱动的 CDN 缓存失效 |
| AI 结果 content hash | 抽象成 `content_analysis` 的 stale 检测机制 |
| 知识库树 | 抽象成 `knowledge_nodes`，服务个人知识组织 |
| 对象存储上传 | 抽象成 media adapter，支持 R2/S3/本地开发 |
| 权限边界 | 抽象成单管理员 `canView/canEdit/canPublish` 策略 |

删除或弱化：

- 多用户协作
- 评论系统
- 复杂角色权限
- 团队空间
- 与个人内容系统无关的分享扩展

### 4.2 从 astro-whono 内化的思想

| 来源机制 | 内化后的 Corvine 设计 |
|----------|-----------------------|
| Bits 时间线 | 抽象成“动态”内容类型，服务短记录和多图表达 |
| Astro 轻量公开页 | 公开页面默认少 JS，交互用 Islands |
| 本地后台写文件的安全流程 | 借鉴 revision、dry-run、write plan，改造为数据库事务和冲突控制 |
| 主题设置校验 | 抽象成 settings canonicalize/validate/diagnostics |
| 图片路径与元信息处理 | 抽象成媒体元数据、预览、上传校验 |
| 搜索高亮和筛选 UX | 抽象成公开搜索与后台搜索两套体验 |
| 内容索引 | 抽象成数据库驱动的列表、过滤和搜索索引 |

不照搬：

- 生产环境写 `src/content` 文件。
- Content Collections 作为主内容源。
- 本地文件系统作为生产媒体存储。
- 参考项目的页面命名、视觉组织和文案风格。

### 4.3 从高星内容系统内化的通用模式

这些模式来自 WordPress、Ghost、Strapi、Directus、Payload、Next.js、Varnish/Fastly、Sidekiq/BullMQ 等成熟开源项目或开源生态中的常见设计。Corvine 只吸收其工程思想，不保留其产品外观、术语和模块边界。

| 通用模式 | Corvine 内化方式 |
|----------|------------------|
| 草稿与发布版本分离 | 已公开内容继续编辑时不影响线上版本 |
| revision/autosave | 发布、AI 改写、手动快照形成可恢复版本 |
| permalink/redirect | slug 改动保留旧 URL 重定向，分享码不依赖标题 |
| public/internal tags | 标签第一版只做公开与内部两种可见性 |
| activity/audit log | 记录登录、发布、撤回、分享、AI、媒体删除等关键动作 |
| tag/surrogate-key cache | 每个公开响应带 cache tags，发布事件按 tag 失效 |
| cache version/update guard | 内容刚发布或撤回后的短窗口内避免旧缓存回填 |
| background jobs | AI 生成、缓存失效、媒体清理、导出任务进入队列 |
| transactional outbox | 内容写入与后续缓存失效/任务创建在同一事务内登记 |
| private originals/public variants | 媒体原始文件默认私有，公开页面只暴露经过发布流程生成的公开变体 |
| stable identity URL | 内容公开 URL 锚定稳定 slug/id，不随标题或树形层级变化 |
| portable export contract | 内容系统必须能导出为可离线阅读和迁移的资产包 |
| single admin app shell | 后台作为一个完整 React 应用管理路由和状态，不拆成零散 Islands |

### 4.4 防止缝合感的产品规则

- 全站只使用 Corvine 自己的内容概念：内容、知识库、动态、分享、媒体、洞察。
- 公开页视觉优先服务阅读和浏览，不暴露后台功能结构。
- 后台信息架构按用户任务组织，而不是按参考项目模块组织。
- 所有功能入口使用统一权限、统一保存、统一分享、统一缓存事件。
- 借鉴实现时只保留机制，不保留来源项目的命名、路径、组件层级和交互文案。
- 若一个功能只能以来源项目原样存在，先不纳入第一版。

---

## 5. 总体架构

```txt
┌──────────────────────────────────────────────────────────┐
│                        Browser                           │
│                                                          │
│  Public HTML pages      Admin App      Interactive views │
│  Articles/KB/Dynamics   React SPA      Search/Lightbox   │
│  mostly no JS           PlateJS        Graph/Mindmap     │
└───────────────┬──────────────────────────────┬───────────┘
                │                              │
                ▼                              ▼
┌──────────────────────────────────────────────────────────┐
│                    Astro SSR / Islands                   │
│                                                          │
│  Public routes         Share routes       Admin shell     │
│  CDN cached            auth/password      React no-store  │
│                                                          │
│  API routes: auth / content / media / ai / analysis       │
└───────────────┬──────────────────────────────┬───────────┘
                │                              │
                ▼                              ▼
┌──────────────────────────────┐   ┌───────────────────────┐
│          Turso SQLite         │   │       Object Store     │
│  content_items                │   │  Cloudflare R2 / S3    │
│  content_bodies               │   │  images / attachments  │
│  content_shares               │   │  signed/private URLs   │
│  content_revisions            │   └───────────────────────┘
│  content_analysis             │
│  media_assets                 │
│  users / sessions / settings  │
└──────────────────────────────┘
```

核心数据流：

```txt
后台保存草稿 -> 写 Turso -> 不影响公开缓存
点击发布/公开 -> 更新 visibility/share -> 失效相关 CDN 缓存
公开访问 -> 命中 CDN 缓存；miss 时 Astro SSR 查询 Turso
私有/密码分享 -> Astro SSR 实时校验，默认 no-store/private
```

---

## 6. 内容与数据模型

### 6.1 内容统一但不过度塞表

博客、知识库、絮语共享通用能力，但不强制全部塞进一个巨大表。推荐分为通用表和类型扩展表。

```sql
CREATE TABLE content_items (
  id             TEXT PRIMARY KEY,
  type           TEXT NOT NULL, -- 'post' | 'knowledge' | 'dynamic'
  slug           TEXT,
  title          TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'draft', -- draft | published | archived
  visibility     TEXT NOT NULL DEFAULT 'private', -- private | public | unlisted
  listed         INTEGER NOT NULL DEFAULT 0,
  published_revision_id TEXT,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  published_at   INTEGER
);

CREATE TABLE content_bodies (
  content_id        TEXT PRIMARY KEY REFERENCES content_items(id),
  content_md        TEXT NOT NULL,
  content_json      TEXT,
  content_meta_json TEXT,
  excerpt           TEXT,
  reading_minutes   INTEGER,
  toc_json          TEXT,
  content_hash      TEXT,
  updated_at        INTEGER NOT NULL
);
```

类型扩展：

```sql
CREATE TABLE blog_posts (
  content_id TEXT PRIMARY KEY REFERENCES content_items(id),
  category   TEXT,
  series     TEXT,
  cover_id   TEXT
);

CREATE TABLE content_dynamics (
  content_id TEXT PRIMARY KEY REFERENCES content_items(id),
  location   TEXT,
  mood       TEXT
);

CREATE TABLE knowledge_nodes (
  id          TEXT PRIMARY KEY,
  content_id  TEXT REFERENCES content_items(id),
  parent_id   TEXT,
  node_slug   TEXT UNIQUE, -- only article nodes use this public identity
  type        TEXT NOT NULL, -- folder | article
  name        TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0
);
```

标签作为跨内容类型的轻量组织能力，独立建表，见 [标签与知识组织](#8-标签与知识组织)。

`published_revision_id` 指向当前公开版本。编辑器继续保存草稿时只更新 `content_bodies`，不会影响公开页读取的 published revision。

`content_items` 中的 `status`、`visibility`、`listed` 只决定内容是否可被公开访问或索引；公开页面展示所需的标题、正文、摘要、TOC、SEO、封面等字段必须来自发布快照，避免后台编辑中的当前态字段污染线上内容。

`content_items.slug` 是已发布内容的 canonical slug，只能在发布事务中更新。后台编辑中的 slug 草稿应暂存在 `content_bodies.content_meta_json.pending_slug` 或编辑器表单状态中；发布时再校验唯一性、写入 `content_items.slug` 和 `content_revisions.slug`，并为旧 canonical path 创建 `content_redirects`。公开路由不得提前使用未发布的 pending slug。

知识库的 `parent_id` 树只负责侧边栏、排序和面包屑，不作为公开 URL 的唯一来源。只有 `type='article'` 的节点拥有公开 `node_slug`；`type='folder'` 的节点只参与后台组织、侧边栏和面包屑，不参与 canonical URL 构建。知识库文章的公开地址锚定稳定身份，例如 `/kb/p/:node_slug` 或 `/kb/:content_slug`；移动节点、重命名文件夹、调整树层级都不改变 canonical URL。

### 6.2 PlateJS 与 Markdown 的关系

后台编辑器使用 PlateJS。

```txt
content_json 是编辑源
content_md 是派生快照
content_meta_json 是目录、图片、块信息等辅助元数据
```

保存流程：

```txt
PlateJS 编辑 -> sanitize JSON -> serialize Markdown -> 计算摘要/TOC/hash -> 写入 Turso
```

公开渲染优先使用 `content_md`，避免把 PlateJS 大包带到公开页面。

### 6.3 版本历史

数据库备份不等于业务版本历史。数据库备份用于整体恢复，版本历史用于单篇内容回滚、AI 改写前快照、发布版本锁定。

```sql
CREATE TABLE content_revisions (
  id                TEXT PRIMARY KEY,
  content_id         TEXT NOT NULL REFERENCES content_items(id),
  revision_no        INTEGER NOT NULL,
  slug               TEXT,
  title              TEXT NOT NULL,
  content_md         TEXT NOT NULL,
  content_json       TEXT,
  content_meta_json  TEXT,
  excerpt            TEXT,
  reading_minutes    INTEGER,
  toc_json           TEXT,
  content_hash       TEXT,
  public_meta_json   TEXT,
  reason             TEXT NOT NULL, -- manual_save | publish | ai_rewrite | restore
  created_at         INTEGER NOT NULL
);
```

当 `reason='publish'` 时，这条 revision 就是公开快照。`public_meta_json` 用来保存封面、OG 信息、分类/系列、公开标签快照、知识库面包屑摘要等公开端需要但不适合塞进通用字段的元数据。

第一版可以只在以下事件生成 revision：

- 发布
- AI 改写前
- 手动创建快照
- 恢复旧版本前

## 6.4 实现取舍与命名映射（v2.4 对齐登记）

本节登记实现相对上述表结构的**有意取舍**，重构时不应据此回退语义等价项。

### 取舍说明

| 项 | 设计描述 | 实现取舍 | 理由 |
|---|---|---|---|
| content_bodies 表 | 独立表存编辑态（content_md/json/excerpt/toc/hash） | 字段内联 content_items，公开读取统一经 `publishedRevisionId` 用 revision 覆盖 title/slug/excerpt/tags/body | revision 覆盖已保证草稿不污染公开端，独立表为物理拆分无运行时收益 |
| 类型扩展表 | blog_posts(category/series/cover_id)、content_dynamics(location/mood) | category/series/location 内联 content_items；cover_id、mood 暂未实现 | 内联降低 join；cover/mood 属功能扩展，列后续 Phase |
| content_revisions 快照字段 | content_meta_json / toc_json / public_meta_json | 暂未实现 | TOC 渲染、OG 快照功能未上线；content_hash 已补（见下） |
| knowledge_nodes.node_slug | UNIQUE | slug 允许重复（无约束） | 公开路由锚定 content_items.slug（已 UNIQUE(type,slug)），node slug 不作公开身份；如需唯一性后续单独评估 |
| CSRF 防护 | CSRF token for mutations | Origin + Sec-Fetch-Site 头校验 | 浏览器原生头不可伪造，等效安全，无 token 管理开销 |
| 私有媒体访问 | 短期签名 URL | HMAC 签名 URL + 鉴权代理并存 | 签名用于外部分享，代理用于 admin 浏览 |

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

---

## 7. 可见性与分享层

公开/私有控制必须高于具体内容类型，统一作用于博客、知识库、絮语。

### 7.1 可见性语义

| 状态 | 说明 |
|------|------|
| `private` | 仅管理员可见 |
| `public` | 公开展示，进入首页、列表、搜索、RSS、sitemap |
| `unlisted` | 不进入公开列表，但可通过分享链接访问 |

### 7.2 分享表

```sql
CREATE TABLE content_shares (
  id             TEXT PRIMARY KEY,
  content_id     TEXT NOT NULL REFERENCES content_items(id),
  share_code     TEXT NOT NULL UNIQUE,
  enabled        INTEGER NOT NULL DEFAULT 1,
  password_hash  TEXT,
  expires_at     INTEGER,
  listed         INTEGER NOT NULL DEFAULT 0,
  pin_order      INTEGER,
  revoked_at     INTEGER,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);
```

访问规则：

- public + listed：出现在公开首页、RSS、搜索、sitemap。
- unlisted + enabled share：通过 `/p/:shareCode` 访问。
- published + private 创建分享时，系统必须在同一写入动作中转为 `visibility='unlisted', listed=0`，避免返回不可访问的分享链接。
- public 内容可以创建普通分享链接，但密码、过期时间只约束分享入口，不会让 canonical public URL 变私有；需要受控访问时应先转为 unlisted。
- password share：必须校验密码，不做公共缓存。
- revoked/expired：返回 404 或统一不可访问，不暴露内容是否存在。

### 7.3 统一策略函数

所有公开路由、API、搜索索引生成都必须使用同一套策略：

```ts
canViewContent({ user, content, share })
canEditContent({ user, content })
canPublishContent({ user, content })
canIndexContent({ content, share })
canAccessMedia({ user, media, share })
```

---

## 8. 标签与知识组织

### 8.1 第一版只做轻量标签

标签系统服务三个基础场景：

- 公开归档：访客可以按公开标签浏览内容。
- 后台整理：管理员可以用内部标签管理草稿和私有内容。
- 搜索过滤：公开搜索和后台搜索都可以按标签过滤。

第一版不做完整 taxonomy 系统，避免标签能力压过博客、知识库和动态本身。

### 8.2 标签数据模型

```sql
CREATE TABLE tags (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  slug        TEXT NOT NULL UNIQUE,
  visibility  TEXT NOT NULL DEFAULT 'public', -- public | internal
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE content_tags (
  content_id  TEXT NOT NULL REFERENCES content_items(id),
  tag_id      TEXT NOT NULL REFERENCES tags(id),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (content_id, tag_id)
);
```

规则：

- `public` 标签可以出现在公开内容页、标签页、RSS、搜索索引中。
- 公开内容页、标签页、RSS 和搜索索引使用发布快照中的公开标签或 materialized public index，不直接读取当前编辑态的 `content_tags`。
- `internal` 标签只在后台出现，用于整理、筛选、工作流标记。
- 标签可以作用于博客、知识库文章、动态。
- 标签重命名不影响内容关系，因为内容通过 `tag_id` 关联。
- 删除标签前必须展示影响内容数量。

### 8.3 分类和系列暂不复杂化

博客第一版保留轻量字段：

```txt
blog_posts.category
blog_posts.series
```

暂不把分类、系列、标签全部统一成 taxonomy。后续如果分类管理变复杂，再迁移到统一 taxonomy 结构。

### 8.4 暂不纳入第一版的标签能力

第一版不做：

- 标签层级
- 标签颜色
- 标签别名
- primary tag
- 标签合并
- 标签订阅
- 标签权限
- 标签复杂统计
- 标签自动转知识节点

这些能力只有在真实内容规模和整理需求出现后再加入。

### 8.5 后续演进：标签、双向链接、知识节点

标签、双向链接和知识节点分别代表三种知识关系：

| 能力 | 关系强度 | 说明 |
|------|----------|------|
| 标签 | 弱关系 | 用于聚合同类内容 |
| 双向链接 | 显式关系 | 内容正文中通过 `[[主题]]` 或手动关联建立连接 |
| 知识节点 | 主题中心 | 有结构、有正文、有子节点，可长期沉淀 |

后续可增加：

```sql
CREATE TABLE content_links (
  id                 TEXT PRIMARY KEY,
  source_content_id  TEXT NOT NULL REFERENCES content_items(id),
  target_content_id  TEXT,
  target_node_id     TEXT,
  link_text          TEXT,
  link_type          TEXT NOT NULL, -- wiki | manual | related
  created_at         INTEGER NOT NULL
);
```

也可以在标签表增加可选关联：

```txt
tags.linked_knowledge_node_id
```

含义是：当某个标签积累了足够内容，可以手动关联到一个正式知识节点。但这只是演进方向，不是第一版要求。

---

## 9. 运行与一致性设计

### 9.1 内容生命周期状态机

`status`、`visibility`、`listed`、`share.enabled` 必须有明确组合规则。

| 状态组合 | 含义 | 可被公开索引 |
|----------|------|--------------|
| `status=draft` | 草稿，仅后台可见 | 否 |
| `status=published, visibility=private` | 已保存为正式内容，但仅管理员可见 | 否 |
| `status=published, visibility=public, listed=1` | 公开展示，进入首页、列表、RSS、搜索、sitemap | 是 |
| `status=published, visibility=unlisted` | 不进入公开列表，只能通过有效分享访问 | 否 |
| `status=archived` | 归档，不再公开展示，可后台恢复 | 否 |

规则：

- `listed` 只在 `visibility=public` 时有意义。
- `content_shares.listed` 只影响分享链接是否进入公开分享列表，不等同于内容本身公开。
- 草稿不能创建公开分享。
- 撤回公开时必须同时失效详情页、列表页、RSS、搜索索引和 sitemap。

### 9.2 草稿与发布版本分离

借鉴 WordPress/Ghost 的 revision 思路和 Strapi/Directus 的 draft/publish 生命周期，Corvine 第一版采用：

```txt
content_bodies = 当前编辑态
content_revisions = 不可变历史版本
content_items.published_revision_id = 当前公开版本
```

流程：

```txt
保存草稿 -> 更新 content_bodies，不改 published_revision_id
发布内容 -> 将 content_bodies 复制为 publish revision -> 更新 published_revision_id
继续编辑 -> 只改 content_bodies，公开页仍读取 published_revision_id
恢复版本 -> 将 revision 内容复制回 content_bodies，必要时重新发布
```

公开页面读取规则：

- 已发布内容详情页读取 `published_revision_id` 指向的 revision。
- 首页、列表页、RSS、sitemap、搜索索引和 OG metadata 同样读取发布快照中的公开字段。
- 公开路由解析只能使用已发布 canonical 字段，例如 `content_items.slug`、`knowledge_nodes.node_slug` 和 `content_redirects`；后台当前态字段只用于状态门禁、权限判断和后台列表，不作为公开展示数据源。
- 管理后台编辑读取 `content_bodies`。
- 私有预览可以读取 `content_bodies`，但必须 no-store。

这样可以避免“公开文章编辑一半就被访客看到”，也避免草稿标题、摘要、封面或 SEO 信息提前进入公开列表与索引。

### 9.3 Slug 与 URL 永久性

借鉴 WordPress/Ghost 的 permalink 思路，URL 需要稳定。

规则：

- `slug` 在同一内容类型下唯一。
- 标题修改不自动修改 slug。
- 手动修改 slug 时，旧路径写入重定向表。
- 分享链接使用 `share_code`，不依赖 slug。
- 公开页面必须输出 canonical URL。
- 知识库 canonical URL 不绑定树形深度，推荐 `/kb/p/:node_slug` 或 `/kb/:content_slug`。
- 只有知识库 article 节点拥有公开 `node_slug`；folder 名称和后台排序 key 不参与 canonical URL。
- 知识库树路径只作为面包屑和侧边栏展示路径；节点移动不改变 canonical URL。
- 如果提供可读树路径作为辅助入口，它只能是非 canonical alias；节点移动时可以写入旧 alias 重定向，但不得要求子文章批量改 canonical URL。

> **实现说明**：代码中发布/恢复 slug 冲突检查使用 `publishSlugConflictCount`（限定 `type+slug+published_revision_id IS NOT NULL+id!=current`），公开页面解析使用 `resolvePublicContentRow`（限定 `type+slug+id!=redirectMatch.id`）。两处 query 均匹配本节公开身份模型——公开身份仅限 type+slug+有 publishedRevisionId 的行，draft/revoke/没有 publishedRevisionId 的行不进入公开路由。

```sql
CREATE TABLE content_redirects (
  id          TEXT PRIMARY KEY,
  content_id  TEXT REFERENCES content_items(id),
  from_path   TEXT NOT NULL UNIQUE,
  to_path     TEXT NOT NULL,
  status      INTEGER NOT NULL DEFAULT 301,
  created_at  INTEGER NOT NULL
);
```

### 9.4 缓存标签与失效事件

借鉴 Next.js tag revalidation、Varnish/Fastly surrogate key 和 Cloudflare Cache API 的思想，Corvine 使用内容事件驱动缓存失效。

建议 cache tag：

```txt
content:{content_id}
content-type:{type}
slug:{type}:{slug}
tag:{tag_slug}
home
rss
sitemap
search-index
share:{share_code}
```

cache tag 和 cache key 分工不同：tag/surrogate key 用来定位需要 purge 的内容集合，cache key 用来区分具体缓存对象版本。公开 HTML 的 cache key 可以包含 `published_revision_id` 或 `content_hash`；purge tag 仍保持内容、类型、标签、首页、RSS、sitemap 等维度，避免把版本号混进失效集合导致旧版本无法被批量清理。

内容写入后不直接在业务函数里散落调用缓存 API，而是写入失效事件：

```sql
CREATE TABLE cache_invalidation_events (
  id            TEXT PRIMARY KEY,
  event_type    TEXT NOT NULL, -- publish | update | unpublish | share_update | tag_update
  payload_json  TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending', -- pending | processing | done | failed
  attempts      INTEGER NOT NULL DEFAULT 0,
  last_error    TEXT,
  created_at    INTEGER NOT NULL,
  processed_at  INTEGER
);
```

规则：

- 内容事务提交时同步写入 invalidation event。
- 后台任务处理失效事件，失败则重试。
- CDN 响应仍设置短 TTL 兜底，避免失效失败导致旧内容长期残留。
- 撤回公开内容是高优先级失效事件。

为处理 CDN purge 延迟和数据库副本同步延迟，发布、修改、撤回后写入短期更新保护：

```sql
CREATE TABLE content_update_guards (
  content_id   TEXT PRIMARY KEY REFERENCES content_items(id),
  reason       TEXT NOT NULL, -- publish | update | unpublish | share_update
  expires_at   INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
);
```

`content_update_guards` 是事务事实源，不是每个公开请求都必须查询的热路径表。发布事务写入 SQL guard 后，同步或异步写入一个短 TTL 的快速 guard index，用于边缘请求的廉价判断。

> **实现说明**：代码中 guard 写入使用 publishContent 内 `writePublishGuards` helper（`batchContentUpdateGuards` → `contentUpdateGuards` 表；当前仅 SQL 快速层，无 Redis/KV）。guard 检查使用 `ContentUpdateGuardService.checkContentUpdateGuard`（`contentUpdateGuards` 表 `expiresAt > now` 条件）。与本节设计一致：SQL 表为事务事实源，快速层按环境扩展。

快速层可以按部署环境选择：

- Vercel：Upstash Redis / Vercel KV / serverless LRU 作为加速层。
- Cloudflare：Durable Object / Workers Cache / KV 作为加速层。
- 本地开发：进程内 LRU。

注意：

- Cloudflare KV 是最终一致，不适合作为撤回公开内容的唯一安全边界。
- InMemory LRU 会受多实例、冷启动和多 region 影响，只能作为加速。
- 撤回公开内容必须同时依赖数据库状态、缓存失效事件、版本化缓存 key 和 origin no-store 窗口。

规则：

- guard 有效期通常为 10-30 秒。
- 请求先检查短 TTL 快速层；快速层 miss 时只在受影响的内容详情、分享页、列表和索引路由上回查 SQL guard。
- guard 生效时，相关 SSR 响应返回 `Cache-Control: no-store` 或跳过写入 CDN 缓存。
- 撤回公开内容的 guard 优先级最高。
- guard 过期后恢复正常 CDN 缓存策略。
- 公开响应必须携带 `content_hash` 或 `published_revision_id` 作为版本标记，缓存 key 可包含发布版本，避免旧版本回填新缓存。

### 9.5 后台任务队列

借鉴 Sidekiq/BullMQ 的任务思想，耗时和可重试操作进入后台任务。

适合进入任务队列的操作：

- AI 摘要生成
- 思维导图生成
- 知识图谱生成
- 媒体未引用清理
- 缓存失效
- Markdown/JSON 导出
- 搜索索引刷新

```sql
CREATE TABLE jobs (
  id            TEXT PRIMARY KEY,
  type          TEXT NOT NULL,
  dedupe_key    TEXT,
  status        TEXT NOT NULL DEFAULT 'pending', -- pending | running | done | failed
  payload_json  TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  run_at        INTEGER NOT NULL,
  locked_at     INTEGER,
  locked_by     TEXT,
  lock_expires_at INTEGER,
  last_error    TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE UNIQUE INDEX jobs_dedupe_idx
ON jobs(type, dedupe_key)
WHERE dedupe_key IS NOT NULL;
```

任务必须具备幂等性：同一个内容的同一种分析任务重复执行，不应产生矛盾数据。

任务领取规则：

- worker 通过单条原子 `UPDATE` 抢占任务，条件必须限定为 `(status='pending' AND run_at<=now) OR (status='running' AND lock_expires_at<now)`。
- 抢占成功后写入 `locked_by`、`locked_at`、`lock_expires_at`，避免多 worker 同时执行。
- worker 崩溃后，过期 lease 可以被其他 worker 接管。
- 同一内容同一类型任务使用 `dedupe_key` 去重，例如 `content:{id}:summary`。
- 任务 handler 要能安全重试，外部副作用写入前先检查目标记录是否已存在或 hash 是否一致。

### 9.6 审计日志

借鉴 Directus/Strapi/Payload 的 activity log 思路，关键动作需要可追踪。

```sql
CREATE TABLE audit_logs (
  id            TEXT PRIMARY KEY,
  actor_id      TEXT,
  action        TEXT NOT NULL,
  target_type   TEXT NOT NULL,
  target_id     TEXT,
  metadata_json TEXT,
  ip            TEXT,
  user_agent    TEXT,
  created_at    INTEGER NOT NULL
);
```

第一版至少记录：

- 登录成功/失败
- 内容发布、撤回、删除、恢复
- 可见性变化
- 分享创建、撤销、密码变更
- 媒体上传、删除
- AI 调用
- 导出与恢复

### 9.7 备份、导出与恢复演练

Turso 是主内容库后，导出能力必须前置，不应等到最后才做。

第一版应支持：

- 全量 JSON 导出
- Markdown 导出
- 媒体清单导出
- 单篇内容导出
- 从 JSON 备份恢复到本地开发库

导出契约：

```txt
PlateJS JSON -> Markdown -> 离线资产包
```

离线资产包应包含：

- Markdown 文件
- frontmatter 元数据
- attachments 目录
- 媒体 manifest
- 将公开或私有媒体 URL 改写为相对路径的能力

导入恢复时必须以 manifest 为准，而不是直接信任 Markdown 中的文件名。恢复程序根据 manifest 中的 `asset_id`、`original_sha256`、`source_object_key` 和相对路径建立映射：

- 若目标存储中已存在同 key 且 hash 一致，可以跳过上传并复用。
- 若同 key 存在但 hash 不一致，必须生成新的 media asset 和 object key，不能覆盖。
- Markdown 中的相对路径在导入后通过 manifest 重写到新的媒体引用。
- 恢复过程要先 dry-run，输出将创建、复用、跳过和冲突的媒体清单。

Markdown serializer 必须有 golden tests，覆盖图片、代码块、表格、Mermaid、数学公式、内部链接和自定义块。导出失败比功能缺失更危险，因为它会破坏内容资产的可迁移性。

至少每个大版本做一次恢复演练，确认导出文件真的可用。

---

## 10. 渲染与缓存策略

### 10.1 不以 full rebuild 作为主发布路径

每次发布或修改一篇文章就整站 rebuild 不适合数据库主内容库。

推荐：

```txt
保存草稿：写 Turso，不失效公开缓存
发布/修改公开内容：写 Turso，失效相关缓存
撤回公开内容：写 Turso，强制失效详情、列表、搜索、RSS、sitemap
```

### 10.2 页面策略

| 页面 | 渲染方式 | 缓存策略 |
|------|----------|----------|
| 首页 | SSR | CDN 短缓存或发布时失效 |
| 博客详情 | SSR | CDN 长缓存，内容更新时按 slug/id 失效 |
| 知识库详情 | SSR | CDN 长缓存，内容更新时按 node/content 失效 |
| 动态时间线 | SSR | CDN 短缓存，发布新动态时失效 |
| 标签/分类页 | SSR | CDN 短缓存或按标签失效 |
| RSS / sitemap / search-index | SSR/API | 短缓存或发布时失效 |
| 分享页无密码 | SSR | 可公共缓存，按 shareCode 失效 |
| 分享页有密码 | SSR | private/no-store |
| 私有预览 | SSR | no-store |
| 后台 | SSR + React | no-store |

### 10.3 缓存失效范围

修改公开内容时至少失效：

- 当前详情页
- 首页
- 对应类型列表页
- 标签/分类页
- RSS
- sitemap
- 公开搜索索引
- OG metadata 相关缓存

撤回公开内容时必须失效：

- 当前详情页
- 所有可能包含它的列表和索引
- 分享页缓存

---

## 11. 功能模块

### 11.1 博客

- 标题、摘要、封面、分类、标签、系列
- Markdown 快照公开渲染
- TOC、代码高亮、数学公式、Mermaid
- 公开/私有/非公开分享
- RSS、sitemap、搜索索引

### 11.2 知识库

- 多知识库或单知识库树形目录
- folder/article 节点
- 拖拽排序
- 文章关联、标签、面包屑
- 后续可支持 `[[双向链接]]` 和反向链接
- AI 摘要、思维导图、知识图谱

### 11.3 动态/絮语

动态内容需要吸收微动态产品的轻量表达方式：

- 短文本
- 多图网格
- 位置标签
- 年份分组
- 时间线浏览
- 轻量搜索
- Lightbox

存储统一进入 Turso：

```txt
content_items(type='dynamic')
+ content_bodies
+ content_dynamics
+ media_assets
```

### 11.4 后台管理

后台不拆成多个零散 Astro Islands，而是在 `src/pages/admin/[...slug].astro` 下挂载一个完整 React SPA。后台不承担 SEO 和首屏轻量化目标，优先保证编辑器、媒体库、任务状态、分享设置之间的路由和状态一致。

- 单管理员登录
- 内容列表、搜索、过滤
- public/internal 标签管理
- PlateJS 编辑器
- 图片拖拽上传
- 发布、撤回、分享设置
- 历史版本恢复
- 审计日志查看
- 后台任务状态查看
- 站点设置
- AI 用量统计

后台应用内部可使用 React Router 或轻量状态机管理：

- `/admin`
- `/admin/content`
- `/admin/content/:id`
- `/admin/knowledge`
- `/admin/media`
- `/admin/jobs`
- `/admin/audit`
- `/admin/settings`

单 React App shell 不等于单一全局状态。后台必须按功能域隔离状态，避免媒体库刷新、任务轮询或审计日志更新触发 PlateJS 编辑器不必要重渲染。

状态边界：

- PlateJS 编辑器状态保持在编辑器组件内部，不放入全局 store。
- 媒体库、后台任务、审计日志、站点设置使用独立 query/cache scope。
- 服务端状态优先交给 TanStack Query/SWR 这类请求缓存，不把所有 API 数据塞进 Zustand/Redux。
- 媒体选择器通过回调或命令式 bridge 把选中资源返回编辑器，不共享编辑器内部 selection。
- 任务轮询和日志刷新放低优先级，不阻塞输入、选区和 IME composition。
- 编辑器、媒体库、AI 面板等重型模块做 route-level 或 component-level code split。

### 11.5 搜索

公开搜索和后台搜索分离。

公开搜索只包含：

- public
- listed
- 未撤销
- 未过期

后台搜索可包含私有、草稿、历史内容，但必须要求管理员 session。

---

## 12. 认证与安全

### 12.1 身份模型

| 身份 | 权限 |
|------|------|
| admin | 编辑、发布、上传、AI、私有内容 |
| anonymous | 访问公开内容 |
| share visitor | 访问有效分享链接，可选密码 |

第一版只做单管理员，不做多用户协作。

### 12.2 Session 策略

- HttpOnly cookie
- Secure 生产必开
- SameSite=Lax
- 写 API 需要 CSRF 或同源校验
- session token 数据库存 hash
- 登录限流
- 退出删除 session
- 管理员密码不要长期放在环境变量中，环境变量只用于首次初始化

> **实现说明**：CSRF 防护使用 `requireSameOriginRequest` 校验 `Origin` + `Sec-Fetch-Site` 头（浏览器自动设置，JavaScript 无法伪造），替代设计中的 CSRF token 方案。等效安全级别，无额外 token 管理开销。安全方法（GET/HEAD/OPTIONS）直接放行；有 `Origin` 头时校验同源；无 `Origin` 头时校验 `Sec-Fetch-Site` 为 `same-origin` / `same-site` / `none`。

### 12.3 关键边界

- 私有内容不得进入公开搜索索引、RSS、sitemap。
- 撤回公开后必须失效旧缓存。
- 密码分享不得公共缓存。
- 后台预览必须 no-store。
- AI API 必须要求管理员 session。
- 构建 webhook 如果存在必须有 secret。
- Markdown/HTML 渲染必须 sanitize，不只删除 `<script>`。

---

## 13. 媒体与文件存储

图片、附件、PDF 不放 Turso。

推荐：

```txt
生产：Cloudflare R2 或 S3 兼容存储，Bucket 默认私有
本地：文件系统 adapter
数据库：保存 media metadata、object key、公开变体信息
```

```sql
CREATE TABLE media_assets (
  id                TEXT PRIMARY KEY,
  owner_content_id  TEXT,
  filename          TEXT NOT NULL,
  mime_type         TEXT NOT NULL,
  size              INTEGER NOT NULL,
  original_sha256   TEXT NOT NULL,
  source_object_key TEXT NOT NULL,
  visibility        TEXT NOT NULL DEFAULT 'private',
  width             INTEGER,
  height            INTEGER,
  created_at        INTEGER NOT NULL
);

> **实现说明**：代码中 `media_assets` 表字段命名采用 camelCase 惯例——`mime_type` → `contentType`、`size` → `byteSize`、`original_sha256` → `sha256`；时间字段使用 `created_at` + `updated_at`（设计仅 `created_at`）。`visibility`（default 'private'）和 `owner_content_id`（nullable）已于 v2.4 对齐补齐。source asset 默认且长期保持 private；公开门禁由 `media_variants.is_public` 控制，只有发布快照正文引用到的变体会被标记公开。`owner_content_id` 用于追溯 embedded media 所属 content item。

CREATE TABLE media_variants (
  id            TEXT PRIMARY KEY,
  media_id      TEXT NOT NULL REFERENCES media_assets(id),
  variant       TEXT NOT NULL, -- thumb | grid | article | original_public
  object_key    TEXT NOT NULL,
  public_url    TEXT,
  width         INTEGER,
  height        INTEGER,
  format        TEXT,
  created_at    INTEGER NOT NULL
);
```

### 13.1 私有源文件与公开变体

媒体采用成熟内容系统常见的边界：

```txt
source_object_key = 私有源文件
media_variants = 公开渲染所需的派生资源
```

规则：

- 上传到草稿或私有内容的原始文件默认私有。
- `source_object_key` 必须由系统生成，不能只依赖用户上传的原始文件名。
- 私有预览使用短期签名 URL 或鉴权代理。
- 内容发布为 public 时，为关联媒体生成或标记公开变体。
- 原始 source asset 不需要转为 public；公开页面只依赖发布流程放行的 variant。
- 公开页面只引用公开变体 URL，不直接暴露私有源文件。
- 内容撤回私有时，公开变体需要失效、删除或转为不可访问。
- 第一版可以不做完整 authenticated media proxy，但私有预览必须使用短期 signed URL 或后端鉴权转发；公开页面仍只能引用公开变体，不能直连私有源文件。

推荐 object key：

```txt
media/source/{sha256_prefix}/{asset_id}-{safe_filename}
media/variants/{asset_id}/{variant}.{ext}
```

`filename` 只保留展示和下载语义，`original_sha256` 用于恢复、去重和冲突检测，`source_object_key` 才是对象存储中的真实地址。

### 13.2 图片尺寸与多图性能

动态/絮语的多图网格不能依赖原图直出。

规则：

- 上传时读取并保存 `width`、`height`、`mime_type`、`size`。
- 前台图片组件根据 `media_variants` 输出 `srcset`、`sizes`、宽高占位，避免 CLS。
- 长期不依赖 Astro/Sharp 作为唯一图片优化方案。
- Vercel Node 环境可使用 Sharp 生成变体。
- Cloudflare 目标环境优先使用 Cloudflare Images、Image Resizing、R2 预裁剪或上传时生成变体。

### 13.3 存储适配器

用 adapter 抽象不同运行时：

```ts
interface MediaStorage {
  putPrivateSource(file): Promise<MediaAsset>
  getSignedUrl(mediaId): Promise<string>
  createPublicVariant(mediaId, variant): Promise<MediaVariant>
  revokePublicVariants(mediaId): Promise<void>
}
```

这样第一版可以先实现 R2/S3，后续迁移 Cloudflare Images 或本地开发文件系统时不改业务模型。

---

## 14. AI、思维导图与知识图谱

### 14.1 AI 写作辅助

保留面向个人写作的轻量 AI 辅助：

- 摘要
- 改写
- 扩写
- 续写
- 翻译
- 语气调整

所有 AI API：

- 必须管理员认证
- 限制输入长度
- 记录 token 用量
- 支持流式输出

### 14.2 分析结果表

思维导图、知识图谱、摘要建议使用统一表：

```sql
CREATE TABLE content_analysis (
  id             TEXT PRIMARY KEY,
  content_id     TEXT NOT NULL REFERENCES content_items(id),
  kind           TEXT NOT NULL, -- summary | mindmap | knowledge_graph
  data_json      TEXT NOT NULL,
  content_hash   TEXT NOT NULL,
  model          TEXT,
  generated_at   INTEGER NOT NULL
);
```

### 14.3 content hash 缓存

生成结果按内容 hash 管理：

```txt
hash(title + content_md)
若 hash 与已生成记录一致 -> 复用旧结果
若 hash 不一致 -> 标记 stale，管理员可重新生成
```

内容更新后不自动重算，避免浪费 AI 额度。

### 14.4 Astro 迁移方式

- 生成接口在 Astro API Route 中实现。
- 结果存在 Turso。
- 公开页只读取已生成结果。
- 知识图谱和思维导图作为 React Island 加载。
- 使用 `client:visible` 或用户打开标签页后再加载，避免公开页面首屏 JS 过大。

---

## 15. 部署方案

### 15.1 Vercel

优点：

- Node/serverless 兼容性较好
- better-auth、AI SDK、部分 Node 包更少踩坑
- Astro SSR 部署省心

适合第一版快速落地。

### 15.2 Cloudflare Pages / Workers

优点：

- CDN 和 Cache API 强
- R2 集成自然
- 适合 SSR + 边缘缓存模型

注意：

- Workers 对 Node API 有限制。
- bcrypt、某些 ORM/AI 包需要确认兼容。
- Turso/libsql client 要选择 edge/fetch 兼容方式。

### 15.3 推荐顺序

第一版：

```txt
Vercel + Turso + R2/Cloudinary
```

功能稳定后：

```txt
Cloudflare Pages/Workers + Turso + R2
```

### 15.4 运行时兼容基线

即使第一版部署在 Vercel，也按未来可迁移到 Cloudflare Workers 的约束选型。

规则：

- 密码哈希、签名、随机数优先使用 Web Crypto 或 edge-compatible 实现。
- 避免 native `bcrypt`、Node-only crypto、Node-only SQLite driver。
- Turso/libsql client 选择 fetch/edge 兼容版本。
- Drizzle 使用 SQLite/libsql 方言时避免 Node-only 连接方式。
- better-auth 若引入 Node-only 依赖，需要通过 adapter 包装或替换实现。
- 图片处理不绑定 Sharp；Sharp 只能作为 Node 环境下的一个 variant generator。

必须抽象的适配器：

```txt
AuthAdapter
PasswordHasher
DbClient
MediaStorage
ImageVariantGenerator
CacheInvalidator
JobRunner
```

Phase 1 就应增加 Cloudflare build smoke check，哪怕正式部署仍在 Vercel。

---

## 16. 开发计划

### Phase 1：基础架构

- Astro + React + Tailwind 初始化
- Turso + Drizzle schema
- 单管理员认证
- 内容基础表
- 内容生命周期状态机
- 运行时适配器边界
- Cloudflare build smoke check
- SSR 公开页面读取 Turso
- 基础缓存头

### Phase 2：内容核心

- 博客 CRUD
- 知识库树 CRUD
- 动态 CRUD
- PlateJS 编辑器
- Markdown 序列化
- Markdown serializer golden tests
- 离线资产包导出契约
- 草稿/发布版本分离
- 公开快照读取边界
- canonical slug 发布边界
- 公开标签快照或 public index
- 后台状态隔离边界
- slug 与重定向
- 知识库 folder 不参与公开 URL
- 公开/私有/非公开分享

### Phase 3：媒体与搜索

- R2/S3 存储 adapter
- 私有源文件 + 公开变体模型
- 对象存储 key 生成与 hash 去重
- 图片变体与 `srcset`
- 媒体库
- 图片拖拽上传
- 公开搜索索引
- 后台搜索
- RSS / sitemap
- Markdown/JSON 基础导出

### Phase 4：缓存与安全强化

- CDN 缓存封装
- 按内容失效缓存
- 缓存失效事件表
- 更新保护窗口
- guard 快速层与版本化缓存 key
- 后台任务队列
- jobs 原子抢锁、lease 与 dedupe key
- 撤回公开安全流程
- 私有媒体策略
- XSS sanitize
- 速率限制
- 审计日志

### Phase 5：AI 与可视化

- AI 写作助手
- 摘要生成
- 思维导图生成与展示
- 知识图谱生成与展示
- content hash stale 检测

### Phase 6：导入导出与打磨

- 全量 Markdown 导出
- JSON 备份导出
- 内容导入
- 本地恢复演练
- 媒体 manifest 导入冲突 dry-run
- 版本恢复
- 性能审计
- 部署文档

---

## 17. 风险与边界

### 17.1 主要风险

| 风险 | 应对 |
|------|------|
| CDN 缓存导致旧公开内容残留 | 发布、修改、撤回时统一失效相关缓存 |
| 缓存失效事件处理失败 | 失效事件可重试，公开响应设置短 TTL 兜底 |
| CDN purge 与数据库副本延迟导致旧内容回填 | 使用 `content_update_guards` 短期 no-store 和版本标记 |
| guard 判断导致边缘请求穿透主库 | SQL guard 只做事实源，热路径使用短 TTL 快速层和版本化缓存 key |
| 草稿内容误入公开页 | 公开详情、列表、RSS、sitemap、搜索索引都只读取发布快照 |
| 草稿标题/摘要/封面污染公开索引 | `content_items` 当前态只做门禁，公开展示字段来自 `published_revision_id` |
| 草稿 slug 提前污染公开路由 | `content_items.slug` 只在发布事务中更新，草稿 slug 暂存为 pending change |
| slug 修改造成旧链接失效 | 发布时写入 `content_redirects` 并返回 301 |
| 知识库移动导致 URL 变化 | canonical URL 绑定 `node_slug` 或 content slug，不绑定树路径 |
| 知识库 folder 改名导致子页面重定向风暴 | folder 不参与公开 URL，只有 article 节点拥有公开 `node_slug` |
| 私有内容进入搜索/RSS/sitemap | 公开索引只使用 `canIndexContent` |
| 草稿标签污染公开标签页/RSS/搜索 | 公开端只读取发布快照中的标签或 materialized public index |
| 私有媒体直链泄露 | Bucket 默认私有，公开页只使用发布流程生成的公开变体 |
| 恢复导入时对象存储 key 冲突 | object key 使用 asset id/hash，导入按 media manifest dry-run，禁止覆盖不同 hash 对象 |
| 多图动态加载原图过重 | 上传时记录尺寸，前台使用 media variants 和 `srcset` |
| Plate JSON 与 Markdown 不一致 | JSON 为源，Markdown 只由 serializer 生成 |
| Markdown 导出不可迁移 | Phase 2 建立 serializer golden tests 和离线资产包契约 |
| 后台拆成多个 Islands 导致状态混乱 | 后台采用单 React SPA shell |
| 后台单 SPA 全局状态导致编辑器卡顿 | 编辑器、媒体库、任务和审计日志状态物理隔离，避免 PlateJS selection 被重渲染影响 |
| AI 费用失控 | 管理员认证、长度限制、用量记录、hash 缓存 |
| 后台任务重复执行 | jobs 使用原子抢锁、lease 过期接管和 dedupe key，handler 保持幂等 |
| 版本历史膨胀 | 自动保存只保留最近 N 个，发布版本长期保留 |
| 审计日志无限增长 | 关键日志长期保留，低价值日志定期归档 |
| Cloudflare 运行时兼容 | Phase 1 建立 edge-compatible adapter 和 build smoke check |
| Turso 不是 Git 历史 | 做 Markdown/JSON 导出、revision 表和恢复演练 |

### 17.2 第一版明确不做

- 多用户协作
- 评论系统
- 复杂 RBAC
- 在线 MDX 任意组件编辑
- 全量 ISR 式构建系统
- 完整 authenticated media proxy；但私有预览仍必须使用短期 signed URL 或后端鉴权转发

---

## 总结

本方案最终定位为 Corvine 自己的产品形态：

```txt
个人内容资产工作台
+ Turso 主内容库
+ Astro SSR/CDN 缓存
+ 统一可见性与分享层
+ 公开页 React Islands 承载必要交互
+ 后台单 React App shell 承载管理工作台
+ AI 洞察辅助长期写作和知识整理
```

关键取舍：

- Turso 是主内容库，不是草稿库。
- `src/content/` 不作为博客、知识库、絮语的主存储。
- 发布不默认整站 rebuild，而是更新数据库并失效相关缓存。
- 公开/私有/分享控制是独立于内容类型的统一能力层。
- PlateJS 可用，但公开渲染以 Markdown 快照为主。
- 后台作为单 React 应用运行，避免编辑器、媒体库、任务状态和分享设置被拆散。
- 思维导图和知识图谱可以迁移，作为数据库分析结果 + React Island 展示。

> 文档版本：v2.4  
> 最后更新：2026-06-29
