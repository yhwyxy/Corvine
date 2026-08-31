const defaultSiteUrl = 'https://corvine.app';

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {URL}
 */
export function resolveSiteOrigin(env = process.env) {
  const value = env.CORVINE_SITE_URL ?? defaultSiteUrl;
  let url;

  try {
    url = new URL(value);
  } catch {
    throw new Error('CORVINE_SITE_URL must be an absolute HTTP(S) origin');
  }

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error('CORVINE_SITE_URL must be an absolute HTTP(S) origin without credentials, path, query, or fragment');
  }

  return url;
}

/**
 * @param {URL} origin
 * @returns {{ protocol: string; hostname: string; port?: string }}
 */
export function createAllowedDomain(origin) {
  return {
    protocol: origin.protocol.slice(0, -1),
    hostname: origin.hostname,
    ...(origin.port ? { port: origin.port } : {}),
  };
}
