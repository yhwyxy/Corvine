import type { APIRoute } from 'astro';
import { createAdminAuth } from '../../../lib/auth/admin-auth.ts';
import { setAdminSessionCookie } from '../../../lib/auth/cookies.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';

export const POST: APIRoute = async ({ cookies, request }) => {
  const { email, password } = await request.json().catch(() => ({}));

  if (typeof email !== 'string' || typeof password !== 'string') {
    return Response.json({ error: 'Email and password are required' }, { status: 400 });
  }

  const auth = createAdminAuth(await getContentDatabase());
  const login = await auth.login({ email, password });

  if (!login) {
    return Response.json({ error: 'Invalid credentials' }, { status: 401 });
  }

  setAdminSessionCookie(cookies, login);

  return Response.json({ ok: true, expiresAt: login.expiresAt });
};
