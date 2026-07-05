import type { AdminOperationKey } from '../content/admin-operations.ts';

export type AdminShellRouteKey =
  | 'content'
  | 'content-edit'
  | 'content-revisions'
  | 'content-shares'
  | 'knowledge'
  | 'media'
  | 'jobs'
  | 'audit'
  | 'performance'
  | 'settings'
  | 'tags'
  | 'not-found';

export type AdminShellDataKind =
  | 'content-list'
  | 'editor'
  | 'revisions'
  | 'shares'
  | 'knowledge'
  | 'media'
  | 'tags'
  | 'operations'
  | 'rum'
  | 'settings'
  | 'not-found';

export interface AdminShellRouteMatch {
  key: AdminShellRouteKey;
  dataKind: AdminShellDataKind;
  pathname: string;
  canonicalPath: string;
  title: string;
  contentId?: string;
  operationKey?: AdminOperationKey;
  status: 200 | 404;
}

export interface AdminShellNavItem {
  key: AdminShellRouteKey;
  label: string;
  href: string;
  group: 'content' | 'library' | 'operations';
  dataKind: AdminShellDataKind;
}

export interface AdminShellModel {
  initialPath: string;
  activeKey: AdminShellRouteKey;
  route: AdminShellRouteMatch;
  navItems: AdminShellNavItem[];
  shellApiHref: string;
}

const operationRoutes = new Map<string, { key: AdminOperationKey; title: string }>([
  ['jobs', { key: 'jobs', title: '后台任务' }],
  ['audit', { key: 'audit', title: '审计日志' }],
]);

export const adminShellNavItems: AdminShellNavItem[] = [
  { key: 'content', label: '内容', href: '/admin/content/', group: 'content', dataKind: 'content-list' },
  { key: 'knowledge', label: '知识', href: '/admin/knowledge/', group: 'content', dataKind: 'knowledge' },
  { key: 'media', label: '媒体', href: '/admin/media/', group: 'library', dataKind: 'media' },
  { key: 'jobs', label: '任务', href: '/admin/jobs/', group: 'operations', dataKind: 'operations' },
  { key: 'audit', label: '审计', href: '/admin/audit/', group: 'operations', dataKind: 'operations' },
  { key: 'performance', label: '性能', href: '/admin/performance/', group: 'operations', dataKind: 'rum' },
  { key: 'settings', label: '设置', href: '/admin/settings/', group: 'operations', dataKind: 'settings' },
  { key: 'tags', label: '标签', href: '/admin/tags/', group: 'operations', dataKind: 'tags' },
];

export function normalizeAdminPath(pathname: string): string {
  const pathOnly = pathname.split('?')[0]?.split('#')[0] ?? '/admin/';

  if (!pathOnly.startsWith('/admin')) {
    return '/admin/';
  }

  return pathOnly.endsWith('/') ? pathOnly : `${pathOnly}/`;
}

export function matchAdminShellRoute(pathname: string): AdminShellRouteMatch {
  const normalized = normalizeAdminPath(pathname);
  const segments = normalized.split('/').filter(Boolean);
  const [, section, contentId, action] = segments;

  if (normalized === '/admin/' || normalized === '/admin/content/') {
    return createMatch({
      key: 'content',
      dataKind: 'content-list',
      pathname: normalized,
      canonicalPath: '/admin/content/',
      title: '内容工作台',
    });
  }

  if (section === 'content' && contentId && (!action || action === 'edit')) {
    return createMatch({
      key: 'content-edit',
      dataKind: 'editor',
      pathname: normalized,
      canonicalPath: `/admin/content/${encodeURIComponent(contentId)}/`,
      title: '编辑内容',
      contentId,
    });
  }

  if (section === 'content' && contentId && action === 'revisions') {
    return createMatch({
      key: 'content-revisions',
      dataKind: 'revisions',
      pathname: normalized,
      canonicalPath: `/admin/content/${encodeURIComponent(contentId)}/revisions/`,
      title: '发布版本',
      contentId,
    });
  }

  if (section === 'content' && contentId && action === 'shares') {
    return createMatch({
      key: 'content-shares',
      dataKind: 'shares',
      pathname: normalized,
      canonicalPath: `/admin/content/${encodeURIComponent(contentId)}/shares/`,
      title: '分享设置',
      contentId,
    });
  }

  if (section === 'knowledge' && segments.length === 2) {
    return createMatch({
      key: 'knowledge',
      dataKind: 'knowledge',
      pathname: normalized,
      canonicalPath: '/admin/knowledge/',
      title: '知识树',
    });
  }

  if (section === 'media' && segments.length === 2) {
    return createMatch({
      key: 'media',
      dataKind: 'media',
      pathname: normalized,
      canonicalPath: '/admin/media/',
      title: '媒体库',
    });
  }

  if (section === 'tags' && segments.length === 2) {
    return createMatch({
      key: 'tags',
      dataKind: 'tags',
      pathname: normalized,
      canonicalPath: '/admin/tags/',
      title: '标签管理',
    });
  }

  if (section === 'settings' && segments.length === 2) {
    return createMatch({
      key: 'settings',
      dataKind: 'settings',
      pathname: normalized,
      canonicalPath: '/admin/settings/',
      title: '站点设置',
    });
  }

  if (section === 'performance' && segments.length === 2) {
    return createMatch({
      key: 'performance',
      dataKind: 'rum',
      pathname: normalized,
      canonicalPath: '/admin/performance/',
      title: '性能观测',
    });
  }

  const operation = section ? operationRoutes.get(section) : undefined;

  if (operation && segments.length === 2) {
    return createMatch({
      key: operation.key,
      dataKind: 'operations',
      pathname: normalized,
      canonicalPath: `/admin/${operation.key}/`,
      title: operation.title,
      operationKey: operation.key,
    });
  }

  return {
    key: 'not-found',
    dataKind: 'not-found',
    pathname: normalized,
    canonicalPath: normalized,
    title: '后台页面不存在',
    status: 404,
  };
}

export function createAdminShellModel(pathname: string): AdminShellModel {
  const route = matchAdminShellRoute(pathname);

  return {
    initialPath: route.pathname,
    activeKey: route.key,
    route,
    navItems: adminShellNavItems,
    shellApiHref: '/api/admin/shell',
  };
}

function createMatch(input: Omit<AdminShellRouteMatch, 'status'>): AdminShellRouteMatch {
  return {
    ...input,
    status: 200,
  };
}
