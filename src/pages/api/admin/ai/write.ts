import type { APIRoute } from 'astro';
import { createAuditLogService, getAuditRequestContext } from '../../../../lib/audit/audit-log.ts';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../lib/auth/request-guard.ts';
import { createAiUsageService } from '../../../../lib/ai/ai-usage.ts';
import {
  FakeAiProvider,
  createOpenAiCompatibleProvider,
  type AiProvider,
} from '../../../../lib/ai/ai-provider.ts';
import { getContentDatabase } from '../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../lib/http/cache.ts';

const maxWritingTextLength = 4000;
const writingActions = new Set(['improve', 'summarize', 'expand', 'shorten', 'tone']);

interface WritingProviderConfig {
  provider: AiProvider;
  providerName: string;
}

export const POST: APIRoute = async ({ cookies, request }) => {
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

  const body = await request.json().catch(() => ({}));
  const validation = validateWritingInput(body);

  if (validation instanceof Response) {
    return validation;
  }

  const { provider, providerName } = createWritingProvider(validation);
  const generated = await provider.generateText({
    system: 'You are a concise editorial assistant for an admin writing workflow.',
    prompt: createWritingPrompt(validation),
    temperature: 0.3,
    maxOutputTokens: 700,
  });
  const database = await getContentDatabase();
  const auditLogs = createAuditLogService(database);
  const metadata = {
    action: validation.action,
    textLength: validation.text.length,
  };

  await createAiUsageService(database, { auditLogs }).recordUsage({
    operation: 'admin_ai.write',
    provider: providerName,
    model: generated.model,
    usage: generated.usage,
    actorId: session.user.id,
    actorEmail: session.user.email,
    metadata,
  });
  await auditLogs.recordAuditLog({
    action: 'admin_ai.write',
    outcome: 'success',
    actorId: session.user.id,
    actorEmail: session.user.email,
    metadata,
    ...getAuditRequestContext(request),
  });

  return Response.json({
    action: validation.action,
    text: generated.text,
    usage: generated.usage,
  }, {
    headers: privateCacheHeaders(),
  });
};

function validateWritingInput(body: unknown) {
  if (!body || typeof body !== 'object') {
    return Response.json({ error: 'Invalid AI writing request' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const action = 'action' in body ? body.action : undefined;
  const text = 'text' in body ? body.text : undefined;

  if (!isWritingAction(action)) {
    return Response.json({ error: 'Unsupported AI writing action' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  if (typeof text !== 'string' || text.trim().length === 0) {
    return Response.json({ error: 'AI writing text is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  if (text.length > maxWritingTextLength) {
    return Response.json({ error: 'AI writing text exceeds 4000 characters' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  return { action, text };
}

function isWritingAction(value: unknown): value is string {
  return typeof value === 'string' && writingActions.has(value);
}

function createWritingProvider(input: { action: string; text: string }): WritingProviderConfig {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_MODEL;

  if (apiKey && model) {
    return {
      providerName: 'openai-compatible',
      provider: createOpenAiCompatibleProvider({
        baseUrl: process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1',
        apiKey,
        model,
      }),
    };
  }

  return {
    providerName: 'fake',
    provider: new FakeAiProvider({
      textResponses: [`AI suggestion (${input.action}): ${input.text}`],
    }),
  };
}

function createWritingPrompt(input: { action: string; text: string }): string {
  return [
    `Action: ${input.action}`,
    'Text:',
    input.text,
  ].join('\n');
}
