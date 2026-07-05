import { eq } from 'drizzle-orm';
import type { AdminContentWorkbenchProps } from '../../components/admin/AdminContentWorkbench.tsx';
import type { AdminMediaLibraryProps } from '../../components/admin/AdminMediaLibrary.tsx';
import type { AdminOperationsPanelProps } from '../../components/admin/AdminOperationsPanel.tsx';
import type { PlateContentEditorProps } from '../../components/admin/PlateContentEditor.tsx';
import { createAdminOperationsModel, type AdminOperationKey } from '../content/admin-operations.ts';
import { createAdminTagsPanelProps, type AdminTagsPanelProps } from '../content/admin-tags.ts';
import {
  createAdminWorkbenchCreateActions,
  createAdminWorkbenchRows,
  createAdminWorkbenchSummary,
} from '../content/admin-workbench.ts';
import { createContentService } from '../content/content-service.ts';
import { createContentShareService } from '../content/share-service.ts';
import { createTagService, type ListedTag } from '../content/tag-service.ts';
import type { ContentBlock, ContentItem } from '../content/types.ts';
import { getContentDatabase } from '../db/runtime.ts';
import * as schema from '../db/schema.ts';
import { createAdminMediaRows, type AdminMediaRow } from '../media/admin-media.ts';
import { getMediaService } from '../media/runtime.ts';
import {
  createSiteSettingsService,
  diagnoseSiteSettings,
  type SiteSettings,
} from '../settings/site-settings.ts';
import type { AdminSettingsPanelProps } from '../../components/admin/AdminSettingsPanel.tsx';
import { createAdminShellModel, type AdminShellModel } from './admin-shell.ts';
import type { RumOperationsModel } from '../performance/rum-operations.ts';
import { createRumOperationsModel } from '../performance/rum-operations.ts';
import { createRumService } from '../performance/rum-service.ts';

export type AdminShellPayload =
  | { kind: 'content-list'; props: AdminContentWorkbenchProps }
  | { kind: 'editor'; props: PlateContentEditorProps }
  | {
      kind: 'revisions';
      content: Pick<ContentItem, 'id' | 'title' | 'slug'>;
      revisions: Awaited<ReturnType<ReturnType<typeof createContentService>['listRevisions']>>;
    }
  | {
      kind: 'shares';
      content: Pick<ContentItem, 'id' | 'title' | 'status'>;
      shares: Awaited<ReturnType<ReturnType<typeof createContentShareService>['listContentShares']>>;
      sharePagePath: string;
    }
  | { kind: 'knowledge'; title: string; treeApiHref: string }
  | { kind: 'media'; props: AdminMediaLibraryProps }
  | { kind: 'tags'; props: AdminTagsPanelProps }
  | { kind: 'operations'; props: AdminOperationsPanelProps; activeKey: AdminOperationKey }
  | { kind: 'rum'; model: RumOperationsModel }
  | { kind: 'settings'; props: AdminSettingsPanelProps }
  | { kind: 'not-found'; title: string; message: string };

export interface AdminShellPageData {
  model: AdminShellModel;
  payload: AdminShellPayload;
}

export class AdminShellNotFoundError extends Error {
  readonly status = 404;

  constructor(message: string) {
    super(message);
    this.name = 'AdminShellNotFoundError';
  }
}

export interface AdminShellLoaderDependencies {
  listAdminContent(): Promise<ContentItem[]>;
  getContentForEditor(contentId: string): Promise<{
    content: {
      id: string;
      slug: string;
      title: string;
      subtitle: string | null;
      excerpt: string;
      readingMinutes: number;
      category: string | null;
      series: string | null;
      location: string | null;
      bodyJson: string;
      tagsJson: string;
    };
    revisions: PlateContentEditorProps['initialRevisions'];
  }>;
  getContentRevisions(contentId: string): Promise<{
    content: Pick<ContentItem, 'id' | 'title' | 'slug'>;
    revisions: Extract<AdminShellPayload, { kind: 'revisions' }>['revisions'];
  }>;
  getContentShares(contentId: string): Promise<{
    content: Pick<ContentItem, 'id' | 'title' | 'status'>;
    shares: Extract<AdminShellPayload, { kind: 'shares' }>['shares'];
  }>;
  listMediaRows(): Promise<AdminMediaRow[]>;
  listTags(): Promise<ListedTag[]>;
  getSiteSettings(): Promise<SiteSettings>;
  getRumOperationsModel(): Promise<RumOperationsModel>;
}

export async function loadAdminShellPageData(
  pathname: string,
  dependencies: AdminShellLoaderDependencies = createRuntimeDependencies(),
): Promise<AdminShellPageData> {
  const model = createAdminShellModel(pathname);
  const route = model.route;

  if (route.dataKind === 'content-list') {
    const content = await dependencies.listAdminContent();
    const rows = createAdminWorkbenchRows(content);

    return {
      model,
      payload: {
        kind: 'content-list',
        props: {
          rows,
          createActions: createAdminWorkbenchCreateActions(),
          summary: createAdminWorkbenchSummary(content),
          knowledgeTreePath: rows[0]?.actions.knowledgeTree ?? '/api/admin/knowledge/tree',
        },
      },
    };
  }

  if (route.dataKind === 'editor' && route.contentId) {
    try {
      const { content, revisions } = await dependencies.getContentForEditor(route.contentId);

      return {
        model,
        payload: {
          kind: 'editor',
          props: {
            contentId: content.id,
            initialSlug: content.slug,
            initialTitle: content.title,
            initialSubtitle: content.subtitle ?? undefined,
            initialExcerpt: content.excerpt,
            initialReadingMinutes: content.readingMinutes,
            initialTags: JSON.parse(content.tagsJson) as string[],
            initialCategory: content.category ?? undefined,
            initialSeries: content.series ?? undefined,
            initialLocation: content.location ?? undefined,
            initialBlocks: JSON.parse(content.bodyJson) as ContentBlock[],
            initialRevisions: revisions,
          },
        },
      };
    } catch (error) {
      if (error instanceof AdminShellNotFoundError) {
        return createNotFoundPageData(model, error.message);
      }

      throw error;
    }
  }

  if (route.dataKind === 'revisions' && route.contentId) {
    try {
      const { content, revisions } = await dependencies.getContentRevisions(route.contentId);
      return { model, payload: { kind: 'revisions', content, revisions } };
    } catch (error) {
      if (error instanceof AdminShellNotFoundError) {
        return createNotFoundPageData(model, error.message);
      }

      throw error;
    }
  }

  if (route.dataKind === 'shares' && route.contentId) {
    try {
      const { content, shares } = await dependencies.getContentShares(route.contentId);

      return {
        model,
        payload: {
          kind: 'shares',
          content,
          shares,
          sharePagePath: `/admin/content/${encodeURIComponent(route.contentId)}/shares/`,
        },
      };
    } catch (error) {
      if (error instanceof AdminShellNotFoundError) {
        return createNotFoundPageData(model, error.message);
      }

      throw error;
    }
  }

  if (route.dataKind === 'knowledge') {
    return {
      model,
      payload: { kind: 'knowledge', title: '知识树', treeApiHref: '/api/admin/knowledge/tree' },
    };
  }

  if (route.dataKind === 'media') {
    return { model, payload: { kind: 'media', props: { initialRows: await dependencies.listMediaRows() } } };
  }

  if (route.dataKind === 'tags') {
    const tags = await dependencies.listTags();

    return {
      model,
      payload: {
        kind: 'tags',
        props: createAdminTagsPanelProps({
          tags,
          filters: { visibility: 'all', query: '' },
        }),
      },
    };
  }

  if (route.dataKind === 'operations' && route.operationKey) {
    return {
      model,
      payload: {
        kind: 'operations',
        activeKey: route.operationKey,
        props: {
          model: createAdminOperationsModel({ activeKey: route.operationKey }),
          activeKey: route.operationKey,
        },
      },
    };
  }

  if (route.dataKind === 'settings') {
    const settings = await dependencies.getSiteSettings();
    return {
      model,
      payload: {
        kind: 'settings',
        props: {
          initialSettings: settings,
          diagnostics: diagnoseSiteSettings(settings),
          endpoint: '/api/admin/settings',
        },
      },
    };
  }

  if (route.dataKind === 'rum') {
    return {
      model,
      payload: { kind: 'rum', model: await dependencies.getRumOperationsModel() },
    };
  }

  return createNotFoundPageData(model, `${route.pathname} 不属于后台 SPA shell 已知路由。`);
}

function createRuntimeDependencies(): AdminShellLoaderDependencies {
  return {
    async listAdminContent() {
      const service = createContentService(await getContentDatabase());
      return service.listAdminContent();
    },
    async getContentForEditor(contentId) {
      const database = await getContentDatabase();
      const content = await findContentRow(database, contentId);
      const revisions = await createContentService(database).listRevisions(content.id);

      return { content, revisions };
    },
    async getContentRevisions(contentId) {
      const database = await getContentDatabase();
      const content = await findContentRow(database, contentId);
      const revisions = await createContentService(database).listRevisions(contentId);

      return {
        content: {
          id: content.id,
          title: content.title,
          slug: content.slug,
        },
        revisions,
      };
    },
    async getContentShares(contentId) {
      const database = await getContentDatabase();
      const content = await findContentRow(database, contentId);
      const shares = await createContentShareService(database).listContentShares(contentId);

      return {
        content: {
          id: content.id,
          title: content.title,
          status: content.status as ContentItem['status'],
        },
        shares,
      };
    },
    async listMediaRows() {
      const service = await getMediaService();
      return createAdminMediaRows(await service.listAssets());
    },
    async listTags() {
      const tags = createTagService(await getContentDatabase());
      return tags.listTags({ visibility: 'all' });
    },
    async getSiteSettings() {
      const database = await getContentDatabase();
      return createSiteSettingsService(database).getSettings();
    },
    async getRumOperationsModel() {
      const aggregate = await createRumService(await getContentDatabase()).aggregateMetrics();
      return createRumOperationsModel({ aggregate });
    },
  };
}

async function findContentRow(database: Awaited<ReturnType<typeof getContentDatabase>>, contentId: string) {
  const content = await database.db.query.contentItems.findFirst({
    where: eq(schema.contentItems.id, contentId),
  });

  if (!content) {
    throw new AdminShellNotFoundError(`Content not found: ${contentId}`);
  }

  return content;
}

function createNotFoundPageData(model: AdminShellModel, message: string): AdminShellPageData {
  return {
    model: {
      ...model,
      activeKey: 'not-found',
      route: {
        ...model.route,
        key: 'not-found',
        dataKind: 'not-found',
        title: '后台页面不存在',
        status: 404,
      },
    },
    payload: {
      kind: 'not-found',
      title: '后台页面不存在',
      message,
    },
  };
}
