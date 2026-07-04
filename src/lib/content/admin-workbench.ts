import { canIndexContent, getPublicPath } from './policy.ts';
import type { ContentItem, PublicContentType } from './types.ts';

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

export function createAdminWorkbenchRows(content: ContentItem[]): AdminWorkbenchRow[] {
  return content.map((item) => ({
    content: item,
    publicPath: canIndexContent(item) ? getPublicPath(item) : undefined,
    actions: {
      edit: `/admin/content/${item.id}/edit/`,
      publish: `/api/admin/content/${item.id}/publish`,
      revisions: `/api/admin/content/${item.id}/revisions`,
      export: `/api/admin/content/${item.id}/export`,
      share: `/api/admin/content/${item.id}/shares`,
      archive: `/api/admin/content/${item.id}/archive`,
      knowledgeTree: '/api/admin/knowledge/tree',
    },
  }));
}

export function createAdminWorkbenchCreateActions(): AdminWorkbenchCreateAction[] {
  return [
    { type: 'post', label: '新建长文', action: '/api/admin/content' },
    { type: 'dynamic', label: '新建动态', action: '/api/admin/content' },
    { type: 'knowledge', label: '新建知识', action: '/api/admin/content' },
  ];
}
