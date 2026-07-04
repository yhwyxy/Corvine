import { canIndexContent, getPublicPath } from './policy.ts';
import type { ContentItem, ContentStatus, PublicContentType } from './types.ts';

export interface AdminWorkbenchCreateAction {
  type: PublicContentType;
  label: string;
  action: string;
}

export interface AdminWorkbenchActions {
  edit: string;
  publish: string;
  revisions: string;
  export: string;
  share: string;
  archive: string;
  knowledgeTree: string;
}

export interface AdminWorkbenchRow {
  content: ContentItem;
  publicPath?: string;
  actions: AdminWorkbenchActions;
}

export interface AdminWorkbenchSummary {
  total: number;
  byStatus: Record<ContentStatus, number>;
  byType: Record<PublicContentType, number>;
}

export interface AdminWorkbenchFilters {
  status?: ContentStatus | 'all';
  type?: PublicContentType | 'all';
  query?: string;
}

export function createAdminWorkbenchRows(content: ContentItem[]): AdminWorkbenchRow[] {
  return content.map((item) => ({
    content: item,
    publicPath: canIndexContent(item) ? getPublicPath(item) : undefined,
    actions: {
      edit: `/admin/content/${item.id}/edit/`,
      publish: `/api/admin/content/${item.id}/publish`,
      revisions: `/admin/content/${item.id}/revisions/`,
      export: `/api/admin/content/${item.id}/export`,
      share: `/admin/content/${item.id}/shares/`,
      archive: `/api/admin/content/${item.id}/archive`,
      knowledgeTree: '/api/admin/knowledge/tree',
    },
  }));
}

export function filterAdminWorkbenchRows(
  rows: AdminWorkbenchRow[],
  filters: AdminWorkbenchFilters,
): AdminWorkbenchRow[] {
  const status = filters.status ?? 'all';
  const type = filters.type ?? 'all';
  const query = (filters.query ?? '').trim().toLowerCase();

  return rows.filter((row) => {
    const content = row.content;
    const matchesStatus = status === 'all' || content.status === status;
    const matchesType = type === 'all' || content.type === type;
    const matchesQuery =
      query.length === 0 ||
      [
        content.title,
        content.slug,
        content.excerpt,
        content.subtitle,
        content.category,
        content.series,
        content.location,
        ...content.tags,
      ]
        .filter((value): value is string => typeof value === 'string' && value.length > 0)
        .some((value) => value.toLowerCase().includes(query));

    return matchesStatus && matchesType && matchesQuery;
  });
}

export function createAdminWorkbenchSummary(content: ContentItem[]): AdminWorkbenchSummary {
  const summary: AdminWorkbenchSummary = {
    total: content.length,
    byStatus: {
      draft: 0,
      published: 0,
      archived: 0,
    },
    byType: {
      post: 0,
      knowledge: 0,
      dynamic: 0,
    },
  };

  for (const item of content) {
    summary.byStatus[item.status] += 1;
    summary.byType[item.type] += 1;
  }

  return summary;
}

export function createAdminWorkbenchCreateActions(): AdminWorkbenchCreateAction[] {
  return [
    { type: 'post', label: '新建长文', action: '/api/admin/content' },
    { type: 'dynamic', label: '新建动态', action: '/api/admin/content' },
    { type: 'knowledge', label: '新建知识', action: '/api/admin/content' },
  ];
}
