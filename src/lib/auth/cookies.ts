import type { AstroCookies } from 'astro';
import type { AdminLogin } from './admin-auth.ts';

export const adminSessionCookieName = 'corvine_session';

export function setAdminSessionCookie(cookies: AstroCookies, login: AdminLogin): void {
  cookies.set(adminSessionCookieName, login.token, {
    httpOnly: true,
    secure: Boolean(import.meta.env?.PROD),
    sameSite: 'lax',
    path: '/',
    expires: new Date(login.expiresAt),
  });
}

export function getAdminSessionToken(cookies: AstroCookies): string | undefined {
  return cookies.get(adminSessionCookieName)?.value;
}

export function clearAdminSessionCookie(cookies: AstroCookies): void {
  cookies.delete(adminSessionCookieName, { path: '/' });
}
