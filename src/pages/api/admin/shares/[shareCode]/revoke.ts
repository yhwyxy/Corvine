import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../../lib/auth/require-admin.ts';
import { createContentShareService } from '../../../../../lib/content/share-service.ts';
import { getContentDatabase } from '../../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../../lib/http/cache.ts';

export const POST: APIRoute = async ({ cookies, params }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  if (!params.shareCode) {
    return Response.json({ error: 'Share code is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const shareService = createContentShareService(await getContentDatabase());
  const share = await shareService.revokeShare(params.shareCode);

  if (!share) {
    return Response.json({ error: 'Share not found' }, {
      status: 404,
      headers: privateCacheHeaders(),
    });
  }

  return Response.json({ share }, {
    headers: privateCacheHeaders(),
  });
};
