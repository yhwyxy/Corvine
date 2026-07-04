import type { APIRoute } from 'astro';
import { createAuditLogService, getAuditRequestContext } from '../../../lib/audit/audit-log.ts';
import { requireAdminSession } from '../../../lib/auth/require-admin.ts';
import { createContentExportService } from '../../../lib/content/export-service.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ cookies, request }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const database = await getContentDatabase();
  const service = createContentExportService(database);
  const siteBackup = await service.exportSiteBackup();

  await createAuditLogService(database).recordAuditLog({
    action: 'export.site',
    outcome: 'success',
    actorId: session.user.id,
    actorEmail: session.user.email,
    entityType: 'site',
    metadata: {
      contentCount: siteBackup.jsonBackup.content.contentItems.length,
      mediaCount: siteBackup.mediaManifest.content.assets.length,
    },
    ...getAuditRequestContext(request),
  });

  return Response.json({ siteBackup }, {
    headers: privateCacheHeaders(),
  });
};
