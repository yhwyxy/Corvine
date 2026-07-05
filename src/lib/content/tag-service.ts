import { and, asc, eq, sql } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { tagSlugFromName } from './tags.ts';

export type TagVisibility = 'public' | 'internal';

export interface TagInput {
  name: string;
  visibility: TagVisibility;
}

export interface ListedTag {
  name: string;
  slug: string;
  visibility: TagVisibility;
  contentCount: number;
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

    async listTags(input: { visibility?: TagVisibility } = {}): Promise<ListedTag[]> {
      const rows = await database.db
        .select({
          name: schema.tags.name,
          slug: schema.tags.slug,
          visibility: schema.tags.visibility,
          contentCount: sql<number>`count(${schema.contentTags.contentId})`,
        })
        .from(schema.tags)
        .leftJoin(schema.contentTags, eq(schema.contentTags.tagId, schema.tags.id))
        .where(input.visibility ? eq(schema.tags.visibility, input.visibility) : undefined)
        .groupBy(schema.tags.id, schema.tags.name, schema.tags.slug, schema.tags.visibility)
        .orderBy(asc(schema.tags.slug));

      return rows.map((row) => ({
        name: row.name,
        slug: row.slug,
        visibility: row.visibility as TagVisibility,
        contentCount: Number(row.contentCount),
      }));
    },

    async previewDeleteTag(tagId: string): Promise<{ contentCount: number }> {
      const [row] = await database.db
        .select({
          contentCount: sql<number>`count(${schema.contentTags.contentId})`,
        })
        .from(schema.contentTags)
        .where(eq(schema.contentTags.tagId, tagId));

      return { contentCount: Number(row?.contentCount ?? 0) };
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

async function findTagBySlug(
  database: ContentDatabase,
  slug: string,
): Promise<ListedTag | undefined> {
  const row = await database.db.query.tags.findFirst({
    where: eq(schema.tags.slug, slug),
  });

  return row
    ? {
        name: row.name,
        slug: row.slug,
        visibility: row.visibility as TagVisibility,
        contentCount: await countContentForTag(database, row.slug),
      }
    : undefined;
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
