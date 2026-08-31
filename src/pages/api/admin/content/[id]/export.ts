import type { APIRoute } from 'astro';
import { createAuditLogService, getAuditRequestContext } from '../../../../../lib/audit/audit-log.ts';
import { requireAdminSession } from '../../../../../lib/auth/require-admin.ts';
import { requireSameOriginAdminRequest } from '../../../../../lib/auth/request-guard.ts';
import { createContentExportService } from '../../../../../lib/content/export-service.ts';
import { getContentDatabase } from '../../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ clientAddress, cookies, params, request }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const forbidden = requireSameOriginAdminRequest(request);
  if (forbidden) {
    return forbidden;
  }

  if (!params.id) {
    return Response.json({ error: 'Content id is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const database = await getContentDatabase();
  const service = createContentExportService(database);
  const contentPackage = await service.exportPublishedContentPackage(params.id);

  if (!contentPackage) {
    return Response.json({ error: 'Published content package not found' }, {
      status: 404,
      headers: privateCacheHeaders(),
    });
  }

  await createAuditLogService(database).recordAuditLog({
    action: 'export.content',
    outcome: 'success',
    actorId: session.user.id,
    actorEmail: session.user.email,
    entityType: 'content',
    entityId: params.id,
    metadata: {
      exportType: 'single-content',
      contentCount: 1,
      mediaCount: 0,
      slug: contentPackage.metadata.content.slug,
      type: contentPackage.metadata.content.type,
    },
    ...getAuditRequestContext(request, clientAddress),
  });

  return Response.json({
    export: {
      type: 'single-content',
      contentPackage,
    },
    contentPackage,
  }, {
    headers: privateCacheHeaders(),
  });
};
