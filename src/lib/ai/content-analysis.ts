import { and, desc, eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type { ContentItem } from '../content/types.ts';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';

export const contentAnalysisKinds = [
  'summary',
  'mindmap',
  'knowledge_graph',
] as const;

export type ContentAnalysisKind = (typeof contentAnalysisKinds)[number];

export type ContentAnalysisResult = Record<string, unknown>;

export interface ContentAnalysis {
  id: string;
  contentId: string;
  kind: ContentAnalysisKind;
  sourceHash: string;
  result: ContentAnalysisResult;
  generatedAt: string;
  createdAt: string;
  updatedAt: string;
  stale: boolean;
}

export interface SaveGeneratedAnalysisInput {
  content: ContentItem;
  kind: ContentAnalysisKind;
  result: ContentAnalysisResult;
  sourceHash?: string;
}

export interface GetAnalysisInput {
  content: ContentItem;
  kind: ContentAnalysisKind;
}

export interface ContentAnalysisService {
  computeSourceHash(content: ContentItem): string;
  saveGeneratedAnalysis(input: SaveGeneratedAnalysisInput): Promise<ContentAnalysis>;
  getAnalysis(input: GetAnalysisInput): Promise<ContentAnalysis | undefined>;
  getFreshAnalysis(input: GetAnalysisInput): Promise<ContentAnalysis | undefined>;
}

export interface ContentAnalysisServiceOptions {
  now?: () => Date;
  createId?: () => string;
}

type ContentAnalysisRow = typeof schema.contentAnalysis.$inferSelect;

export function createContentAnalysisService(
  database: ContentDatabase,
  options: ContentAnalysisServiceOptions = {},
): ContentAnalysisService {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? (() => `analysis-${crypto.randomUUID()}`);

  function computeSourceHash(content: ContentItem): string {
    return computeContentAnalysisSourceHash(content);
  }

  async function findByHash(input: GetAnalysisInput, sourceHash: string) {
    return database.db.query.contentAnalysis.findFirst({
      where: and(
        eq(schema.contentAnalysis.contentId, input.content.id),
        eq(schema.contentAnalysis.kind, input.kind),
        eq(schema.contentAnalysis.sourceHash, sourceHash),
      ),
      orderBy: [
        desc(schema.contentAnalysis.generatedAt),
        desc(schema.contentAnalysis.id),
      ],
    });
  }

  return {
    computeSourceHash,

    async saveGeneratedAnalysis(input) {
      assertContentAnalysisKind(input.kind);
      const sourceHash = input.sourceHash ?? computeSourceHash(input.content);
      const reusable = await findByHash(input, sourceHash);

      if (reusable) {
        return contentAnalysisFromRow(reusable, sourceHash);
      }

      const timestamp = now().toISOString();
      const row = {
        id: createId(),
        contentId: input.content.id,
        kind: input.kind,
        sourceHash,
        resultJson: JSON.stringify(input.result),
        generatedAt: timestamp,
        createdAt: timestamp,
        updatedAt: timestamp,
      } satisfies typeof schema.contentAnalysis.$inferInsert;

      await database.db.insert(schema.contentAnalysis).values(row);
      return contentAnalysisFromRow(row, sourceHash);
    },

    async getAnalysis(input) {
      assertContentAnalysisKind(input.kind);
      const sourceHash = computeSourceHash(input.content);
      const fresh = await findByHash(input, sourceHash);

      if (fresh) {
        return contentAnalysisFromRow(fresh, sourceHash);
      }

      const latest = await database.db.query.contentAnalysis.findFirst({
        where: and(
          eq(schema.contentAnalysis.contentId, input.content.id),
          eq(schema.contentAnalysis.kind, input.kind),
        ),
        orderBy: [
          desc(schema.contentAnalysis.generatedAt),
          desc(schema.contentAnalysis.id),
        ],
      });

      return latest ? contentAnalysisFromRow(latest, sourceHash) : undefined;
    },

    async getFreshAnalysis(input) {
      const analysis = await this.getAnalysis(input);
      return analysis?.stale ? undefined : analysis;
    },
  };
}

export function computeContentAnalysisSourceHash(content: ContentItem): string {
  return createHash('sha256')
    .update(JSON.stringify(contentAnalysisSource(content)))
    .digest('hex');
}

function contentAnalysisSource(content: ContentItem) {
  return {
    type: content.type,
    title: content.title,
    subtitle: content.subtitle ?? null,
    excerpt: content.excerpt,
    tags: content.tags,
    body: content.body,
  };
}

function contentAnalysisFromRow(
  row: ContentAnalysisRow,
  currentSourceHash: string,
): ContentAnalysis {
  return {
    id: row.id,
    contentId: row.contentId,
    kind: row.kind as ContentAnalysisKind,
    sourceHash: row.sourceHash,
    result: JSON.parse(row.resultJson) as ContentAnalysisResult,
    generatedAt: row.generatedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    stale: row.sourceHash !== currentSourceHash,
  };
}

function assertContentAnalysisKind(kind: string): asserts kind is ContentAnalysisKind {
  if (!contentAnalysisKinds.includes(kind as ContentAnalysisKind)) {
    throw new Error(`Unsupported content analysis kind: ${kind}`);
  }
}
