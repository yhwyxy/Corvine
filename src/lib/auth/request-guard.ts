import { privateCacheHeaders } from '../http/cache.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const TRUSTED_FETCH_SITES = new Set(['same-origin', 'same-site', 'none']);

export function requireSameOriginRequest(request: Request | undefined): Response | undefined {
  if (!request?.method || SAFE_METHODS.has(request.method.toUpperCase())) {
    return undefined;
  }

  const origin = request.headers.get('origin');

  if (origin) {
    return isSameOrigin(origin, request.url) ? undefined : forbiddenResponse();
  }

  const fetchSite = request.headers.get('sec-fetch-site')?.toLowerCase();

  if (!fetchSite || TRUSTED_FETCH_SITES.has(fetchSite)) {
    return undefined;
  }

  return forbiddenResponse();
}

export function requireSameOriginAdminRequest(request: Request | undefined): Response | undefined {
  if (!request) {
    return undefined;
  }

  const origin = request.headers.get('origin');

  if (origin) {
    return isSameOrigin(origin, request.url) ? undefined : forbiddenResponse();
  }

  const fetchSite = request.headers.get('sec-fetch-site')?.toLowerCase();

  if (!fetchSite || TRUSTED_FETCH_SITES.has(fetchSite)) {
    return undefined;
  }

  return forbiddenResponse();
}

function isSameOrigin(origin: string, requestUrl: string): boolean {
  try {
    return new URL(origin).origin === new URL(requestUrl).origin;
  } catch {
    return false;
  }
}

function forbiddenResponse(): Response {
  return Response.json({ error: 'Cross-site admin writes are not allowed' }, {
    status: 403,
    headers: privateCacheHeaders(),
  });
}
