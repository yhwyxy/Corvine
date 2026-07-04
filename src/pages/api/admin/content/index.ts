import type { APIRoute } from 'astro';
import { createContentService } from '../../../../lib/content/content-service.ts';
import type { CreateDraftInput } from '../../../../lib/content/content-service.ts';
import type { PublicContentType } from '../../../../lib/content/types.ts';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../lib/auth/request-guard.ts';
import { getContentDatabase } from '../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ cookies }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const service = createContentService(await getContentDatabase());
  const content = await service.listAdminContent();

  return Response.json({ content }, {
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

  const service = createContentService(await getContentDatabase());

  if (isFormRequest(request)) {
    const form = await request.formData();
    const type = form.get('type');

    if (!isPublicContentType(type)) {
      return Response.json({ error: 'Content type is required' }, {
        status: 400,
        headers: privateCacheHeaders(),
      });
    }

    const draft = await service.createDraft(createDefaultDraftInput(type));

    return new Response(null, {
      status: 303,
      headers: {
        ...privateCacheHeaders(),
        Location: `/admin/content/${draft.id}/edit/`,
      },
    });
  }

  const input = await request.json();
  const draft = await service.createDraft(input);

  return Response.json({ content: draft }, {
    status: 201,
    headers: privateCacheHeaders(),
  });
};

function isFormRequest(request: Request): boolean {
  const contentType = request.headers.get('content-type') ?? '';
  return (
    contentType.includes('application/x-www-form-urlencoded') ||
    contentType.includes('multipart/form-data')
  );
}

function isPublicContentType(value: FormDataEntryValue | null): value is PublicContentType {
  return value === 'post' || value === 'knowledge' || value === 'dynamic';
}

function createDefaultDraftInput(type: PublicContentType): CreateDraftInput {
  const label = getDefaultTypeLabel(type);
  const slug = `draft-${type}-${crypto.randomUUID()}`;

  return {
    type,
    slug,
    title: `未命名${label}`,
    excerpt: `${label}草稿。`,
    readingMinutes: 1,
    tags: [],
    body: [{ type: 'paragraph', text: '' }],
  };
}

function getDefaultTypeLabel(type: PublicContentType): string {
  switch (type) {
    case 'post':
      return '长文';
    case 'knowledge':
      return '知识';
    case 'dynamic':
      return '动态';
  }
}
