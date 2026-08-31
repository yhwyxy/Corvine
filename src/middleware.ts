import type { MiddlewareHandler } from 'astro';
import { applySecurityHeaders } from './lib/security/security-headers.ts';

export const onRequest: MiddlewareHandler = async ({ request }, next) => {
  const response = await next();
  return applySecurityHeaders(response, new URL(request.url));
};
