import type { APIRoute } from 'astro';
import { createAuditLogService, getAuditRequestContext } from '../../../../lib/audit/audit-log.ts';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../lib/auth/request-guard.ts';
import { getContentDatabase } from '../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../lib/http/cache.ts';
import { getMediaService } from '../../../../lib/media/runtime.ts';
import {
  isVariantPipelineImage,
  readImageMetadata,
} from '../../../../lib/media/image-variants.ts';
import {
  getMediaUploadLimits,
  validateImagePixelCount,
  validateUploadByteSize,
} from '../../../../lib/media/upload-limits.ts';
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

export const POST: APIRoute = async ({ clientAddress, cookies, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

  const session = await requireAdminSession(cookies);

  if (!session) {
    return unauthenticatedResponse();
  }

  let form: FormData;

  try {
    form = await request.formData();
  } catch (error) {
    if (isRequestBodyLimitError(error)) {
      return Response.json({ error: 'upload_too_large' }, {
        status: 413,
        headers: privateCacheHeaders(),
      });
    }

    throw error;
  }
  const file = form.get('file');

  if (!(file instanceof File)) {
    return Response.json({ error: 'Media file is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const limits = getMediaUploadLimits();
  const byteSizeError = validateUploadByteSize(file.size, limits);

  if (byteSizeError) {
    return Response.json({ error: byteSizeError }, {
      status: 413,
      headers: privateCacheHeaders(),
    });
  }

  const body = new Uint8Array(await file.arrayBuffer());

  if (isVariantPipelineImage(file.type)) {
    try {
      const metadata = await readImageMetadata(body, limits);
      const imageSizeError = validateImagePixelCount(metadata.width, metadata.height, limits);

      if (imageSizeError) {
        return Response.json({ error: imageSizeError }, {
          status: 413,
          headers: privateCacheHeaders(),
        });
      }
    } catch {
      return Response.json({ error: 'invalid_image' }, {
        status: 400,
        headers: privateCacheHeaders(),
      });
    }
  }

  const service = await getMediaService();
  const asset = await service.createSourceAsset({
    filename: file.name,
    contentType: file.type || 'application/octet-stream',
    body,
    altText: optionalText(form.get('altText')),
    width: optionalInteger(form.get('width')),
    height: optionalInteger(form.get('height')),
  });
  const database = await getContentDatabase();

  await createAuditLogService(database).recordAuditLog({
    action: 'media.upload',
    outcome: 'success',
    actorId: session.user.id,
    actorEmail: session.user.email,
    entityType: 'media_asset',
    entityId: asset.id,
    metadata: {
      filename: asset.filename,
      contentType: asset.contentType,
      byteSize: asset.byteSize,
    },
    ...getAuditRequestContext(request, clientAddress),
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

function isRequestBodyLimitError(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith('Body size limit exceeded:');
}
