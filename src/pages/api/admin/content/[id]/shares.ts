import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../../lib/auth/require-admin.ts';
import { createContentShareService } from '../../../../../lib/content/share-service.ts';
import { getContentDatabase } from '../../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../../lib/http/cache.ts';

export const POST: APIRoute = async ({ cookies, params, request }) => {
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

  const input = await request.json().catch(() => ({}));
  const shareService = createContentShareService(await getContentDatabase());

  try {
    const share = await shareService.createShare(params.id, input);

    return Response.json({ share }, {
      status: 201,
      headers: privateCacheHeaders(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Share could not be created';
    const status = message.startsWith('Content not found') ? 404 : 400;

    return Response.json({ error: message }, {
      status,
      headers: privateCacheHeaders(),
    });
  }
};
