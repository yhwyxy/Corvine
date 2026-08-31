import { eq } from 'drizzle-orm';
import { createAuditLogService, getAuditRequestContext } from '../audit/audit-log.ts';
import type { ContentBlock, ContentItem, PublicContentType } from '../content/types.ts';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { createJobQueue } from '../jobs/job-queue.ts';
import {
  contentAnalysisKinds,
  createContentAnalysisService,
  type ContentAnalysis,
  type ContentAnalysisKind,
} from './content-analysis.ts';
import { contentAnalysisGenerateJobType } from './content-analysis-worker.ts';

export interface AdminSessionForContentAnalysis {
  user: {
    id: string;
    email: string;
  };
}

type ContentRow = typeof schema.contentItems.$inferSelect;

export function isContentAnalysisKind(value: unknown): value is ContentAnalysisKind {
  return contentAnalysisKinds.includes(value as ContentAnalysisKind);
}

export async function getContentAnalysisResponse(
  database: ContentDatabase,
  contentId: string,
  kind: ContentAnalysisKind,
) {
  const content = await loadContentForAnalysis(database, contentId);
  if (!content) {
    return undefined;
  }

  const analysis = await createContentAnalysisService(database).getAnalysis({
    content,
    kind,
  });

  return {
    content,
    analysis: serializeContentAnalysis(analysis),
  };
}

export async function listContentAnalysisResponses(
  database: ContentDatabase,
  contentId: string,
) {
  const content = await loadContentForAnalysis(database, contentId);
  if (!content) {
    return undefined;
  }

  const service = createContentAnalysisService(database);
  const analyses = await Promise.all(
    contentAnalysisKinds.map(async (kind) =>
      serializeContentAnalysis(await service.getAnalysis({ content, kind })),
    ),
  );

  return {
    content,
    analyses,
  };
}

export async function enqueueContentAnalysisGeneration(input: {
  database: ContentDatabase;
  content: ContentItem;
  kind: ContentAnalysisKind;
  session: AdminSessionForContentAnalysis;
  request: Request;
  clientAddress?: string;
}) {
  const service = createContentAnalysisService(input.database);
  const sourceHash = service.computeSourceHash(input.content);
  const job = await createJobQueue(input.database).enqueueJob({
    type: contentAnalysisGenerateJobType,
    dedupeKey: `content-analysis:${input.content.id}:${input.kind}:${sourceHash}`,
    payload: {
      contentId: input.content.id,
      kind: input.kind,
      sourceHash,
      requestedBy: input.session.user.email,
    },
  });

  await createAuditLogService(input.database).recordAuditLog({
    action: 'content.analysis.enqueue',
    outcome: 'success',
    actorId: input.session.user.id,
    actorEmail: input.session.user.email,
    entityType: 'content',
    entityId: input.content.id,
    metadata: {
      kind: input.kind,
      jobId: job.id,
      sourceHash,
    },
    ...getAuditRequestContext(input.request, input.clientAddress),
  });

  return {
    job,
    sourceHash,
  };
}

function serializeContentAnalysis(analysis: ContentAnalysis | undefined) {
  if (!analysis) {
    return null;
  }

  return {
    id: analysis.id,
    contentId: analysis.contentId,
    kind: analysis.kind,
    sourceHash: analysis.sourceHash,
    result: analysis.result,
    generatedAt: analysis.generatedAt,
    stale: analysis.stale,
  };
}

async function loadContentForAnalysis(
  database: ContentDatabase,
  contentId: string,
): Promise<ContentItem | undefined> {
  const row = await database.db.query.contentItems.findFirst({
    where: eq(schema.contentItems.id, contentId),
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
