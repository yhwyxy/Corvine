import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../../../lib/auth/request-guard.ts';
import {
  enqueueContentAnalysisGeneration,
  getContentAnalysisResponse,
  isContentAnalysisKind,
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

  const validation = validateParams(params);
  if (validation instanceof Response) {
    return validation;
  }

  const database = await getContentDatabase();
  const result = await getContentAnalysisResponse(database, validation.id, validation.kind);

  if (!result) {
    return Response.json({ error: 'Content not found' }, {
      status: 404,
      headers: privateCacheHeaders(),
    });
  }

  return Response.json({ analysis: result.analysis }, {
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

  const validation = validateParams(params);
  if (validation instanceof Response) {
    return validation;
  }

  const database = await getContentDatabase();
  const result = await getContentAnalysisResponse(database, validation.id, validation.kind);

  if (!result) {
    return Response.json({ error: 'Content not found' }, {
      status: 404,
      headers: privateCacheHeaders(),
    });
  }

  const { job, sourceHash } = await enqueueContentAnalysisGeneration({
    database,
    content: result.content,
    kind: validation.kind,
    session,
    request,
    clientAddress,
  });

  return Response.json({
    job,
    sourceHash,
    analysis: result.analysis,
  }, {
    status: 202,
    headers: privateCacheHeaders(),
  });
};

function validateParams(params: Record<string, string | undefined>) {
  if (!params.id) {
    return Response.json({ error: 'Content id is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  if (!isContentAnalysisKind(params.kind)) {
    return Response.json({ error: 'Unsupported analysis kind' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  return {
    id: params.id,
    kind: params.kind,
  };
}
