import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../lib/auth/request-guard.ts';
import { privateCacheHeaders } from '../../../../lib/http/cache.ts';
import { getMediaService } from '../../../../lib/media/runtime.ts';
import type { MediaAsset } from '../../../../lib/media/types.ts';

export const GET: APIRoute = async ({ cookies }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return unauthenticatedResponse();
  }

  const service = await getMediaService();
  const assets = await service.listAssets();

  return Response.json({ assets: assets.map(mediaAssetResponse) }, {
    headers: privateCacheHeaders(),
  });
};

export const POST: APIRoute = async ({ cookies, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

  const session = await requireAdminSession(cookies);

  if (!session) {
    return unauthenticatedResponse();
  }

  const form = await request.formData();
  const file = form.get('file');

  if (!(file instanceof File)) {
    return Response.json({ error: 'Media file is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const service = await getMediaService();
  const asset = await service.createSourceAsset({
    filename: file.name,
    contentType: file.type || 'application/octet-stream',
    body: new Uint8Array(await file.arrayBuffer()),
    altText: optionalText(form.get('altText')),
    width: optionalInteger(form.get('width')),
    height: optionalInteger(form.get('height')),
  });

  return Response.json({ asset: mediaAssetResponse(asset) }, {
    status: 201,
    headers: privateCacheHeaders(),
  });
};

function unauthenticatedResponse(): Response {
  return Response.json({ error: 'Not authenticated' }, {
    status: 401,
    headers: privateCacheHeaders(),
  });
}

function mediaAssetResponse(asset: MediaAsset) {
  return {
    ...asset,
    previewPath: `/api/admin/media/${encodeURIComponent(asset.id)}/source`,
  };
}

function optionalText(value: FormDataEntryValue | null): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function optionalInteger(value: FormDataEntryValue | null): number | undefined {
  if (typeof value !== 'string' || !value.trim()) {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}
