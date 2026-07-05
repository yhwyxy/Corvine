import type { AdminShellPayload } from '../../lib/admin/admin-shell-loader.ts';

type AdminSharesPanelProps = Extract<AdminShellPayload, { kind: 'shares' }>;

export default function AdminSharesPanel({ content, shares, sharePagePath }: AdminSharesPanelProps) {
  return (
    <section className="admin-detail">
      <header className="admin-detail__header">
        <div>
          <p className="admin-detail__eyebrow">内容工作台</p>
          <h1 className="admin-detail__title">分享链接</h1>
          <p className="admin-detail__subtitle">{content.title}</p>
        </div>
        <a className="admin-detail__back" href="/admin/content/">
          返回工作台
        </a>
      </header>

      {content.status === 'published' ? (
        <form className="admin-share-form" method="post" action={`/api/admin/content/${content.id}/shares`}>
          <input type="hidden" name="redirectTo" value={sharePagePath} />
          <label className="admin-share-form__field">
            <span>访问密码</span>
            <input name="password" type="password" autoComplete="new-password" />
          </label>
          <label className="admin-share-form__field">
            <span>过期时间</span>
            <input name="expiresAt" type="text" placeholder="2026-07-31T12:00:00.000Z" />
          </label>
          <label className="admin-share-form__check">
            <input name="listed" type="checkbox" value="true" />
            <span>允许出现在分享列表</span>
          </label>
          <button className="admin-detail__button" type="submit">
            创建分享
          </button>
        </form>
      ) : (
        <p className="admin-detail__empty">只有已发布内容可以创建分享。</p>
      )}

      {shares.length === 0 ? (
        <p className="admin-detail__empty">暂无分享链接。</p>
      ) : (
        <ol className="admin-detail__list">
          {shares.map((share) => (
            <li className="admin-detail__item" key={share.shareCode}>
              <div>
                <p className="admin-detail__meta">
                  <span>{share.enabled && !share.revokedAt ? '有效' : '已撤销'}</span>
                  <span>{share.passwordProtected ? '有密码' : '无密码'}</span>
                  {share.expiresAt && <span>过期 {share.expiresAt}</span>}
                </p>
                <h2 className="admin-detail__item-title">
                  <a href={`/p/${share.shareCode}/`}>/p/{share.shareCode}/</a>
                </h2>
              </div>
              {share.enabled && !share.revokedAt && (
                <form method="post" action={`/api/admin/shares/${share.shareCode}/revoke`}>
                  <input type="hidden" name="redirectTo" value={sharePagePath} />
                  <button className="admin-detail__button" type="submit">
                    撤销
                  </button>
                </form>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
