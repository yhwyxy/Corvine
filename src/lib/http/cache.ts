import type { PublicContentType } from '../content/types.ts';

export type HeaderMap = Record<string, string>;

export function publicListCacheHeaders({ tags }: { tags: string[] }): HeaderMap {
  return {
    'Cache-Control': 'public, max-age=0, s-maxage=60, stale-while-revalidate=300',
    'Cache-Tag': formatCacheTags(tags),
  };
}

export function contentDetailCacheHeaders({
  contentId,
  type,
  slug,
}: {
  contentId: string;
  type: PublicContentType;
  slug: string;
}): HeaderMap {
  return {
    'Cache-Control': 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400',
    'Cache-Tag': formatCacheTags([
      `content:${contentId}`,
      `content-type:${type}`,
      `slug:${type}:${slug}`,
    ]),
  };
}

export function sharePageCacheHeaders({
  shareCode,
  contentId,
}: {
  shareCode: string;
  contentId: string;
}): HeaderMap {
  return {
    'Cache-Control': 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400',
    'Cache-Tag': formatCacheTags([`share:${shareCode}`, `content:${contentId}`]),
  };
}

export function privateCacheHeaders(): HeaderMap {
  return {
    'Cache-Control': 'private, no-store',
  };
}

export function applyHeaders(response: { headers: Headers }, headers: HeaderMap): void {
  for (const [name, value] of Object.entries(headers)) {
    response.headers.set(name, value);
  }
}

function formatCacheTags(tags: string[]): string {
  return tags.map((tag) => encodeURI(tag)).join(',');
}
