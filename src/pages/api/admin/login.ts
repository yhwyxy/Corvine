import type { APIRoute } from 'astro';
import { createAuditLogService, getAuditRequestContext } from '../../../lib/audit/audit-log.ts';
import { createAdminAuth } from '../../../lib/auth/admin-auth.ts';
import { setAdminSessionCookie } from '../../../lib/auth/cookies.ts';
import { requireSameOriginRequest } from '../../../lib/auth/request-guard.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';
import {
  adminLoginFailureLimiter,
  createRateLimitedResponse,
  getLoginRateLimitKey,
} from '../../../lib/security/rate-limit.ts';

export const POST: APIRoute = async ({ clientAddress, cookies, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

  const { email, password } = await request.json().catch(() => ({}));

  if (typeof email !== 'string' || typeof password !== 'string') {
    return Response.json({ error: 'Email and password are required' }, { status: 400 });
  }

  const rateLimitKey = getLoginRateLimitKey(request, email, clientAddress);
  const rateLimit = await adminLoginFailureLimiter.check(rateLimitKey);

  if (!rateLimit.allowed) {
    return createRateLimitedResponse(rateLimit);
  }

  const database = await getContentDatabase();
  const auth = createAdminAuth(database);
  await auth.cleanupExpiredSessions();
  const login = await auth.login({ email, password });

  if (!login) {
    const failedAttempt = await adminLoginFailureLimiter.consume(rateLimitKey);

    if (!failedAttempt.allowed) {
      return createRateLimitedResponse(failedAttempt);
    }

    await createAuditLogService(database).recordAuditLog({
      action: 'auth.login.failure',
      outcome: 'failure',
      actorEmail: email.toLowerCase(),
      entityType: 'user',
      metadata: { reason: 'invalid_credentials' },
      ...getAuditRequestContext(request, clientAddress),
    });

    return Response.json({ error: 'Invalid credentials' }, { status: 401 });
  }

  await adminLoginFailureLimiter.reset(rateLimitKey);
  await createAuditLogService(database).recordAuditLog({
    action: 'auth.login.success',
    outcome: 'success',
    actorEmail: email.toLowerCase(),
    entityType: 'user',
    metadata: {},
    ...getAuditRequestContext(request, clientAddress),
  });
  setAdminSessionCookie(cookies, login);

  return Response.json({ ok: true, expiresAt: login.expiresAt });
};
