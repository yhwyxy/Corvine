import type { APIRoute } from 'astro';
import { createContentService } from '../../../../lib/content/content-service.ts';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../lib/auth/request-guard.ts';
import { getContentDatabase } from '../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../lib/http/cache.ts';

export const PATCH: APIRoute = async ({ cookies, params, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  if (!params.id) {
    return Response.json({ error: 'Content id is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const service = createContentService(await getContentDatabase());
  const content = await service.updateDraft(params.id, await request.json());

  return Response.json({ content }, {
    headers: privateCacheHeaders(),
  });
};
