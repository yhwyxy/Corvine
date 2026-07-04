import { canIndexContent, getPublicPath } from './policy.ts';
import type { ContentItem } from './types.ts';

export interface AdminWorkbenchActions {
  edit: string;
  publish: string;
  revisions: string;
  export: string;
  share: string;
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
      knowledgeTree: '/api/admin/knowledge/tree',
    },
  }));
}
