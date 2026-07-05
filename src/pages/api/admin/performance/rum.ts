import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { getContentDatabase } from '../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../lib/http/cache.ts';
import { createRumOperationsModel } from '../../../../lib/performance/rum-operations.ts';
import { createRumService } from '../../../../lib/performance/rum-service.ts';

export const GET: APIRoute = async ({ cookies, request }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const url = new URL(request.url);
  const aggregate = await createRumService(await getContentDatabase()).aggregateMetrics({
    from: optionalIso(url.searchParams.get('from')),
    to: optionalIso(url.searchParams.get('to')),
    path: optionalPath(url.searchParams.get('path')),
  });

  return Response.json({
    model: createRumOperationsModel({ aggregate }),
  }, { headers: privateCacheHeaders() });
};

function optionalIso(value: string | null): string | undefined {
  return value && !Number.isNaN(Date.parse(value)) ? value : undefined;
}

function optionalPath(value: string | null): string | undefined {
  return value && value.startsWith('/') ? value : undefined;
}
