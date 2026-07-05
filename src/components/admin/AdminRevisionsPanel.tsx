import type { AdminShellPayload } from '../../lib/admin/admin-shell-loader.ts';
import { formatDate } from '../../lib/content/format.ts';

type AdminRevisionsPanelProps = Extract<AdminShellPayload, { kind: 'revisions' }>;

export default function AdminRevisionsPanel({ content, revisions }: AdminRevisionsPanelProps) {
  return (
    <section className="admin-detail">
      <header className="admin-detail__header">
        <div>
          <p className="admin-detail__eyebrow">内容工作台</p>
          <h1 className="admin-detail__title">发布版本</h1>
          <p className="admin-detail__subtitle">{content.title}</p>
        </div>
        <a className="admin-detail__back" href="/admin/content/">
          返回工作台
        </a>
      </header>

      {revisions.length === 0 ? (
        <p className="admin-detail__empty">暂无发布版本。</p>
      ) : (
        <ol className="admin-detail__list">
          {revisions.map((revision) => (
            <li className="admin-detail__item" key={revision.id}>
              <div>
                <p className="admin-detail__meta">
                  <span>#{revision.revisionNo}</span>
                  <span>{revision.reason}</span>
                  <time dateTime={revision.createdAt}>{formatDate(revision.createdAt)}</time>
                </p>
                <h2 className="admin-detail__item-title">{revision.title}</h2>
                <p className="admin-detail__body">{revision.excerpt}</p>
                <p className="admin-detail__tags">{revision.tags.join(' / ')}</p>
              </div>
              <code className="admin-detail__slug">{revision.slug}</code>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
