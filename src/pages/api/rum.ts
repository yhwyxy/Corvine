import type { APIRoute } from 'astro';
import { getContentDatabase } from '../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../lib/http/cache.ts';
import { isRumEnabled, parseRumMetric } from '../../lib/performance/rum.ts';
import { createRumService } from '../../lib/performance/rum-service.ts';

export const POST: APIRoute = async ({ request }) => {
  if (!isRumEnabled()) {
    return Response.json({ error: 'RUM collection is disabled' }, {
      status: 404,
      headers: privateCacheHeaders(),
    });
  }

  const body = await request.json().catch(() => undefined);
  const metric = parseRumMetric(body);

  if (!metric) {
    return Response.json({ error: 'Invalid RUM metric' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  await createRumService(await getContentDatabase()).recordMetric(metric);

  return Response.json({ accepted: true }, {
    status: 202,
    headers: privateCacheHeaders(),
  });
};
