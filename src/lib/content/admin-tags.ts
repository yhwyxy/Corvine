import type { ListedTag, TagVisibility } from './tag-service.ts';

export interface AdminTagsFilters {
  visibility: TagVisibility | 'all';
  query: string;
}

export interface AdminTagsSummary {
  total: number;
  public: number;
  internal: number;
  assignedContent: number;
}

export interface AdminTagsPanelProps {
  initialTags: ListedTag[];
  filters: AdminTagsFilters;
  summary: AdminTagsSummary;
  endpoints: {
    list: string;
    create: string;
  };
}

export function createAdminTagsPanelProps(input: {
  tags: ListedTag[];
  filters: AdminTagsFilters;
}): AdminTagsPanelProps {
  return {
    initialTags: input.tags,
    filters: input.filters,
    summary: {
      total: input.tags.length,
      public: input.tags.filter((tag) => tag.visibility === 'public').length,
      internal: input.tags.filter((tag) => tag.visibility === 'internal').length,
      assignedContent: input.tags.reduce((total, tag) => total + tag.contentCount, 0),
    },
    endpoints: {
      list: '/api/admin/tags',
      create: '/api/admin/tags',
    },
  };
}
