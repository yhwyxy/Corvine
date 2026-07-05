import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { privateCacheHeaders } from '../../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ cookies }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  return Response.json({ provider: getAiProviderStatus() }, {
    headers: privateCacheHeaders(),
  });
};

function getAiProviderStatus() {
  const hasApiKey = Boolean(process.env.OPENAI_API_KEY);
  const model = process.env.OPENAI_MODEL;
  const configured = hasApiKey && Boolean(model);

  return {
    name: configured ? 'openai-compatible' : 'fake',
    configured,
    model: model ?? null,
    hasApiKey,
    fakeFallbackAllowed: process.env.NODE_ENV !== 'production',
  };
}
