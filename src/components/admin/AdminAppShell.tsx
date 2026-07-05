import * as React from 'react';
import type { AdminShellModel } from '../../lib/admin/admin-shell.ts';
import type { AdminShellPayload } from '../../lib/admin/admin-shell-loader.ts';

const AdminContentWorkbench = React.lazy(() => import('./AdminContentWorkbench.tsx'));
const AdminKnowledgePanel = React.lazy(() => import('./AdminKnowledgePanel.tsx'));
const AdminMediaLibrary = React.lazy(() => import('./AdminMediaLibrary.tsx'));
const AdminOperationsPanel = React.lazy(() => import('./AdminOperationsPanel.tsx'));
const AdminRevisionsPanel = React.lazy(() => import('./AdminRevisionsPanel.tsx'));
const AdminRumPanel = React.lazy(() => import('./AdminRumPanel.tsx'));
const AdminSettingsPanel = React.lazy(() => import('./AdminSettingsPanel.tsx'));
const AdminSharesPanel = React.lazy(() => import('./AdminSharesPanel.tsx'));
const AdminTagsPanel = React.lazy(() => import('./AdminTagsPanel.tsx'));
const PlateContentEditor = React.lazy(() => import('./PlateContentEditor.tsx'));

export interface AdminAppShellProps {
  initialModel: AdminShellModel;
  initialPayload: AdminShellPayload;
}

interface ShellResponse {
  model: AdminShellModel;
  payload: AdminShellPayload;
}

export default function AdminAppShell({ initialModel, initialPayload }: AdminAppShellProps) {
  const [model, setModel] = React.useState(initialModel);
  const [payload, setPayload] = React.useState(initialPayload);
  const [status, setStatus] = React.useState<'idle' | 'loading' | 'error'>('idle');
  const [error, setError] = React.useState('');
  const shellApiHref = initialModel.shellApiHref;

  const loadPath = React.useCallback(
    async (pathname: string, options: { push: boolean }) => {
      if (pathname === model.route.pathname && status !== 'error') {
        return;
      }

      setStatus('loading');
      setError('');

      try {
        const response = await fetch(`${shellApiHref}?path=${encodeURIComponent(pathname)}`, {
          headers: { Accept: 'application/json' },
        });
        const next = (await response.json().catch(() => null)) as ShellResponse | null;

        if (!next) {
          setStatus('error');
          setError(`后台路由加载失败：${response.status}`);
          return;
        }

        if (!response.ok && response.status !== 404) {
          setStatus('error');
          setError(`后台路由加载失败：${response.status}`);
          return;
        }

        setModel(next.model);
        setPayload(next.payload);
        setStatus('idle');

        if (options.push && window.location.pathname !== next.model.route.canonicalPath) {
          window.history.pushState(null, '', next.model.route.canonicalPath);
        }
      } catch {
        setStatus('error');
        setError('后台路由加载失败');
      }
    },
    [model.route.pathname, shellApiHref, status],
  );

  React.useEffect(() => {
    const onPopState = () => {
      void loadPath(window.location.pathname, { push: false });
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [loadPath]);

  function onNavigate(event: React.MouseEvent<HTMLElement>) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }

    const target = event.target instanceof Element ? event.target : null;
    const anchor = target?.closest('a[href]');

    if (!(anchor instanceof HTMLAnchorElement) || (anchor.target && anchor.target !== '_self')) {
      return;
    }

    const url = new URL(anchor.href, window.location.href);

    if (url.origin !== window.location.origin || !url.pathname.startsWith('/admin')) {
      return;
    }

    event.preventDefault();
    void loadPath(url.pathname, { push: true });
  }

  return (
    <div className="admin-shell" onClick={onNavigate}>
      <nav className="admin-shell__nav" aria-label="后台导航">
        {model.navItems.map((item) => (
          <a
            aria-current={model.activeKey === item.key ? 'page' : undefined}
            className="admin-shell__nav-link"
            href={item.href}
            key={item.key}
          >
            {item.label}
          </a>
        ))}
      </nav>

      {status === 'loading' && <p className="admin-shell__status">加载中...</p>}
      {status === 'error' && <p className="admin-shell__status">{error}</p>}

      <React.Suspense fallback={<p className="admin-shell__status">加载模块...</p>}>
        <AdminShellRouteView payload={payload} />
      </React.Suspense>
    </div>
  );
}

function AdminShellRouteView({ payload }: { payload: AdminShellPayload }) {
  if (payload.kind === 'content-list') {
    return <AdminContentWorkbench {...payload.props} />;
  }

  if (payload.kind === 'editor') {
    return (
      <section className="admin-editor-page">
        <header className="admin-editor-page__header">
          <div>
            <p className="admin-editor-page__eyebrow">内容工作台</p>
            <h1 className="admin-editor-page__title">编辑草稿</h1>
          </div>
          <a className="admin-editor-page__back" href="/admin/content/">
            返回工作台
          </a>
        </header>
        <PlateContentEditor {...payload.props} />
      </section>
    );
  }

  if (payload.kind === 'revisions') {
    return <AdminRevisionsPanel {...payload} />;
  }

  if (payload.kind === 'shares') {
    return <AdminSharesPanel {...payload} />;
  }

  if (payload.kind === 'knowledge') {
    return <AdminKnowledgePanel title={payload.title} treeApiHref={payload.treeApiHref} />;
  }

  if (payload.kind === 'media') {
    return <AdminMediaLibrary {...payload.props} />;
  }

  if (payload.kind === 'tags') {
    return <AdminTagsPanel {...payload.props} />;
  }

  if (payload.kind === 'operations') {
    return <AdminOperationsPanel {...payload.props} />;
  }

  if (payload.kind === 'rum') {
    return <AdminRumPanel initialModel={payload.model} />;
  }

  if (payload.kind === 'settings') {
    return <AdminSettingsPanel {...payload.props} />;
  }

  return (
    <section className="admin-detail">
      <h1 className="admin-detail__title">{payload.title}</h1>
      <p className="admin-detail__empty">{payload.message}</p>
    </section>
  );
}
