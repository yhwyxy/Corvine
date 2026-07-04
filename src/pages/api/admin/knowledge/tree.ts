import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { createKnowledgeTreeService } from '../../../../lib/content/knowledge-tree-service.ts';
import { getContentDatabase } from '../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ cookies }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const service = createKnowledgeTreeService(await getContentDatabase());
  const tree = await service.listTree();

  return Response.json({ tree }, {
    headers: privateCacheHeaders(),
  });
};
