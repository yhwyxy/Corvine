import { getPublicPath } from './policy.ts';
import type { ContentItem } from './types.ts';

export interface PublicSearchItem {
  id: string;
  type: ContentItem['type'];
  title: string;
  excerpt: string;
  path: string;
  tags: string[];
}

export interface AdminSearchItem extends PublicSearchItem {
  status: ContentItem['status'];
  visibility: ContentItem['visibility'];
}

export function createPublicSearchItems(content: ContentItem[]): PublicSearchItem[] {
  return content.map((item) => ({
    id: item.id,
    type: item.type,
    title: item.title,
    excerpt: item.excerpt,
    path: getPublicPath(item),
    tags: item.tags,
  }));
}

export function searchAdminContent(content: ContentItem[], query: string): AdminSearchItem[] {
  const normalizedQuery = normalizeSearchText(query);
  const matches = normalizedQuery
    ? content.filter((item) => normalizeSearchText(searchableText(item)).includes(normalizedQuery))
    : content;

  return matches
    .map((item) => ({
      id: item.id,
      type: item.type,
      title: item.title,
      excerpt: item.excerpt,
      path: getPublicPath(item),
      tags: item.tags,
      status: item.status,
      visibility: item.visibility,
    }))
    .sort(compareAdminSearchItems);
}

function searchableText(item: ContentItem): string {
  return [
    item.title,
    item.excerpt,
    item.tags.join(' '),
    ...item.body.map((block) => {
      switch (block.type) {
        case 'list':
          return block.items.join(' ');
        case 'image':
          return block.alt ?? '';
        default:
          return 'text' in block ? block.text : '';
      }
    }),
  ].join(' ');
}

function normalizeSearchText(value: string): string {
  return value.trim().toLowerCase();
}

function compareAdminSearchItems(a: AdminSearchItem, b: AdminSearchItem): number {
  if (a.status !== b.status) {
    return a.status === 'published' ? -1 : 1;
  }

  return a.title.localeCompare(b.title);
}

