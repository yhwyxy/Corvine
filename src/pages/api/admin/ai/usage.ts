import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { createAiUsageService } from '../../../../lib/ai/ai-usage.ts';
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
  const service = createAiUsageService(await getContentDatabase());
  const usageLogs = await service.listUsageLogs({
    operation: url.searchParams.get('operation') ?? undefined,
    entityType: url.searchParams.get('entityType') ?? undefined,
    entityId: url.searchParams.get('entityId') ?? undefined,
    limit: parseLimit(url.searchParams.get('limit')),
  });
  const from = url.searchParams.get('from') ?? undefined;
  const to = url.searchParams.get('to') ?? undefined;
  const summary = from || to
    ? await service.aggregateUsage({ from, to })
    : undefined;

  return Response.json({ usageLogs, summary }, {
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
