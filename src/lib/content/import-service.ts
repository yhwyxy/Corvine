import { and, eq } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import type { SiteJsonBackup } from './export-service.ts';

export type ContentImportPlanAction = 'create' | 'update' | 'skip' | 'conflict';

export interface ContentImportPlanItem {
  action: ContentImportPlanAction;
  contentId: string;
  contentType: string;
  slug: string;
  reason: string;
}

export interface ContentImportDryRunPlan {
  schemaVersion: 1;
  mode: 'dry-run';
  counts: Record<ContentImportPlanAction, number>;
  items: ContentImportPlanItem[];
}

type ContentItemRow = typeof schema.contentItems.$inferSelect;
type ContentRevisionRow = typeof schema.contentRevisions.$inferSelect;

export function createContentImportService(database: ContentDatabase) {
  return {
    async planJsonBackupImport(backup: SiteJsonBackup): Promise<ContentImportDryRunPlan> {
      validateBackupSchema(backup);

      const items = await Promise.all(
        [...backup.tables.contentItems]
          .sort((left, right) => contentSortKey(left).localeCompare(contentSortKey(right)))
          .map((content) => planContentImport(database, backup, content)),
      );

      return {
        schemaVersion: 1,
        mode: 'dry-run',
        counts: countPlanItems(items),
        items,
      };
    },
  };
}

async function planContentImport(
  database: ContentDatabase,
  backup: SiteJsonBackup,
  content: ContentItemRow,
): Promise<ContentImportPlanItem> {
  validateContentForImport(backup, content);

  const [existingById, existingBySlug] = await Promise.all([
    database.db.query.contentItems.findFirst({
      where: eq(schema.contentItems.id, content.id),
    }),
    database.db.query.contentItems.findFirst({
      where: and(
        eq(schema.contentItems.type, content.type),
        eq(schema.contentItems.slug, content.slug),
      ),
    }),
  ]);

  const conflictReasons: string[] = [];

  if (existingById && !contentItemsMatch(existingById, content)) {
    conflictReasons.push('content id exists with different data');
  }

  if (existingBySlug && existingBySlug.id !== content.id) {
    conflictReasons.push(`slug is already used by ${existingBySlug.id}`);
  }

  if (conflictReasons.length > 0) {
    return planItem(content, 'conflict', conflictReasons.join('; '));
  }

  if (!existingById) {
    return planItem(content, 'create', 'content does not exist locally');
  }

  const localRevisions = await database.db
    .select()
    .from(schema.contentRevisions)
    .where(eq(schema.contentRevisions.contentId, content.id));
  const backupRevisions = revisionsForContent(backup, content.id);

  if (
    contentItemsMatch(existingById, content) &&
    revisionSetsMatch(localRevisions, backupRevisions)
  ) {
    return planItem(content, 'skip', 'local content and revisions already match backup');
  }

  return planItem(content, 'update', 'local content exists with older or different revisions');
}

function validateBackupSchema(backup: SiteJsonBackup): void {
  if (backup.schemaVersion !== 1) {
    throw new Error(`Unsupported backup schemaVersion: ${backup.schemaVersion}`);
  }

  const seenContentIds = new Set<string>();
  for (const content of backup.tables.contentItems) {
    if (seenContentIds.has(content.id)) {
      throw new Error(`Duplicate content id in backup: ${content.id}`);
    }
    seenContentIds.add(content.id);
  }
}

function validateContentForImport(backup: SiteJsonBackup, content: ContentItemRow): void {
  if (!content.bodyJson) {
    throw new Error(`${content.id} is missing content body`);
  }

  if (
    content.publishedRevisionId &&
    !backup.tables.contentRevisions.some((revision) => revision.id === content.publishedRevisionId)
  ) {
    throw new Error(`${content.id} is missing revision ${content.publishedRevisionId}`);
  }
}

function countPlanItems(
  items: ContentImportPlanItem[],
): Record<ContentImportPlanAction, number> {
  return {
    create: items.filter((item) => item.action === 'create').length,
    update: items.filter((item) => item.action === 'update').length,
    skip: items.filter((item) => item.action === 'skip').length,
    conflict: items.filter((item) => item.action === 'conflict').length,
  };
}

function planItem(
  content: ContentItemRow,
  action: ContentImportPlanAction,
  reason: string,
): ContentImportPlanItem {
  return {
    action,
    contentId: content.id,
    contentType: content.type,
    slug: content.slug,
    reason,
  };
}

function revisionsForContent(backup: SiteJsonBackup, contentId: string): ContentRevisionRow[] {
  return backup.tables.contentRevisions
    .filter((revision) => revision.contentId === contentId)
    .sort((left, right) => {
      const revisionNo = left.revisionNo - right.revisionNo;
      return revisionNo === 0 ? left.id.localeCompare(right.id) : revisionNo;
    });
}

function contentItemsMatch(left: ContentItemRow, right: ContentItemRow): boolean {
  return stableStringify(left) === stableStringify(right);
}

function revisionSetsMatch(left: ContentRevisionRow[], right: ContentRevisionRow[]): boolean {
  const sortedLeft = [...left].sort((a, b) => a.id.localeCompare(b.id));
  const sortedRight = [...right].sort((a, b) => a.id.localeCompare(b.id));
  return stableStringify(sortedLeft) === stableStringify(sortedRight);
}

function contentSortKey(content: ContentItemRow): string {
  return `${content.type}:${content.slug}:${content.id}`;
}

function stableStringify(value: unknown): string {
  return JSON.stringify(sortObject(value));
}

function sortObject(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortObject);
  }

  if (!value || typeof value !== 'object') {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, sortObject(entry)]),
  );
}
