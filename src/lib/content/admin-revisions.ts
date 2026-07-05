import type { ContentRevision } from './content-service.ts';

export type { ContentRevision } from './content-service.ts';

export interface RevisionHistoryItem {
  id: string;
  revisionNo: number;
  title: string;
  reasonLabel: string;
  createdAt: string;
  restorePath: string;
  canRestore: boolean;
}

export function createRevisionHistoryItems(
  contentId: string,
  revisions: ContentRevision[],
): RevisionHistoryItem[] {
  return revisions.map((revision) => ({
    id: revision.id,
    revisionNo: revision.revisionNo,
    title: revision.title,
    reasonLabel: revisionReasonLabel(revision.reason),
    createdAt: revision.createdAt,
    restorePath: `/api/admin/content/${encodeURIComponent(contentId)}/revisions/${
      encodeURIComponent(revision.id)
    }/restore`,
    canRestore: true,
  }));
}

function revisionReasonLabel(reason: ContentRevision['reason']): string {
  switch (reason) {
    case 'publish':
      return 'Published';
    case 'manual_save':
      return 'Manual save';
    case 'ai_rewrite':
      return 'AI rewrite';
    case 'restore':
      return 'Restore';
    case 'autosave':
      return 'Autosave';
  }
}
