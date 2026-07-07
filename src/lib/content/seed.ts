import type { ContentItem, ContentShare } from './types.ts';

export const contentItems: ContentItem[] = [
  {
    id: 'post-edge-cache',
    type: 'post',
    slug: 'edge-cache-journal',
    title: '边缘缓存里的写作节奏',
    subtitle: '把发布动作变成可恢复、可失效、可观察的内容事件',
    status: 'published',
    visibility: 'public',
    listed: true,
    publishedAt: '2026-06-29T09:30:00.000Z',
    updatedAt: '2026-06-29T09:30:00.000Z',
    createdAt: '2026-06-29T09:30:00.000Z',
    excerpt:
      'Corvine 的公开页不追求整站 rebuild，而是让数据库、发布快照和缓存标签共同守住内容一致性。',
    readingMinutes: 5,
    tags: ['Astro', '缓存', '内容系统'],
    category: '架构札记',
    series: 'Corvine 内核',
    body: [
      {
        type: 'paragraph',
        text:
          '公开页面的速度不只来自构建期静态文件，也来自稳定的发布快照和清晰的缓存失效边界。',
      },
      {
        type: 'paragraph',
        text:
          '在这个模型里，编辑草稿不会改变线上版本；发布时创建不可变 revision，并把需要失效的列表、详情、RSS 与搜索索引登记为事件。',
      },
      {
        type: 'list',
        items: [
          '详情页读取 published revision，而不是编辑中的 current body。',
          '首页、标签页和 RSS 只消费可索引内容。',
          '撤回公开内容时，数据库状态和缓存失效同时生效。',
        ],
      },
    ],
  },
  {
    id: 'kb-durable-slugs',
    type: 'knowledge',
    slug: 'durable-slugs',
    title: '知识库 URL 不跟着文件夹移动',
    subtitle: 'folder 负责组织，article slug 负责公开身份',
    status: 'published',
    visibility: 'public',
    listed: true,
    publishedAt: '2026-06-28T14:10:00.000Z',
    updatedAt: '2026-06-28T14:10:00.000Z',
    createdAt: '2026-06-28T14:10:00.000Z',
    excerpt:
      '知识节点可以被整理、拖拽、重命名，但公开 canonical URL 必须锚定稳定身份。',
    readingMinutes: 4,
    tags: ['知识库', 'URL', '长期维护'],
    body: [
      {
        type: 'paragraph',
        text:
          '知识库的树形结构适合表达当前的整理方式，但整理方式会变化。公开 URL 如果绑定树路径，移动节点就会制造一串不必要的重定向。',
      },
      {
        type: 'paragraph',
        text:
          'Corvine 把 folder 视为后台组织能力，把 article node slug 视为公开身份。面包屑可以变化，canonical URL 不变。',
      },
      {
        type: 'list',
        items: [
          'folder 不参与 canonical URL。',
          'article 节点使用 /kb/p/:slug。',
          '旧路径只作为 alias 或 redirect，而不是事实源。',
        ],
      },
    ],
  },
  {
    id: 'dyn-rain-note',
    type: 'dynamic',
    slug: 'rain-note',
    title: '雨后散步时记下的三件小事',
    status: 'published',
    visibility: 'public',
    listed: true,
    publishedAt: '2026-06-27T20:15:00.000Z',
    updatedAt: '2026-06-27T20:15:00.000Z',
    createdAt: '2026-06-27T20:15:00.000Z',
    excerpt:
      '一条轻量动态：路灯、湿润的砖面、还有临时冒出来的写作标题。',
    readingMinutes: 1,
    tags: ['动态', '日常'],
    location: '河岸步道',
    body: [
      {
        type: 'paragraph',
        text:
          '路面反光时，城市会短暂地像一张还没写完的草稿。适合把零碎念头先收进来，晚点再决定它是不是一篇长文。',
      },
    ],
  },
  {
    id: 'post-private-draft',
    type: 'post',
    slug: 'private-draft',
    title: '还没准备公开的编辑器笔记',
    status: 'draft',
    visibility: 'private',
    listed: false,
    updatedAt: '2026-06-30T08:00:00.000Z',
    createdAt: '2026-06-30T08:00:00.000Z',
    excerpt: '草稿内容只应存在于后台和私有预览里。',
    readingMinutes: 2,
    tags: ['内部'],
    body: [
      {
        type: 'paragraph',
        text: '这条 seed 用来证明草稿不会进入公开列表、RSS 或搜索索引。',
      },
    ],
  },
  {
    id: 'kb-unlisted-field-note',
    type: 'knowledge',
    slug: 'field-note-share',
    title: '只通过链接分享的字段笔记',
    status: 'published',
    visibility: 'unlisted',
    listed: false,
    publishedAt: '2026-06-26T12:00:00.000Z',
    updatedAt: '2026-06-26T12:00:00.000Z',
    createdAt: '2026-06-26T12:00:00.000Z',
    excerpt: '非公开分享可以访问，但不能进入公开索引。',
    readingMinutes: 3,
    tags: ['分享', '私密'],
    body: [
      {
        type: 'paragraph',
        text: '这条内容用于验证 unlisted 语义：有效分享可见，公开索引不可见。',
      },
    ],
  },
];

export const contentShares: ContentShare[] = [
  {
    id: 'share-field-note-active',
    contentId: 'kb-unlisted-field-note',
    shareCode: 'field-note-7gk2',
    enabled: true,
    listed: false,
    passwordProtected: false,
    createdAt: '2025-08-19T12:00:00.000Z',
    updatedAt: '2025-08-19T12:00:00.000Z',
  },
  {
    id: 'share-field-note-expired',
    contentId: 'kb-unlisted-field-note',
    shareCode: 'expired-field-note',
    enabled: true,
    listed: false,
    passwordProtected: false,
    expiresAt: '2025-01-01T00:00:00.000Z',
    createdAt: '2024-12-20T08:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
  },
];
