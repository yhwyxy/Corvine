import type { AstroCookies } from 'astro';
import { createAdminAuth } from './admin-auth.ts';
import { getAdminSessionToken } from './cookies.ts';
import { getContentDatabase } from '../db/runtime.ts';

export async function requireAdminSession(cookies: AstroCookies) {
  const token = getAdminSessionToken(cookies);

  if (!token) {
    return undefined;
  }

  const auth = createAdminAuth(await getContentDatabase());
  return auth.getSession(token);
}
