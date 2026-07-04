import type { APIRoute } from 'astro';
import { createAdminAuth } from '../../../lib/auth/admin-auth.ts';
import { setAdminSessionCookie } from '../../../lib/auth/cookies.ts';
import { requireSameOriginRequest } from '../../../lib/auth/request-guard.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';
import {
  adminLoginFailureLimiter,
  createRateLimitedResponse,
  getLoginRateLimitKey,
} from '../../../lib/security/rate-limit.ts';

export const POST: APIRoute = async ({ cookies, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

  const { email, password } = await request.json().catch(() => ({}));

  if (typeof email !== 'string' || typeof password !== 'string') {
    return Response.json({ error: 'Email and password are required' }, { status: 400 });
  }

  const rateLimitKey = getLoginRateLimitKey(request, email);
  const rateLimit = adminLoginFailureLimiter.check(rateLimitKey);

  if (!rateLimit.allowed) {
    return createRateLimitedResponse(rateLimit);
  }

  const auth = createAdminAuth(await getContentDatabase());
  const login = await auth.login({ email, password });

  if (!login) {
    const failedAttempt = adminLoginFailureLimiter.consume(rateLimitKey);

    if (!failedAttempt.allowed) {
      return createRateLimitedResponse(failedAttempt);
    }

    return Response.json({ error: 'Invalid credentials' }, { status: 401 });
  }

  adminLoginFailureLimiter.reset(rateLimitKey);
  setAdminSessionCookie(cookies, login);

  return Response.json({ ok: true, expiresAt: login.expiresAt });
};
