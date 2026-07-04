import type { PublicContentType } from '../content/types.ts';

export type HeaderMap = Record<string, string>;

interface CacheGuardHeaderInput {
  reason: string;
  version: string;
}

interface CacheVersionHeaderInput {
  version?: string;
  guard?: CacheGuardHeaderInput;
}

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
  version,
  guard,
}: {
  contentId: string;
  type: PublicContentType;
  slug: string;
} & CacheVersionHeaderInput): HeaderMap {
  return withCacheVersionAndGuard(
    {
      'Cache-Control': guard
        ? 'private, no-store'
        : 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400',
      'Cache-Tag': formatCacheTags([
        `content:${contentId}`,
        `content-type:${type}`,
        `slug:${type}:${slug}`,
      ]),
    },
    { version, guard },
  );
}

export function sharePageCacheHeaders({
  shareCode,
  contentId,
  version,
  guard,
}: {
  shareCode: string;
  contentId: string;
} & CacheVersionHeaderInput): HeaderMap {
  return withCacheVersionAndGuard(
    {
      'Cache-Control': guard
        ? 'private, no-store'
        : 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400',
      'Cache-Tag': formatCacheTags([`share:${shareCode}`, `content:${contentId}`]),
    },
    { version, guard },
  );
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

function withCacheVersionAndGuard(
  headers: HeaderMap,
  { version, guard }: CacheVersionHeaderInput,
): HeaderMap {
  const cacheVersion = guard?.version ?? version;

  if (guard) {
    headers['X-Corvine-Cache-Guard'] = guard.reason;
  }

  if (cacheVersion) {
    headers['X-Corvine-Cache-Version'] = cacheVersion;
  }

  return headers;
}
