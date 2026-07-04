import type { APIRoute } from 'astro';
import { createContentService } from '../../../../lib/content/content-service.ts';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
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

  const service = createContentService(await getContentDatabase());
  const content = await service.listAdminContent();

  return Response.json({ content }, {
    headers: privateCacheHeaders(),
  });
};

export const POST: APIRoute = async ({ cookies, request }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const input = await request.json();
  const service = createContentService(await getContentDatabase());
  const draft = await service.createDraft(input);

  return Response.json({ content: draft }, {
    status: 201,
    headers: privateCacheHeaders(),
  });
};
