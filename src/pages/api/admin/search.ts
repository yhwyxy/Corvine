import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../lib/auth/require-admin.ts';
import { createContentService } from '../../../lib/content/content-service.ts';
import { searchAdminContent } from '../../../lib/content/search-service.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ cookies, url }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const service = createContentService(await getContentDatabase());
  const content = await service.listAdminContent();
  const query = url.searchParams.get('q') ?? '';

  return Response.json({ items: searchAdminContent(content, query) }, {
    headers: privateCacheHeaders(),
  });
};

