import { contentItems } from './seed.ts';
import type {
  ContentItem,
  ContentShare,
  PublicContentType,
  ViewContentInput,
} from './types.ts';

export type ContentViewer = 'anonymous' | 'admin';

export interface EditContentInput {
  user?: 'admin' | 'anonymous';
  content: {
    status: 'draft' | 'published' | 'revoked' | 'archived';
    publishedRevisionId?: string;
  };
}

export function canEditContent({ user }: EditContentInput): boolean {
  return user === 'admin';
}

export function canPublishContent({ user }: EditContentInput): boolean {
  return user === 'admin';
}

export interface MediaAccessSubject {
  kind: 'source' | 'variant';
  isPublic?: boolean;
}

export interface MediaAccessInput {
  user?: ContentViewer;
  media: MediaAccessSubject;
  share?: ContentShare;
  now?: Date;
}

export function canAccessMedia({
  user = 'anonymous',
  media,
  share,
  now = new Date(),
}: MediaAccessInput): boolean {
  if (user === 'admin') {
    return true;
  }

  if (media.kind === 'source') {
    return false;
  }

  if (media.isPublic) {
    return true;
  }

  return Boolean(share && isActiveShareRecord(share, now));
}

export function canIndexContent(content: ContentItem): boolean {
  return (
    content.status === 'published' &&
    content.visibility === 'public' &&
    content.listed
  );
}

export function canViewContent({
  content,
  share,
  viewer = 'anonymous',
  now = new Date(),
}: ViewContentInput): boolean {
  if (viewer === 'admin') {
    return true;
  }

  if (content.status !== 'published') {
    return false;
  }

  if (content.visibility === 'public') {
    return true;
  }

  if (content.visibility === 'unlisted') {
    return isActiveShareForContent(content, share, now);
  }

  return false;
}

export function getListedContent(type?: PublicContentType): ContentItem[] {
  return contentItems
    .filter((content) => canIndexContent(content))
    .filter((content) => (type ? content.type === type : true))
    .toSorted((left, right) => {
      const leftTime = Date.parse(left.publishedAt ?? left.updatedAt);
      const rightTime = Date.parse(right.publishedAt ?? right.updatedAt);

      return rightTime - leftTime;
    });
}

export function getViewableContent(type?: PublicContentType): ContentItem[] {
  return contentItems
    .filter((content) => canViewContent({ content }))
    .filter((content) => (type ? content.type === type : true));
}

export function getStaticContentPaths(type: PublicContentType): Array<{ params: { slug: string } }> {
  return getViewableContent(type).map((content) => ({
    params: { slug: content.slug },
  }));
}

export function getContentByTypeAndSlug(
  type: PublicContentType,
  slug: string,
): ContentItem | undefined {
  return contentItems.find(
    (content) =>
      content.type === type &&
      content.slug === slug &&
      canViewContent({ content }),
  );
}

export function getPublicPath(content: ContentItem): string {
  switch (content.type) {
    case 'post':
      return `/blog/${content.slug}/`;
    case 'knowledge':
      return `/kb/p/${content.slug}/`;
    case 'dynamic':
      return `/dynamics/${content.slug}/`;
  }
}

function isActiveShareForContent(
  content: ContentItem,
  share: ContentShare | undefined,
  now: Date,
): boolean {
  if (!share || share.contentId !== content.id) {
    return false;
  }

  return isActiveShareRecord(share, now);
}

function isActiveShareRecord(share: ContentShare, now: Date): boolean {
  if (!share.enabled || share.revokedAt) {
    return false;
  }

  if (share.expiresAt && Date.parse(share.expiresAt) <= now.getTime()) {
    return false;
  }

  return true;
}
