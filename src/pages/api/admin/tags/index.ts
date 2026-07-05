import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../lib/auth/request-guard.ts';
import { createTagService, type TagVisibility } from '../../../../lib/content/tag-service.ts';
import { getContentDatabase } from '../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ cookies, request }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const url = new URL(request.url);
  const visibility = readVisibility(url.searchParams.get('visibility'));
  const query = url.searchParams.get('q')?.trim() ?? '';
  const tags = createTagService(await getContentDatabase());

  return Response.json({
    tags: await tags.listTags({ visibility, query }),
    filters: { visibility, query },
  }, {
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
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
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
    const tag = await createTagService(await getContentDatabase()).upsertTag({
      name: input.name,
      visibility,
    });

    return Response.json({ tag }, {
      status: 201,
      headers: privateCacheHeaders(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Tag could not be created';
    return Response.json({ error: message }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }
};

function readVisibility(value: string | null): TagVisibility | 'all' {
  return value === 'public' || value === 'internal' ? value : 'all';
}

function readRequiredVisibility(value: unknown): TagVisibility | undefined {
  return value === 'public' || value === 'internal' ? value : undefined;
}
