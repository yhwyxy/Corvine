import type {
  AdminOperationKey,
  AdminOperationsModel,
} from '../../lib/content/admin-operations.ts';

export interface AdminOperationsPanelProps {
  model: AdminOperationsModel;
  activeKey?: AdminOperationKey;
}

export default function AdminOperationsPanel({
  model,
  activeKey,
}: AdminOperationsPanelProps) {
  return (
    <section className="admin-operations">
      <header className="admin-operations__header">
        <div>
          <p className="admin-operations__eyebrow">{model.eyebrow}</p>
          <h1 className="admin-operations__title">{model.title}</h1>
        </div>
        <a className="admin-operations__back" href="/admin/content/">
          内容工作台
        </a>
      </header>

      <nav className="admin-operations__grid" aria-label="后台运维入口">
        {model.routes.map((route) => {
          const isActive = route.key === activeKey;

          return (
            <a
              aria-current={isActive ? 'page' : undefined}
              className={[
                'admin-operations__route',
                isActive ? 'admin-operations__route--active' : '',
              ].filter(Boolean).join(' ')}
              href={route.href}
              key={route.key}
            >
              <span className="admin-operations__route-label">{route.label}</span>
              <span className="admin-operations__route-status">{route.status}</span>
              <span className="admin-operations__route-summary">{route.summary}</span>
              {route.apiHrefs.length > 0 && (
                <span className="admin-operations__apis">
                  {route.apiHrefs.map((href) => (
                    <code key={href}>{href}</code>
                  ))}
                </span>
              )}
            </a>
          );
        })}
      </nav>

      <style>{`
        .admin-operations {
          max-width: 58rem;
        }

        .admin-operations__header {
          display: flex;
          align-items: flex-end;
          justify-content: space-between;
          gap: 1rem;
          margin-bottom: 1.5rem;
          padding-bottom: 1rem;
          border-bottom: 1px solid var(--color-border-subtle);
        }

        .admin-operations__eyebrow {
          margin: 0 0 0.25rem;
          color: var(--color-text-muted);
          font-size: 0.75rem;
        }

        .admin-operations__title {
          margin: 0;
          color: var(--color-text);
          font-size: 1.5rem;
          line-height: 1.3;
        }

        .admin-operations__back {
          flex: none;
          color: var(--color-text-secondary);
          font-size: 0.875rem;
        }

        .admin-operations__grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
          gap: 0.85rem;
        }

        .admin-operations__route {
          display: grid;
          gap: 0.45rem;
          min-height: 11rem;
          border: 1px solid var(--color-border-subtle);
          border-radius: 8px;
          background: var(--color-surface-raised);
          padding: 1rem;
          color: inherit;
          text-decoration: none;
          box-shadow: var(--card-shadow);
        }

        .admin-operations__route:hover,
        .admin-operations__route--active {
          border-color: var(--color-primary);
        }

        .admin-operations__route-label {
          color: var(--color-text);
          font-size: 1rem;
          font-weight: 650;
          line-height: 1.35;
        }

        .admin-operations__route-status {
          color: var(--color-text-muted);
          font-size: 0.75rem;
        }

        .admin-operations__route-summary {
          color: var(--color-text-secondary);
          font-size: 0.875rem;
          line-height: 1.6;
        }

        .admin-operations__apis {
          display: flex;
          flex-wrap: wrap;
          gap: 0.35rem;
          align-self: end;
        }

        .admin-operations__apis code {
          overflow-wrap: anywhere;
          border: 1px solid var(--color-border-subtle);
          border-radius: 6px;
          background: var(--color-surface);
          padding: 0.25rem 0.4rem;
          color: var(--color-text-muted);
          font-size: 0.6875rem;
        }

        @media (max-width: 640px) {
          .admin-operations__header {
            align-items: flex-start;
            flex-direction: column;
          }
        }
      `}</style>
    </section>
  );
}
