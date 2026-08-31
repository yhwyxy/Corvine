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
const writingActions = new Set([
  'improve',
  'summarize',
  'expand',
  'shorten',
  'tone',
  'continue',
  'translate',
]);

interface WritingProviderConfig {
  provider: AiProvider;
  providerName: string;
}

export const POST: APIRoute = async ({ clientAddress, cookies, request }) => {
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

  const database = await getContentDatabase();
  const auditLogs = createAuditLogService(database);
  const usageService = createAiUsageService(database, { auditLogs });
  const quotaExceeded = await checkDailyTokenBudget(usageService);

  if (quotaExceeded) {
    return Response.json({
      error: 'AI daily token budget exhausted',
      budget: quotaExceeded,
    }, {
      status: 429,
      headers: privateCacheHeaders(),
    });
  }

  const providerConfig = createWritingProvider(validation);

  if (providerConfig instanceof Response) {
    return providerConfig;
  }

  const { provider, providerName } = providerConfig;
  const generationInput = {
    system: 'You are a concise editorial assistant for an admin writing workflow.',
    prompt: createWritingPrompt(validation),
    temperature: 0.3,
    maxOutputTokens: 700,
  };
  const metadata = {
    action: validation.action,
    textLength: validation.text.length,
  };

  if (isStreamingWritingRequest(request)) {
    return streamWritingResponse({
      provider,
      providerName,
      generationInput,
      metadata,
      usageService,
      auditLogs,
      request,
      clientAddress,
      session,
    });
  }

  const generated = await provider.generateText(generationInput);

  await usageService.recordUsage({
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
    ...getAuditRequestContext(request, clientAddress),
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

function isStreamingWritingRequest(request: Request): boolean {
  const url = new URL(request.url);
  return url.searchParams.get('stream') === '1' ||
    request.headers.get('accept')?.includes('text/event-stream') === true;
}

function streamWritingResponse({
  provider,
  providerName,
  generationInput,
  metadata,
  usageService,
  auditLogs,
  request,
  clientAddress,
  session,
}: {
  provider: AiProvider;
  providerName: string;
  generationInput: Parameters<AiProvider['generateText']>[0];
  metadata: { action: string; textLength: number };
  usageService: ReturnType<typeof createAiUsageService>;
  auditLogs: ReturnType<typeof createAuditLogService>;
  request: Request;
  clientAddress?: string;
  session: NonNullable<Awaited<ReturnType<typeof requireAdminSession>>>;
}) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let model = 'unknown';
      let usage = {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
      };

      try {
        for await (const chunk of provider.streamText(generationInput)) {
          if (chunk.model) {
            model = chunk.model;
          }

          if (chunk.usage) {
            usage = chunk.usage;
          }

          controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
        }

        const streamedMetadata = { ...metadata, streamed: true };
        await usageService.recordUsage({
          operation: 'admin_ai.write',
          provider: providerName,
          model,
          usage,
          actorId: session.user.id,
          actorEmail: session.user.email,
          metadata: streamedMetadata,
        });
        await auditLogs.recordAuditLog({
          action: 'admin_ai.write',
          outcome: 'success',
          actorId: session.user.id,
          actorEmail: session.user.email,
          metadata: streamedMetadata,
          ...getAuditRequestContext(request, clientAddress),
        });
        controller.close();
      } catch (error) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({
          textDelta: '',
          done: true,
          error: error instanceof Error ? error.message : String(error),
        })}\n\n`));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      ...privateCacheHeaders(),
      'Content-Type': 'text/event-stream; charset=utf-8',
      'X-Accel-Buffering': 'no',
    },
  });
}

async function checkDailyTokenBudget(
  usage: ReturnType<typeof createAiUsageService>,
): Promise<{ limit: number; used: number } | undefined> {
  const limit = Number.parseInt(process.env.CORVINE_AI_DAILY_TOKEN_BUDGET ?? '', 10);

  if (!Number.isFinite(limit) || limit <= 0) {
    return undefined;
  }

  const now = new Date();
  const start = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  ));
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  const summary = await usage.aggregateUsage({
    from: start.toISOString(),
    to: end.toISOString(),
  });

  if (summary.totals.totalTokens < limit) {
    return undefined;
  }

  return {
    limit,
    used: summary.totals.totalTokens,
  };
}

function createWritingProvider(input: { action: string; text: string }): WritingProviderConfig | Response {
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

  if (process.env.NODE_ENV === 'production') {
    return Response.json({ error: 'AI provider is not configured' }, {
      status: 503,
      headers: privateCacheHeaders(),
    });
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
