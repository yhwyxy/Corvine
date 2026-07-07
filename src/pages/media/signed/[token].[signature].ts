import type { APIRoute } from 'astro';
import { verifySignedAccessToken } from '../../../lib/media/media-service.ts';
import { getMediaService, getMediaStorage } from '../../../lib/media/runtime.ts';

export const GET: APIRoute = async ({ params }) => {
  const { token, signature } = params;
  if (!token || !signature) {
    return badRequestResponse();
  }

  const secret = import.meta.env.MEDIA_SIGNING_SECRET ?? process.env.MEDIA_SIGNING_SECRET;
  if (!secret) {
    return new Response('Signing not configured', {
      status: 500,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const payload = verifySignedAccessToken(token, signature, secret);
  if (!payload) {
    return new Response('Invalid or expired link', {
      status: 403,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const service = await getMediaService();
  const variant = await service.getVariant(payload.assetId, payload.variantKey);

  if (!variant) {
    return notFoundResponse();
  }

  const body = await getMediaStorage().getObject(variant.objectKey);
  const responseBody = new ArrayBuffer(body.byteLength);
  new Uint8Array(responseBody).set(body);

  return new Response(responseBody, {
    headers: {
      'Content-Type': variant.contentType,
      'Cache-Control': 'private, max-age=3600',
    },
  });
};

function badRequestResponse(): Response {
  return new Response('Bad request', {
    status: 400,
    headers: { 'Cache-Control': 'no-store' },
  });
}

function notFoundResponse(): Response {
  return new Response('Media variant not found', {
    status: 404,
    headers: { 'Cache-Control': 'public, max-age=60' },
  });
}
