import type { APIRoute } from 'astro';
import {
  getMediaService,
  getMediaStorage,
} from '../../../lib/media/runtime.ts';

export const GET: APIRoute = async ({ params }) => {
  const assetId = params.assetId;
  const variantKey = params.variantKey;

  if (!assetId || !variantKey) {
    return notFoundResponse();
  }

  const service = await getMediaService();
  const variant = await service.getPublicVariant(assetId, variantKey);

  if (!variant) {
    return notFoundResponse();
  }

  const body = await getMediaStorage().getObject(variant.objectKey);
  const responseBody = new ArrayBuffer(body.byteLength);
  new Uint8Array(responseBody).set(body);

  return new Response(responseBody, {
    headers: {
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Type': variant.contentType,
    },
  });
};

function notFoundResponse(): Response {
  return new Response('Media variant not found', {
    status: 404,
    headers: {
      'Cache-Control': 'public, max-age=60',
    },
  });
}

