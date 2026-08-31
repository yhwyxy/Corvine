import type { APIRoute } from 'astro';
import { createAdminAuth } from '../../../lib/auth/admin-auth.ts';
import { requireSameOriginRequest } from '../../../lib/auth/request-guard.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';
import {
  adminBootstrapLimiter,
  createRateLimitedResponse,
  getClientRateLimitKey,
} from '../../../lib/security/rate-limit.ts';

export const POST: APIRoute = async ({ clientAddress, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

  const rateLimit = await adminBootstrapLimiter.consume(
    getClientRateLimitKey(request, 'admin-bootstrap', clientAddress),
  );

  if (!rateLimit.allowed) {
    return createRateLimitedResponse(rateLimit);
  }

  const email = process.env.CORVINE_ADMIN_EMAIL;
  const password = process.env.CORVINE_ADMIN_PASSWORD;

  if (!email || !password) {
    return Response.json(
      { error: 'CORVINE_ADMIN_EMAIL and CORVINE_ADMIN_PASSWORD are required' },
      { status: 400 },
    );
  }

  const database = await getContentDatabase();
  const existing = await database.client.execute('SELECT COUNT(*) AS total FROM users');

  if (Number(existing.rows[0]?.total ?? 0) > 0) {
    return Response.json({ error: 'Admin already exists' }, { status: 409 });
  }

  const auth = createAdminAuth(database);
  const user = await auth.bootstrapAdmin({ email, password });

  return Response.json({
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
    },
  });
};
