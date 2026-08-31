import type { APIRoute } from 'astro';
import { createAuditLogService, getAuditRequestContext } from '../../../../../lib/audit/audit-log.ts';
import { requireAdminSession } from '../../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../../lib/auth/request-guard.ts';
import { createContentService } from '../../../../../lib/content/content-service.ts';
import { canEditContent } from '../../../../../lib/content/policy.ts';
import { getContentDatabase } from '../../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../../lib/http/cache.ts';
import { getMediaStorage } from '../../../../../lib/media/runtime.ts';

export const POST: APIRoute = async ({ clientAddress, cookies, params, request }) => {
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

  if (!params.id) {
    return Response.json({ error: 'Content id is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const database = await getContentDatabase();
  const service = createContentService(database, {
    mediaStorage: getMediaStorage(),
  });
  const existing = await service.getContent(params.id);

  if (!existing || !canEditContent({ user: 'admin', content: existing })) {
    return Response.json({ error: 'Not authorized' }, {
      status: 403,
      headers: privateCacheHeaders(),
    });
  }

  const content = await service.archiveContent(params.id);

  await createAuditLogService(database).recordAuditLog({
    action: 'content.archive',
    outcome: 'success',
    actorId: session.user.id,
    actorEmail: session.user.email,
    entityType: 'content',
    entityId: content.id,
    metadata: {
      type: content.type,
      slug: content.slug,
    },
    ...getAuditRequestContext(request, clientAddress),
  });

  if (isFormRequest(request)) {
    const form = await request.formData();
    const redirectTo = form.get('redirectTo');

    return new Response(null, {
      status: 303,
      headers: {
        ...privateCacheHeaders(),
        Location: typeof redirectTo === 'string' ? redirectTo : '/admin/content/',
      },
    });
  }

  return Response.json({ content }, {
    headers: privateCacheHeaders(),
  });
};

function isFormRequest(request: Request | undefined): request is Request {
  if (!request) {
    return false;
  }

  const contentType = request.headers.get('content-type') ?? '';
  return (
    contentType.includes('application/x-www-form-urlencoded') ||
    contentType.includes('multipart/form-data')
  );
}
