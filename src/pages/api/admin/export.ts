import type { APIRoute } from 'astro';
import { createAuditLogService, getAuditRequestContext } from '../../../lib/audit/audit-log.ts';
import { requireAdminSession } from '../../../lib/auth/require-admin.ts';
import { requireSameOriginAdminRequest } from '../../../lib/auth/request-guard.ts';
import { createContentExportService } from '../../../lib/content/export-service.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ clientAddress, cookies, request }) => {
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

  const database = await getContentDatabase();
  const service = createContentExportService(database);
  const siteBackup = await service.exportSiteBackup();
  const format = getExportFormat(request);
  const exportType = format === 'json'
    ? 'json-backup'
    : format === 'markdown'
      ? 'markdown-package'
      : 'site-backup';

  await createAuditLogService(database).recordAuditLog({
    action: 'export.site',
    outcome: 'success',
    actorId: session.user.id,
    actorEmail: session.user.email,
    entityType: 'site',
    metadata: {
      exportType,
      contentCount: siteBackup.jsonBackup.content.contentItems.length,
      mediaCount: siteBackup.mediaManifest.content.assets.length,
    },
    ...getAuditRequestContext(request, clientAddress),
  });

  if (format === 'json') {
    return Response.json({
      export: {
        type: 'json-backup',
        jsonBackup: siteBackup.jsonBackup,
      },
    }, {
      headers: privateCacheHeaders(),
    });
  }

  if (format === 'markdown') {
    return Response.json({
      export: {
        type: 'markdown-package',
        manifest: siteBackup.manifest,
        markdownFiles: siteBackup.markdownFiles,
        mediaManifest: siteBackup.mediaManifest,
      },
    }, {
      headers: privateCacheHeaders(),
    });
  }

  return Response.json({
    export: {
      type: 'site-backup',
      siteBackup,
    },
    siteBackup,
  }, {
    headers: privateCacheHeaders(),
  });
};

function getExportFormat(request: Request | undefined): string | undefined {
  if (!request) {
    return undefined;
  }

  return new URL(request.url).searchParams.get('format') ?? undefined;
}
