import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../../lib/auth/require-admin.ts';
import { canAccessMedia } from '../../../../../lib/content/policy.ts';
import { privateCacheHeaders } from '../../../../../lib/http/cache.ts';
import {
  getMediaService,
  getMediaStorage,
} from '../../../../../lib/media/runtime.ts';

export const GET: APIRoute = async ({ cookies, params }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const id = params.id;

  if (!id) {
    return Response.json({ error: 'Media asset not found' }, {
      status: 404,
      headers: privateCacheHeaders(),
    });
  }

  const service = await getMediaService();
  const asset = await service.getAsset(id);

  if (!asset || !canAccessMedia({ user: 'admin', media: { kind: 'source' } })) {
    return Response.json({ error: 'Media asset not found' }, {
      status: 404,
      headers: privateCacheHeaders(),
    });
  }

  const body = await getMediaStorage().getObject(asset.sourceObjectKey);
  const responseBody = new ArrayBuffer(body.byteLength);
  new Uint8Array(responseBody).set(body);

  return new Response(responseBody, {
    headers: {
      ...privateCacheHeaders(),
      'Content-Type': asset.contentType,
      'X-Corvine-Media-Access': 'admin-source-proxy',
    },
  });
};
