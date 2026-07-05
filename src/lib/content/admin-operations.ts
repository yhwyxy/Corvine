export type AdminOperationKey = 'jobs' | 'audit' | 'settings' | 'tags';

export interface AdminOperationRoute {
  key: AdminOperationKey;
  label: string;
  href: string;
  summary: string;
  apiHrefs: string[];
  status: string;
  requiresAdmin: boolean;
  cacheControl: 'private, no-store';
}

export interface AdminOperationsModel {
  title: string;
  eyebrow: string;
  routes: AdminOperationRoute[];
}

export function createAdminOperationsModel(
  input: {
    activeKey?: AdminOperationKey;
    tagCounts?: { public: number; internal: number };
  } = {},
): AdminOperationsModel {
  const tagStatus = input.tagCounts
    ? `${input.tagCounts.public} public / ${input.tagCounts.internal} internal`
    : 'Public and internal taxonomy';

  return {
    eyebrow: 'Admin',
    title: '运维控制台',
    routes: [
      createRoute({
        key: 'jobs',
        label: '任务',
        href: '/admin/jobs/',
        summary: '查看后台任务队列、运行状态和失败重试入口。',
        apiHrefs: ['/api/admin/jobs'],
        status: 'Queue diagnostics',
      }),
      createRoute({
        key: 'audit',
        label: '审计',
        href: '/admin/audit/',
        summary: '筛选管理员操作、导出审计记录和检查安全事件。',
        apiHrefs: ['/api/admin/audit'],
        status: 'Audit export ready',
      }),
      createRoute({
        key: 'settings',
        label: '设置',
        href: '/admin/settings/',
        summary: '检查运行时诊断、AI provider 状态和生产配置。',
        apiHrefs: ['/api/admin/diagnostics', '/api/admin/ai/status'],
        status: 'Runtime checks',
      }),
      createRoute({
        key: 'tags',
        label: '标签',
        href: '/admin/tags/',
        summary: '管理 public/internal 标签模型，并检查内容分配影响。',
        apiHrefs: [],
        status: tagStatus,
      }),
    ].map((route) => ({
      ...route,
      status: route.key === input.activeKey ? `${route.status} · current` : route.status,
    })),
  };
}

function createRoute(input: Omit<AdminOperationRoute, 'requiresAdmin' | 'cacheControl'>) {
  return {
    ...input,
    requiresAdmin: true,
    cacheControl: 'private, no-store' as const,
  };
}
