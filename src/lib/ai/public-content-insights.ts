import type { ContentItem } from '../content/types.ts';
import type { ContentDatabase } from '../db/client.ts';
import {
  contentAnalysisKinds,
  createContentAnalysisService,
  type ContentAnalysis,
  type ContentAnalysisKind,
  type ContentAnalysisResult,
} from './content-analysis.ts';

export interface PublicContentInsight {
  kind: ContentAnalysisKind;
  result: ContentAnalysisResult;
  generatedAt: string;
}

export function selectFreshContentInsights(input: {
  content: ContentItem;
  analyses: Array<ContentAnalysis | null | undefined>;
}): PublicContentInsight[] {
  if (input.content.status !== 'published' || input.content.visibility !== 'public') {
    return [];
  }

  return input.analyses
    .filter((analysis): analysis is ContentAnalysis => analysis != null && !analysis.stale)
    .map((analysis) => ({
      kind: analysis.kind,
      result: analysis.result,
      generatedAt: analysis.generatedAt,
    }));
}

export async function getFreshContentInsights(
  database: ContentDatabase,
  content: ContentItem,
): Promise<PublicContentInsight[]> {
  if (content.status !== 'published' || content.visibility !== 'public') {
    return [];
  }

  const service = createContentAnalysisService(database);
  const analyses = await Promise.all(
    contentAnalysisKinds.map((kind) => service.getAnalysis({ content, kind })),
  );

  return selectFreshContentInsights({ content, analyses });
}
