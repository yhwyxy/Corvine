import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../../lib/auth/request-guard.ts';
import { createKnowledgeTreeService } from '../../../../../lib/content/knowledge-tree-service.ts';
import { getContentDatabase } from '../../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../../lib/http/cache.ts';

export const POST: APIRoute = async ({ cookies, request }) => {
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

  const input = await request.json();
  const service = createKnowledgeTreeService(await getContentDatabase());

  try {
    const node = await service.createNode(input);

    return Response.json({ node }, {
      status: 201,
      headers: privateCacheHeaders(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Knowledge node could not be created';

    return Response.json({ error: message }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }
};
