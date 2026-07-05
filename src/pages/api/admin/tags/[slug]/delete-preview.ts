import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../../lib/auth/require-admin.ts';
import { createTagService, TagNotFoundError } from '../../../../../lib/content/tag-service.ts';
import { getContentDatabase } from '../../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ cookies, params }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  if (!params.slug) {
    return Response.json({ error: 'Tag slug is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  try {
    const preview = await createTagService(await getContentDatabase()).previewDeleteTag(params.slug);
    return Response.json({ preview }, { headers: privateCacheHeaders() });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Tag delete preview failed';
    return Response.json({ error: message }, {
      status: error instanceof TagNotFoundError ? 404 : 400,
      headers: privateCacheHeaders(),
    });
  }
};
