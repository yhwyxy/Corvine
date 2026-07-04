import type { APIRoute } from 'astro';
import { createAdminAuth } from '../../../lib/auth/admin-auth.ts';
import { getAdminSessionToken } from '../../../lib/auth/cookies.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';

export const GET: APIRoute = async ({ cookies }) => {
  const token = getAdminSessionToken(cookies);

  if (!token) {
    return Response.json({ error: 'Not authenticated' }, { status: 401 });
  }

  const auth = createAdminAuth(await getContentDatabase());
  const session = await auth.getSession(token);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, { status: 401 });
  }

  return Response.json({
    user: session.user,
    expiresAt: session.expiresAt,
  });
};
