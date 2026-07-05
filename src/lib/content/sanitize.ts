export function sanitizeContentImageUrl(value: string): string | undefined {
  let url: URL;

  try {
    url = new URL(value, 'https://corvine.local');
  } catch {
    return undefined;
  }

  if (url.origin === 'https://corvine.local') {
    return isSystemMediaPath(url.pathname) ? url.pathname : undefined;
  }

  if (url.protocol === 'http:' || url.protocol === 'https:') {
    return url.href;
  }

  return undefined;
}

export function sanitizeInternalContentHref(value: string): string | undefined {
  let url: URL;

  try {
    url = new URL(value, 'https://corvine.local');
  } catch {
    return undefined;
  }

  if (url.origin !== 'https://corvine.local') {
    return undefined;
  }

  if (url.pathname.startsWith('/admin/') || url.pathname.startsWith('/api/')) {
    return undefined;
  }

  return `${url.pathname}${url.search}${url.hash}`;
}

function isSystemMediaPath(pathname: string): boolean {
  return /^\/media\/[^/]+\/[^/]+$/.test(pathname);
}
