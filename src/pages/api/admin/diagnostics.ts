import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../lib/auth/require-admin.ts';
import { getRuntimeDiagnostics } from '../../../lib/config/runtime.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ cookies }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const database = await getContentDatabase();
  const diagnostics = await getRuntimeDiagnostics(database);

  return Response.json(diagnostics, {
    headers: privateCacheHeaders(),
  });
};
