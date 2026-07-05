import type { APIRoute } from 'astro';
import { createAuditLogService, exportAuditLogs } from '../../../lib/audit/audit-log.ts';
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
  const target = url.searchParams.get('target');
  const actor = url.searchParams.get('actor');
  const entityType = url.searchParams.get('entityType');
  const entityId = url.searchParams.get('entityId');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const offset = parseOffset(url.searchParams.get('offset'));
  const format = parseFormat(url.searchParams.get('format'));
  const auditLogs = await createAuditLogService(await getContentDatabase()).listAuditLogs({
    action: action ?? undefined,
    target: target ?? undefined,
    actor: actor ?? undefined,
    entityType: entityType ?? undefined,
    entityId: entityId ?? undefined,
    from: from ?? undefined,
    to: to ?? undefined,
    limit,
    offset,
  });

  if (format) {
    return new Response(exportAuditLogs(auditLogs, format), {
      headers: {
        ...privateCacheHeaders(),
        'Content-Type': format === 'json' ? 'application/json' : 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="audit-log.${format}"`,
      },
    });
  }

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

function parseOffset(value: string | null): number {
  const parsed = value ? Number.parseInt(value, 10) : 0;

  if (!Number.isFinite(parsed)) {
    return 0;
  }

  return Math.max(parsed, 0);
}

function parseFormat(value: string | null): 'json' | 'csv' | undefined {
  return value === 'json' || value === 'csv' ? value : undefined;
}
