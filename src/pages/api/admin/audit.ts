import type { APIRoute } from 'astro';
import { createAuditLogService } from '../../../lib/audit/audit-log.ts';
import { requireAdminSession } from '../../../lib/auth/require-admin.ts';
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

  const url = new URL(request.url);
  const limit = parseLimit(url.searchParams.get('limit'));
  const action = url.searchParams.get('action');
  const entityType = url.searchParams.get('entityType');
  const entityId = url.searchParams.get('entityId');
  const logs = await createAuditLogService(await getContentDatabase()).listAuditLogs();
  const auditLogs = logs
    .filter((log) => (action ? log.action === action : true))
    .filter((log) => (entityType ? log.entityType === entityType : true))
    .filter((log) => (entityId ? log.entityId === entityId : true))
    .slice(0, limit);

  return Response.json({ auditLogs }, {
    headers: privateCacheHeaders(),
  });
};

function parseLimit(value: string | null): number {
  const parsed = value ? Number.parseInt(value, 10) : 20;

  if (!Number.isFinite(parsed)) {
    return 20;
  }

  return Math.min(Math.max(parsed, 1), 100);
}
