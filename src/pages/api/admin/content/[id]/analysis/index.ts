import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../../../lib/auth/request-guard.ts';
import {
  enqueueContentAnalysisGeneration,
  isContentAnalysisKind,
  listContentAnalysisResponses,
} from '../../../../../../lib/ai/content-analysis-api.ts';
import { getContentDatabase } from '../../../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ cookies, params }) => {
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

  const result = await listContentAnalysisResponses(await getContentDatabase(), params.id);

  if (!result) {
    return Response.json({ error: 'Content not found' }, {
      status: 404,
      headers: privateCacheHeaders(),
    });
  }

  return Response.json({ analyses: result.analyses }, {
    headers: privateCacheHeaders(),
  });
};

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
  if (!isContentAnalysisKind(body.kind)) {
    return Response.json({ error: 'Unsupported analysis kind' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const database = await getContentDatabase();
  const result = await listContentAnalysisResponses(database, params.id);

  if (!result) {
    return Response.json({ error: 'Content not found' }, {
      status: 404,
      headers: privateCacheHeaders(),
    });
  }

  const { job, sourceHash } = await enqueueContentAnalysisGeneration({
    database,
    content: result.content,
    kind: body.kind,
    session,
    request,
    clientAddress,
  });

  return Response.json({
    job,
    sourceHash,
    analyses: result.analyses,
  }, {
    status: 202,
    headers: privateCacheHeaders(),
  });
};
