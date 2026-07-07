import { eq } from 'drizzle-orm';
import type { ContentBlock, ContentItem, PublicContentType } from '../content/types.ts';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createJobQueue, type JobQueue } from '../jobs/job-queue.ts';
import type { AiProvider } from './ai-provider.ts';
import type { AiUsageService } from './ai-usage.ts';
import {
  contentAnalysisKinds,
  createContentAnalysisService,
  type ContentAnalysisKind,
  type ContentAnalysisService,
} from './content-analysis.ts';

export const contentAnalysisGenerateJobType = 'content_analysis_generate';

export type ContentAnalysisWorkerRunResult =
  | { status: 'idle' }
  | {
      status: 'succeeded' | 'stale';
      jobId: string;
      contentId: string;
      kind: ContentAnalysisKind;
    }
  | {
      status: 'failed_retryable' | 'failed_terminal';
      jobId: string;
      contentId?: string;
      kind?: ContentAnalysisKind;
      error: string;
    };

export interface ContentAnalysisWorker {
  runOnce(): Promise<ContentAnalysisWorkerRunResult>;
}

export interface ContentAnalysisWorkerOptions {
  provider: AiProvider;
  providerName?: string;
  jobQueue?: JobQueue;
  analysis?: ContentAnalysisService;
  usage?: AiUsageService;
  workerId?: string;
  leaseSeconds?: number;
  retryDelaySeconds?: number;
  now?: () => Date;
}

interface ContentAnalysisGenerateJobPayload {
  contentId: string;
  kind: ContentAnalysisKind;
  sourceHash?: string;
}

type ContentRow = typeof schema.contentItems.$inferSelect;

export function createContentAnalysisWorker(
  database: ContentDatabase,
  options: ContentAnalysisWorkerOptions,
): ContentAnalysisWorker {
  const now = options.now ?? (() => new Date());
  const workerId = options.workerId ?? `content-analysis-worker-${crypto.randomUUID()}`;
  const leaseSeconds = options.leaseSeconds ?? 30;
  const retryDelaySeconds = options.retryDelaySeconds ?? 60;
  const jobQueue = options.jobQueue ?? createJobQueue(database, { now });
  const analysis = options.analysis ?? createContentAnalysisService(database, { now });
  const providerName = options.providerName ?? 'ai-provider';

  return {
    async runOnce() {
      const job = await jobQueue.claimNextJob({
        type: contentAnalysisGenerateJobType,
        workerId,
        leaseSeconds,
      });

      if (!job) {
        return { status: 'idle' };
      }

      let payload: ContentAnalysisGenerateJobPayload | undefined;

      try {
        payload = readPayload(job.payload);
        const content = await getContentById(database, payload.contentId);
        if (!content) {
          throw new Error(`content not found: ${payload.contentId}`);
        }

        const currentSourceHash = analysis.computeSourceHash(content);
        if (payload.sourceHash && payload.sourceHash !== currentSourceHash) {
          await jobQueue.completeJob(job.id, { workerId });
          return {
            status: 'stale',
            jobId: job.id,
            contentId: payload.contentId,
            kind: payload.kind,
          };
        }

        const generated = await options.provider.generateJson<Record<string, unknown>>({
          system: contentAnalysisSystemPrompt,
          prompt: createContentAnalysisPrompt(content, payload.kind),
          schemaName: `content_analysis_${payload.kind}`,
          schema: contentAnalysisJsonSchemas[payload.kind],
          temperature: 0.2,
          maxOutputTokens: 900,
        });

        await analysis.saveGeneratedAnalysis({
          content,
          kind: payload.kind,
          sourceHash: currentSourceHash,
          result: generated.json,
        });

        if (options.usage) {
          await options.usage.recordUsage({
            operation: 'content_analysis.generate',
            provider: providerName,
            model: generated.model,
            usage: generated.usage,
            entityType: 'content',
            entityId: content.id,
            metadata: {
              kind: payload.kind,
              jobId: job.id,
            },
          });
        }

        await jobQueue.completeJob(job.id, { workerId });
        return {
          status: 'succeeded',
          jobId: job.id,
          contentId: payload.contentId,
          kind: payload.kind,
        };
      } catch (error) {
        const message = errorMessage(error);
        const failedJob = await jobQueue.failJob(job.id, {
          workerId,
          error: message,
          retryDelaySeconds,
        });

        return {
          status: failedJob?.status === 'failed' ? 'failed_terminal' : 'failed_retryable',
          jobId: job.id,
          contentId: payload?.contentId,
          kind: payload?.kind,
          error: message,
        };
      }
    },
  };
}

const contentAnalysisSystemPrompt =
  'You generate concise, structured content insights for a publishing admin UI.';

const contentAnalysisJsonSchemas: Record<ContentAnalysisKind, Record<string, unknown>> = {
  summary: {
    type: 'object',
    additionalProperties: false,
    required: ['text'],
    properties: {
      text: { type: 'string' },
      highlights: { type: 'array', items: { type: 'string' } },
    },
  },
  mindmap: {
    type: 'object',
    additionalProperties: false,
    required: ['root'],
    properties: {
      root: {
        type: 'object',
        required: ['title', 'children'],
        properties: {
          title: { type: 'string' },
          children: { type: 'array', items: { type: 'object' } },
        },
      },
    },
  },
  knowledge_graph: {
    type: 'object',
    additionalProperties: false,
    required: ['nodes', 'edges'],
    properties: {
      nodes: { type: 'array', items: { type: 'object' } },
      edges: { type: 'array', items: { type: 'object' } },
    },
  },
};

function readPayload(payload: Record<string, unknown>): ContentAnalysisGenerateJobPayload {
  const contentId = payload.contentId;
  const kind = payload.kind;
  const sourceHash = payload.sourceHash;

  if (typeof contentId !== 'string') {
    throw new Error('content analysis job is missing contentId');
  }

  if (!contentAnalysisKinds.includes(kind as ContentAnalysisKind)) {
    throw new Error('content analysis job has unsupported kind');
  }

  if (sourceHash !== undefined && typeof sourceHash !== 'string') {
    throw new Error('content analysis job has invalid sourceHash');
  }

  return {
    contentId,
    kind: kind as ContentAnalysisKind,
    sourceHash,
  };
}

async function getContentById(
  database: ContentDatabase,
  id: string,
): Promise<ContentItem | undefined> {
  const row = await database.db.query.contentItems.findFirst({
    where: eq(schema.contentItems.id, id),
  });

  return row ? contentFromRow(row) : undefined;
}

function contentFromRow(row: ContentRow): ContentItem {
  return {
    id: row.id,
    type: row.type as PublicContentType,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle ?? undefined,
    status: row.status as ContentItem['status'],
    visibility: row.visibility as ContentItem['visibility'],
    listed: row.listed,
    publishedRevisionId: row.publishedRevisionId ?? undefined,
    publishedAt: row.publishedAt ?? undefined,
    updatedAt: row.updatedAt,
    createdAt: row.createdAt,
    excerpt: row.excerpt,
    readingMinutes: row.readingMinutes,
    tags: JSON.parse(row.tagsJson) as string[],
    body: JSON.parse(row.bodyJson) as ContentBlock[],
    category: row.category ?? undefined,
    series: row.series ?? undefined,
    location: row.location ?? undefined,
  };
}

function createContentAnalysisPrompt(
  content: ContentItem,
  kind: ContentAnalysisKind,
): string {
  return [
    `Analysis kind: ${kind}`,
    `Title: ${content.title}`,
    content.subtitle ? `Subtitle: ${content.subtitle}` : undefined,
    `Excerpt: ${content.excerpt}`,
    `Tags: ${content.tags.join(', ')}`,
    'Body:',
    content.body.map(blockToText).join('\n\n'),
  ]
    .filter(Boolean)
    .join('\n');
}

function blockToText(block: ContentBlock): string {
  switch (block.type) {
    case 'heading':
      return `${'#'.repeat(block.level ?? 2)} ${block.text}`;
    case 'list':
      return block.items.map((item) => `- ${item}`).join('\n');
    case 'quote':
      return `> ${block.text}`;
    case 'callout':
      return `[${block.variant ?? 'note'}] ${block.text}`;
    case 'code':
      return block.text;
    case 'image':
      return `[image] ${block.alt ?? block.url}`;
    case 'paragraph':
      return block.text;
    case 'table':
      return [
        block.headers.join('\t'),
        ...block.rows.map((row) => row.join('\t')),
      ].join('\n');
    case 'mermaid':
      return `[mermaid]\n${block.text}`;
    case 'math':
      return `[math] ${block.text}`;
    case 'internalLink':
      return `[link] ${block.text} (${block.href})`;
    case 'custom':
      return `[custom:${block.name}] ${JSON.stringify(block.data)}`;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
