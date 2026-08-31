import type { APIRoute } from 'astro';
import { createAdminAuth } from '../../../lib/auth/admin-auth.ts';
import { clearAdminSessionCookie, getAdminSessionToken } from '../../../lib/auth/cookies.ts';
import { requireSameOriginRequest } from '../../../lib/auth/request-guard.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../lib/http/cache.ts';

export const POST: APIRoute = async ({ cookies, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

  const token = getAdminSessionToken(cookies);

  if (token) {
    await createAdminAuth(await getContentDatabase()).revokeSession(token);
  }

  clearAdminSessionCookie(cookies);

  return Response.json({ ok: true }, { headers: privateCacheHeaders() });
};
