interface AdminKnowledgePanelProps {
  title: string;
  treeApiHref: string;
}

export default function AdminKnowledgePanel({ title, treeApiHref }: AdminKnowledgePanelProps) {
  return (
    <section className="admin-detail">
      <header className="admin-detail__header">
        <div>
          <p className="admin-detail__eyebrow">内容工作台</p>
          <h1 className="admin-detail__title">{title}</h1>
          <p className="admin-detail__subtitle">知识库目录和文章关联入口</p>
        </div>
        <a className="admin-detail__back" href="/admin/content/">
          内容工作台
        </a>
      </header>
      <p className="admin-detail__body">
        知识树数据入口：<code>{treeApiHref}</code>
      </p>
    </section>
  );
}
