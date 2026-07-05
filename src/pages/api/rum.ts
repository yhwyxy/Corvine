import type { APIRoute } from 'astro';
import { privateCacheHeaders } from '../../lib/http/cache.ts';
import { isRumEnabled, parseRumMetric } from '../../lib/performance/rum.ts';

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

  return Response.json({ accepted: true }, {
    status: 202,
    headers: privateCacheHeaders(),
  });
};
