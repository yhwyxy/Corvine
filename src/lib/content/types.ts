export type ContentStatus = 'draft' | 'published' | 'archived';
export type ContentVisibility = 'private' | 'public' | 'unlisted';
export type PublicContentType = 'post' | 'knowledge' | 'dynamic';

export type ContentBlock =
  | {
      type: 'paragraph';
      text: string;
    }
  | {
      type: 'heading';
      text: string;
      level?: 2 | 3 | 4;
    }
  | {
      type: 'list';
      items: string[];
    }
  | {
      type: 'quote';
      text: string;
    }
  | {
      type: 'callout';
      text: string;
      variant?: 'info' | 'warning' | 'note';
    }
  | {
      type: 'code';
      text: string;
      lang?: string;
    }
  | {
      type: 'image';
      url: string;
      alt?: string;
    }
  | {
      type: 'table';
      headers: string[];
      rows: string[][];
    }
  | {
      type: 'mermaid';
      text: string;
    }
  | {
      type: 'math';
      text: string;
      display?: boolean;
    }
  | {
      type: 'internalLink';
      contentId: string;
      text: string;
      href: string;
    }
  | {
      type: 'custom';
      name: string;
      data: Record<string, unknown>;
    };

export interface ContentItem {
  id: string;
  type: PublicContentType;
  slug: string;
  title: string;
  subtitle?: string;
  status: ContentStatus;
  visibility: ContentVisibility;
  listed: boolean;
  publishedRevisionId?: string;
  publishedAt?: string;
  updatedAt: string;
  createdAt: string;
  excerpt: string;
  readingMinutes: number;
  tags: string[];
  body: ContentBlock[];
  category?: string;
  series?: string;
  location?: string;
}

export interface ContentShare {
  id: string;
  contentId: string;
  shareCode: string;
  enabled: boolean;
  listed: boolean;
  passwordProtected: boolean;
  expiresAt?: string;
  revokedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ViewContentInput {
  content: ContentItem;
  share?: ContentShare;
  viewer?: 'admin' | 'anonymous';
  now?: Date;
}
