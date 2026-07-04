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

function isSystemMediaPath(pathname: string): boolean {
  return /^\/media\/[^/]+\/[^/]+$/.test(pathname);
}
