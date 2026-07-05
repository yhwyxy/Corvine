import * as React from 'react';
import {
  filterAdminWorkbenchRows,
  type AdminWorkbenchCreateAction,
  type AdminWorkbenchRow,
  type AdminWorkbenchSummary,
} from '../../lib/content/admin-workbench.ts';
import { formatContentDate, getTypeLabel } from '../../lib/content/format.ts';
import type { ContentStatus, PublicContentType } from '../../lib/content/types.ts';

export interface AdminContentWorkbenchProps {
  rows: AdminWorkbenchRow[];
  createActions: AdminWorkbenchCreateAction[];
  summary: AdminWorkbenchSummary;
  knowledgeTreePath: string;
}

const statusLabel = {
  all: '全部状态',
  draft: '草稿',
  published: '已发布',
  archived: '归档',
} as const;

const visibilityLabel = {
  private: '私有',
  public: '公开',
  unlisted: '非公开',
} as const;

const typeLabel = {
  all: '全部类型',
  post: '长文',
  knowledge: '知识',
  dynamic: '动态',
} as const;

export default function AdminContentWorkbench({
  rows,
  createActions,
  summary,
  knowledgeTreePath,
}: AdminContentWorkbenchProps) {
  const [status, setStatus] = React.useState<ContentStatus | 'all'>('all');
  const [type, setType] = React.useState<PublicContentType | 'all'>('all');
  const [query, setQuery] = React.useState('');

  const filteredRows = React.useMemo(
    () => filterAdminWorkbenchRows(rows, { status, type, query }),
    [rows, status, type, query],
  );

  return (
    <section className="admin-workbench">
      <header className="admin-workbench__header">
        <div>
          <p className="admin-workbench__eyebrow">Admin</p>
          <h1 className="admin-workbench__title">内容工作台</h1>
        </div>
        <div className="admin-workbench__toolbar">
          {createActions.map((action) => (
            <form key={action.type} method="post" action={action.action}>
              <input type="hidden" name="type" value={action.type} />
              <button className="admin-workbench__toolbar-action" type="submit">
                {action.label}
              </button>
            </form>
          ))}
          <a className="admin-workbench__toolbar-action" href={knowledgeTreePath}>
            知识树
          </a>
          <a className="admin-workbench__toolbar-action" href="/admin/media/">
            媒体库
          </a>
        </div>
      </header>

      <div className="admin-workbench__summary" aria-label="内容统计">
        <span>{summary.total} 篇内容</span>
        <span>{summary.byStatus.draft} 草稿</span>
        <span>{summary.byStatus.published} 已发布</span>
        <span>{summary.byStatus.archived} 归档</span>
        <span>{summary.byType.post} 长文</span>
        <span>{summary.byType.knowledge} 知识</span>
        <span>{summary.byType.dynamic} 动态</span>
      </div>

      <div className="admin-workbench__filters" aria-label="内容筛选">
        <label className="admin-workbench__filter">
          <span>搜索</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="标题、slug、标签"
          />
        </label>
        <label className="admin-workbench__filter">
          <span>状态</span>
          <select
            value={status}
            onChange={(event) => setStatus(event.currentTarget.value as ContentStatus | 'all')}
          >
            {Object.entries(statusLabel).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="admin-workbench__filter">
          <span>类型</span>
          <select
            value={type}
            onChange={(event) => setType(event.currentTarget.value as PublicContentType | 'all')}
          >
            {Object.entries(typeLabel).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {filteredRows.length === 0 ? (
        <p className="admin-workbench__empty">没有匹配的内容。</p>
      ) : (
        <ol className="admin-workbench__list">
          {filteredRows.map((row) => {
            const content = row.content;
            const canShare = content.status === 'published';
            const canArchive = content.status === 'published';

            return (
              <li className="admin-workbench__row" key={content.id}>
                <div className="admin-workbench__main">
                  <div className="admin-workbench__meta">
                    <span>{getTypeLabel(content.type)}</span>
                    <span>{statusLabel[content.status]}</span>
                    <span>{visibilityLabel[content.visibility]}</span>
                    <time dateTime={content.publishedAt ?? content.updatedAt}>
                      {formatContentDate(content)}
                    </time>
                  </div>
                  <h2 className="admin-workbench__item-title">
                    <a href={row.actions.edit}>{content.title}</a>
                  </h2>
                  <p className="admin-workbench__excerpt">{content.excerpt}</p>
                </div>

                <div className="admin-workbench__actions" aria-label={`${content.title} 操作`}>
                  <a className="admin-workbench__action" href={row.actions.edit}>
                    编辑
                  </a>
                  <form method="post" action={row.actions.publish}>
                    <button className="admin-workbench__action" type="submit">
                      发布
                    </button>
                  </form>
                  {canArchive && (
                    <form method="post" action={row.actions.archive}>
                      <input type="hidden" name="redirectTo" value="/admin/content/" />
                      <button className="admin-workbench__action" type="submit">
                        归档
                      </button>
                    </form>
                  )}
                  <a className="admin-workbench__action" href={row.actions.revisions}>
                    版本
                  </a>
                  {canShare ? (
                    <>
                      <a className="admin-workbench__action" href={row.actions.export}>
                        导出
                      </a>
                      <form method="post" action={row.actions.share}>
                        <button className="admin-workbench__action" type="submit">
                          分享
                        </button>
                      </form>
                    </>
                  ) : (
                    <>
                      <span className="admin-workbench__action admin-workbench__action--disabled">
                        导出
                      </span>
                      <span className="admin-workbench__action admin-workbench__action--disabled">
                        分享
                      </span>
                    </>
                  )}
                  {row.publicPath && (
                    <a className="admin-workbench__action" href={row.publicPath}>
                      公开页
                    </a>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
