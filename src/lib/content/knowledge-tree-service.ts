import { eq } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';

export type KnowledgeNodeType = 'folder' | 'article';

export interface KnowledgeTreeServiceOptions {
  now?: () => Date;
  createId?: (prefix: string) => string;
}

export interface CreateKnowledgeNodeInput {
  type: KnowledgeNodeType;
  title: string;
  slug: string;
  parentId?: string;
  sortOrder?: number;
  contentId?: string;
}

export interface UpdateKnowledgeNodeInput {
  title?: string;
  slug?: string;
  parentId?: string | null;
  sortOrder?: number;
  contentId?: string | null;
}

export interface KnowledgeNode {
  id: string;
  parentId?: string;
  type: KnowledgeNodeType;
  title: string;
  slug: string;
  sortOrder: number;
  contentId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeTreeNode extends KnowledgeNode {
  children: KnowledgeTreeNode[];
}

type KnowledgeNodeRow = typeof schema.knowledgeNodes.$inferSelect;

export function createKnowledgeTreeService(
  database: ContentDatabase,
  options: KnowledgeTreeServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? ((prefix: string) => `${prefix}-${crypto.randomUUID()}`);

  return {
    async createNode(input: CreateKnowledgeNodeInput): Promise<KnowledgeNode> {
      await validateParent(database, input.parentId);
      await validateNodeContent(database, input.type, input.contentId);

      const timestamp = now().toISOString();
      const node: typeof schema.knowledgeNodes.$inferInsert = {
        id: createId('knowledge-node'),
        parentId: input.parentId ?? null,
        type: input.type,
        title: normalizeRequiredText(input.title, 'Node title is required'),
        slug: normalizeRequiredText(input.slug, 'Node slug is required'),
        sortOrder: input.sortOrder ?? (await nextSortOrder(database, input.parentId)),
        contentId: input.type === 'article' ? input.contentId : null,
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      await database.db.insert(schema.knowledgeNodes).values(node);
      return knowledgeNodeFromRow(node);
    },

    async updateNode(
      id: string,
      input: UpdateKnowledgeNodeInput,
    ): Promise<KnowledgeNode> {
      const existing = await getRequiredNode(database, id);
      const nextParentId =
        input.parentId === undefined ? existing.parentId : input.parentId;
      const nextContentId =
        input.contentId === undefined ? existing.contentId : input.contentId;

      if (nextParentId) {
        await validateParent(database, nextParentId);

        if (await isDescendantOrSelf(database, nextParentId, id)) {
          throw new Error('Node cannot be moved inside itself');
        }
      }

      await validateNodeContent(database, existing.type as KnowledgeNodeType, nextContentId ?? undefined);

      const update = {
        parentId: nextParentId ?? null,
        title:
          input.title === undefined
            ? existing.title
            : normalizeRequiredText(input.title, 'Node title is required'),
        slug:
          input.slug === undefined
            ? existing.slug
            : normalizeRequiredText(input.slug, 'Node slug is required'),
        sortOrder: input.sortOrder ?? existing.sortOrder,
        contentId:
          existing.type === 'article'
            ? nextContentId
            : null,
        updatedAt: now().toISOString(),
      };

      await database.db
        .update(schema.knowledgeNodes)
        .set(update)
        .where(eq(schema.knowledgeNodes.id, id));

      return knowledgeNodeFromRow({ ...existing, ...update });
    },

    async deleteNode(id: string): Promise<void> {
      await getRequiredNode(database, id);
      const child = await database.db.query.knowledgeNodes.findFirst({
        where: eq(schema.knowledgeNodes.parentId, id),
      });

      if (child) {
        throw new Error('Cannot delete node with children');
      }

      await database.db
        .delete(schema.knowledgeNodes)
        .where(eq(schema.knowledgeNodes.id, id));
    },

    async listTree(): Promise<KnowledgeTreeNode[]> {
      const rows = await database.db.select().from(schema.knowledgeNodes);
      const nodes: KnowledgeTreeNode[] = rows
        .map((row): KnowledgeTreeNode => ({ ...knowledgeNodeFromRow(row), children: [] }))
        .sort(compareTreeNodes);
      const byId = new Map(nodes.map((node) => [node.id, node]));
      const roots: KnowledgeTreeNode[] = [];

      for (const node of nodes) {
        if (node.parentId && byId.has(node.parentId)) {
          byId.get(node.parentId)?.children.push(node);
        } else {
          roots.push(node);
        }
      }

      return roots;
    },
  };
}

async function validateParent(
  database: ContentDatabase,
  parentId?: string | null,
): Promise<void> {
  if (!parentId) {
    return;
  }

  const parent = await database.db.query.knowledgeNodes.findFirst({
    where: eq(schema.knowledgeNodes.id, parentId),
  });

  if (!parent) {
    throw new Error('Parent node not found');
  }
}

async function validateNodeContent(
  database: ContentDatabase,
  type: KnowledgeNodeType,
  contentId?: string | null,
): Promise<void> {
  if (type === 'folder') {
    if (contentId) {
      throw new Error('Folder nodes cannot reference content');
    }

    return;
  }

  if (!contentId) {
    throw new Error('Article nodes require contentId');
  }

  const content = await database.db.query.contentItems.findFirst({
    where: eq(schema.contentItems.id, contentId),
  });

  if (!content || content.type !== 'knowledge') {
    throw new Error('Article nodes require knowledge content');
  }
}

async function getRequiredNode(
  database: ContentDatabase,
  id: string,
): Promise<KnowledgeNodeRow> {
  const node = await database.db.query.knowledgeNodes.findFirst({
    where: eq(schema.knowledgeNodes.id, id),
  });

  if (!node) {
    throw new Error('Knowledge node not found');
  }

  return node;
}

async function isDescendantOrSelf(
  database: ContentDatabase,
  candidateId: string,
  ancestorId: string,
): Promise<boolean> {
  let currentId: string | null | undefined = candidateId;

  while (currentId) {
    if (currentId === ancestorId) {
      return true;
    }

    const current: KnowledgeNodeRow | undefined = await database.db.query.knowledgeNodes.findFirst({
      where: eq(schema.knowledgeNodes.id, currentId),
    });
    currentId = current?.parentId;
  }

  return false;
}

async function nextSortOrder(
  database: ContentDatabase,
  parentId?: string,
): Promise<number> {
  const rows = await database.db.select().from(schema.knowledgeNodes);
  const siblingOrders = rows
    .filter((row) => (row.parentId ?? undefined) === parentId)
    .map((row) => row.sortOrder);

  return siblingOrders.length > 0 ? Math.max(...siblingOrders) + 1 : 0;
}

function knowledgeNodeFromRow(
  row: KnowledgeNodeRow | typeof schema.knowledgeNodes.$inferInsert,
): KnowledgeNode {
  return {
    id: row.id,
    parentId: row.parentId ?? undefined,
    type: row.type as KnowledgeNodeType,
    title: row.title,
    slug: row.slug,
    sortOrder: row.sortOrder ?? 0,
    contentId: row.contentId ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function compareTreeNodes(a: KnowledgeNode, b: KnowledgeNode): number {
  return a.sortOrder - b.sortOrder || a.title.localeCompare(b.title);
}

function normalizeRequiredText(value: string, message: string): string {
  const trimmed = value.trim();

  if (!trimmed) {
    throw new Error(message);
  }

  return trimmed;
}
