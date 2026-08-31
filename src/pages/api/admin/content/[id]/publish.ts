import type { APIRoute } from 'astro';
import { createAuditLogService, getAuditRequestContext } from '../../../../../lib/audit/audit-log.ts';
import { createContentService } from '../../../../../lib/content/content-service.ts';
import { canPublishContent } from '../../../../../lib/content/policy.ts';
import { requireAdminSession } from '../../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../../lib/auth/request-guard.ts';
import { getContentDatabase } from '../../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../../lib/http/cache.ts';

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

  const body = await request.json().catch(() => ({}));
  const database = await getContentDatabase();
  const service = createContentService(database);
  const existing = await service.getContent(params.id);

  if (!existing || !canPublishContent({ user: 'admin', content: existing })) {
    return Response.json({ error: 'Not authorized' }, {
      status: 403,
      headers: privateCacheHeaders(),
    });
  }

  const content = await service.publishContent(params.id, {
    slug: typeof body.slug === 'string' ? body.slug : undefined,
  });

  await createAuditLogService(database).recordAuditLog({
    action: 'content.publish',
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

  return Response.json({ content }, {
    headers: privateCacheHeaders(),
  });
};
