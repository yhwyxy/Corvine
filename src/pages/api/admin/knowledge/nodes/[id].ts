import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../../lib/auth/request-guard.ts';
import { createKnowledgeTreeService } from '../../../../../lib/content/knowledge-tree-service.ts';
import { getContentDatabase } from '../../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../../lib/http/cache.ts';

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
    return Response.json({ error: 'Knowledge node id is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const service = createKnowledgeTreeService(await getContentDatabase());

  try {
    const node = await service.updateNode(params.id, await request.json());

    return Response.json({ node }, {
      headers: privateCacheHeaders(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Knowledge node could not be updated';

    return Response.json({ error: message }, {
      status: message === 'Knowledge node not found' ? 404 : 400,
      headers: privateCacheHeaders(),
    });
  }
};

export const DELETE: APIRoute = async ({ cookies, params, request }) => {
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
    return Response.json({ error: 'Knowledge node id is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const service = createKnowledgeTreeService(await getContentDatabase());

  try {
    await service.deleteNode(params.id);

    return new Response(null, {
      status: 204,
      headers: privateCacheHeaders(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Knowledge node could not be deleted';

    return Response.json({ error: message }, {
      status: message === 'Knowledge node not found' ? 404 : 400,
      headers: privateCacheHeaders(),
    });
  }
};
