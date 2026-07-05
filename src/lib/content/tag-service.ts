import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { tagSlugFromName } from './tags.ts';

export type TagVisibility = 'public' | 'internal';

export interface TagInput {
  name: string;
  visibility: TagVisibility;
}

export interface ListTagsInput {
  visibility?: TagVisibility | 'all';
  query?: string;
}

export interface ListedTag {
  name: string;
  slug: string;
  visibility: TagVisibility;
  contentCount: number;
}

export interface DeleteTagPreview extends ListedTag {
  requiresConfirmation: boolean;
}

export class TagNotFoundError extends Error {
  constructor(slug: string) {
    super(`Tag not found: ${slug}`);
    this.name = 'TagNotFoundError';
  }
}

export class TagDeleteConflictError extends Error {
  readonly preview: DeleteTagPreview;

  constructor(preview: DeleteTagPreview) {
    super('Tag delete count changed');
    this.name = 'TagDeleteConflictError';
    this.preview = preview;
  }
}

export function createTagService(database: ContentDatabase) {
  return {
    async upsertTag(input: TagInput): Promise<ListedTag> {
      const tag = normalizeTagInput(input);
      const timestamp = new Date().toISOString();

      await database.db
        .insert(schema.tags)
        .values({
          id: tagIdFromSlug(tag.slug),
          name: tag.name,
          slug: tag.slug,
          visibility: tag.visibility,
          createdAt: timestamp,
          updatedAt: timestamp,
        })
        .onConflictDoUpdate({
          target: schema.tags.slug,
          set: {
            name: tag.name,
            visibility: tag.visibility,
            updatedAt: timestamp,
          },
        });

      return {
        ...tag,
        contentCount: await countContentForTag(database, tag.slug),
      };
    },

    async assignContentTags(
      contentId: string,
      tagNames: string[],
      options: { defaultVisibility?: TagVisibility } = {},
    ): Promise<void> {
      await database.db
        .delete(schema.contentTags)
        .where(eq(schema.contentTags.contentId, contentId));

      const seen = new Set<string>();
      const entries: Array<typeof schema.contentTags.$inferInsert> = [];

      for (const tagName of tagNames) {
        const trimmedName = tagName.trim();
        const slug = tagSlugFromName(trimmedName);

        if (!trimmedName || seen.has(slug)) {
          continue;
        }

        seen.add(slug);
        const tag = await findTagBySlug(database, slug) ?? await this.upsertTag({
          name: trimmedName,
          visibility: options.defaultVisibility ?? 'public',
        });

        entries.push({
          contentId,
          tagId: tagIdFromSlug(tag.slug),
          sortOrder: entries.length,
        });
      }

      if (entries.length > 0) {
        await database.db.insert(schema.contentTags).values(entries);
      }
    },

    async listTags(input: ListTagsInput = {}): Promise<ListedTag[]> {
      const query = input.query?.trim().toLowerCase() ?? '';
      const clauses: SQL[] = [];

      if (input.visibility && input.visibility !== 'all') {
        clauses.push(eq(schema.tags.visibility, input.visibility));
      }

      if (query) {
        const pattern = `%${query.replaceAll('%', '\\%').replaceAll('_', '\\_')}%`;
        clauses.push(sql`(lower(${schema.tags.name}) like ${pattern} escape '\\' or lower(${schema.tags.slug}) like ${pattern} escape '\\')`);
      }

      const rows = await database.db
        .select({
          id: schema.tags.id,
          name: schema.tags.name,
          slug: schema.tags.slug,
          visibility: schema.tags.visibility,
          contentCount: sql<number>`count(${schema.contentTags.contentId})`,
        })
        .from(schema.tags)
        .leftJoin(schema.contentTags, eq(schema.contentTags.tagId, schema.tags.id))
        .where(createWhereClause(clauses))
        .groupBy(schema.tags.id, schema.tags.name, schema.tags.slug, schema.tags.visibility)
        .orderBy(asc(schema.tags.slug));

      return rows.map(listedTagFromRow);
    },

    async updateTag(currentSlug: string, input: TagInput): Promise<ListedTag> {
      const existing = await findTagRowBySlug(database, currentSlug);

      if (!existing) {
        throw new TagNotFoundError(currentSlug);
      }

      const tag = normalizeTagInput(input);
      const conflicting = await findTagRowBySlug(database, tag.slug);

      if (conflicting && conflicting.id !== existing.id) {
        throw new Error(`Tag slug already exists: ${tag.slug}`);
      }

      await database.db
        .update(schema.tags)
        .set({
          name: tag.name,
          slug: tag.slug,
          visibility: tag.visibility,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(schema.tags.id, existing.id));

      return {
        ...tag,
        contentCount: await countContentForTagId(database, existing.id),
      };
    },

    async previewDeleteTag(slug: string): Promise<DeleteTagPreview> {
      return createDeleteTagPreview(database, slug);
    },

    async deleteTag(slug: string, input: { expectedContentCount: number }): Promise<DeleteTagPreview> {
      const preview = await createDeleteTagPreview(database, slug);

      if (preview.contentCount !== input.expectedContentCount) {
        throw new TagDeleteConflictError(preview);
      }

      const existing = await findTagRowBySlug(database, slug);

      if (!existing) {
        throw new TagNotFoundError(slug);
      }

      await database.db.delete(schema.contentTags).where(eq(schema.contentTags.tagId, existing.id));
      await database.db.delete(schema.tags).where(eq(schema.tags.id, existing.id));

      return preview;
    },
  };
}

export async function resolvePublishedPublicTagNames(
  database: ContentDatabase,
  contentId: string,
  fallbackTags: string[],
): Promise<string[]> {
  const rows = await database.db
    .select({ name: schema.tags.name })
    .from(schema.contentTags)
    .innerJoin(schema.tags, eq(schema.tags.id, schema.contentTags.tagId))
    .where(
      and(
        eq(schema.contentTags.contentId, contentId),
        eq(schema.tags.visibility, 'public'),
      ),
    )
    .orderBy(asc(schema.contentTags.sortOrder), asc(schema.tags.slug));

  if (rows.length > 0) {
    return rows.map((row) => row.name);
  }

  const assignment = await database.db.query.contentTags.findFirst({
    where: eq(schema.contentTags.contentId, contentId),
  });

  return assignment ? [] : fallbackTags;
}

function normalizeTagInput(input: TagInput) {
  const name = input.name.trim();
  const slug = tagSlugFromName(name);

  if (!name || !slug) {
    throw new Error('Tag name is required');
  }

  return {
    name,
    slug,
    visibility: input.visibility,
  };
}

function listedTagFromRow(row: {
  name: string;
  slug: string;
  visibility: string;
  contentCount: number;
}): ListedTag {
  return {
    name: row.name,
    slug: row.slug,
    visibility: row.visibility as TagVisibility,
    contentCount: Number(row.contentCount),
  };
}

function createWhereClause(clauses: SQL[]): SQL | undefined {
  if (clauses.length === 0) {
    return undefined;
  }

  if (clauses.length === 1) {
    return clauses[0];
  }

  return and(...clauses);
}

async function createDeleteTagPreview(
  database: ContentDatabase,
  slug: string,
): Promise<DeleteTagPreview> {
  const existing = await findTagRowBySlug(database, slug);

  if (!existing) {
    throw new TagNotFoundError(slug);
  }

  const contentCount = await countContentForTagId(database, existing.id);

  return {
    name: existing.name,
    slug: existing.slug,
    visibility: existing.visibility as TagVisibility,
    contentCount,
    requiresConfirmation: contentCount > 0,
  };
}

async function findTagRowBySlug(database: ContentDatabase, slug: string) {
  return database.db.query.tags.findFirst({
    where: eq(schema.tags.slug, slug),
  });
}

async function findTagBySlug(
  database: ContentDatabase,
  slug: string,
): Promise<ListedTag | undefined> {
  const row = await findTagRowBySlug(database, slug);

  return row
    ? {
        name: row.name,
        slug: row.slug,
        visibility: row.visibility as TagVisibility,
        contentCount: await countContentForTagId(database, row.id),
      }
    : undefined;
}

async function countContentForTagId(database: ContentDatabase, tagId: string): Promise<number> {
  const [row] = await database.db
    .select({
      contentCount: sql<number>`count(${schema.contentTags.contentId})`,
    })
    .from(schema.contentTags)
    .where(eq(schema.contentTags.tagId, tagId));

  return Number(row?.contentCount ?? 0);
}

async function countContentForTag(
  database: ContentDatabase,
  slug: string,
): Promise<number> {
  const [row] = await database.db
    .select({
      contentCount: sql<number>`count(${schema.contentTags.contentId})`,
    })
    .from(schema.contentTags)
    .innerJoin(schema.tags, eq(schema.tags.id, schema.contentTags.tagId))
    .where(eq(schema.tags.slug, slug));

  return Number(row?.contentCount ?? 0);
}

function tagIdFromSlug(slug: string): string {
  return `tag:${slug}`;
}
