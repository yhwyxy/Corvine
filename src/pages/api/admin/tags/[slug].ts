import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../lib/auth/request-guard.ts';
import {
  createTagService,
  TagDeleteConflictError,
  TagNotFoundError,
  type TagVisibility,
} from '../../../../lib/content/tag-service.ts';
import { getContentDatabase } from '../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../lib/http/cache.ts';

export const PATCH: APIRoute = async ({ cookies, params, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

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

  const input = await request.json().catch(() => ({}));
  const visibility = readRequiredVisibility(input.visibility);

  if (!visibility || typeof input.name !== 'string') {
    return Response.json({ error: 'Tag name and visibility are required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  try {
    const tag = await createTagService(await getContentDatabase()).updateTag(params.slug, {
      name: input.name,
      visibility,
    });

    return Response.json({ tag }, { headers: privateCacheHeaders() });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Tag could not be updated';
    return Response.json({ error: message }, {
      status: error instanceof TagNotFoundError ? 404 : 400,
      headers: privateCacheHeaders(),
    });
  }
};

export const DELETE: APIRoute = async ({ cookies, params, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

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

  const input = await request.json().catch(() => ({}));

  if (typeof input.expectedContentCount !== 'number') {
    return Response.json({ error: 'Expected content count is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  try {
    const deleted = await createTagService(await getContentDatabase()).deleteTag(params.slug, {
      expectedContentCount: input.expectedContentCount,
    });

    return Response.json({ deleted }, { headers: privateCacheHeaders() });
  } catch (error) {
    if (error instanceof TagDeleteConflictError) {
      return Response.json({
        error: error.message,
        preview: error.preview,
      }, {
        status: 409,
        headers: privateCacheHeaders(),
      });
    }

    const message = error instanceof Error ? error.message : 'Tag could not be deleted';
    return Response.json({ error: message }, {
      status: error instanceof TagNotFoundError ? 404 : 400,
      headers: privateCacheHeaders(),
    });
  }
};

function readRequiredVisibility(value: unknown): TagVisibility | undefined {
  return value === 'public' || value === 'internal' ? value : undefined;
}
