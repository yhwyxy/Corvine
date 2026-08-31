import type { APIRoute } from 'astro';
import { createAuditLogService, getAuditRequestContext } from '../../../../../../../lib/audit/audit-log.ts';
import { requireAdminSession } from '../../../../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../../../../lib/auth/request-guard.ts';
import { createContentService } from '../../../../../../../lib/content/content-service.ts';
import { canEditContent } from '../../../../../../../lib/content/policy.ts';
import { getContentDatabase } from '../../../../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../../../../lib/http/cache.ts';

export const POST: APIRoute = async ({ clientAddress, cookies, params, request }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const forbidden = requireSameOriginRequest(request);
  if (forbidden) {
    return forbidden;
  }

  if (!params.id || !params.revisionId) {
    return Response.json({ error: 'Content id and revision id are required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const database = await getContentDatabase();
  const service = createContentService(database);
  const existing = await service.getContent(params.id);

  if (!existing || !canEditContent({ user: 'admin', content: existing })) {
    return Response.json({ error: 'Not authorized' }, {
      status: 403,
      headers: privateCacheHeaders(),
    });
  }

  try {
    const content = await service.restoreRevision(params.id, params.revisionId);
    const [snapshot] = await service.listRevisions(params.id);

    await createAuditLogService(database).recordAuditLog({
      action: 'content.revision.restore',
      outcome: 'success',
      actorId: session.user.id,
      actorEmail: session.user.email,
      entityType: 'content',
      entityId: params.id,
      metadata: {
        revisionId: params.revisionId,
        snapshotRevisionId: snapshot?.id,
      },
      ...getAuditRequestContext(request, clientAddress),
    });

    return Response.json({ content }, {
      headers: privateCacheHeaders(),
    });
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : 'Revision restore failed',
    }, {
      status: 404,
      headers: privateCacheHeaders(),
    });
  }
};
