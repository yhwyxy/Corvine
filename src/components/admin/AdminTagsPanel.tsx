import * as React from 'react';
import type { AdminTagsFilters, AdminTagsPanelProps } from '../../lib/content/admin-tags.ts';
import type { DeleteTagPreview, ListedTag, TagVisibility } from '../../lib/content/tag-service.ts';

type MutationStatus = 'idle' | 'loading' | 'error';

export default function AdminTagsPanel(props: AdminTagsPanelProps) {
  const { initialTags, filters, endpoints } = props;
  const [tags, setTags] = React.useState(initialTags);
  const [visibility, setVisibility] = React.useState<AdminTagsFilters['visibility']>(filters.visibility);
  const [query, setQuery] = React.useState(filters.query);
  const [draft, setDraft] = React.useState({ name: '', visibility: 'public' as TagVisibility });
  const [editingSlug, setEditingSlug] = React.useState('');
  const [status, setStatus] = React.useState<MutationStatus>('idle');
  const [error, setError] = React.useState('');
  const [deletePreview, setDeletePreview] = React.useState<DeleteTagPreview | undefined>();

  const currentSummary = React.useMemo(() => summarizeTags(tags), [tags]);
  const isEditing = Boolean(editingSlug);

  const refreshTags = React.useCallback(async (signal?: AbortSignal): Promise<string | undefined> => {
    const url = new URL(endpoints.list, window.location.origin);
    url.searchParams.set('visibility', visibility);
    if (query.trim()) {
      url.searchParams.set('q', query.trim());
    }

    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal,
    });

    if (!response.ok) {
      return `标签列表加载失败：${response.status}`;
    }

    const body = (await response.json()) as { tags: ListedTag[] };
    setTags(body.tags);
    return undefined;
  }, [endpoints.list, query, visibility]);

  React.useEffect(() => {
    const controller = new AbortController();

    async function loadTags() {
      try {
        const refreshError = await refreshTags(controller.signal);
        if (refreshError) {
          setStatus('error');
          setError(refreshError);
          return;
        }

        setStatus('idle');
      } catch (loadError) {
        if (loadError instanceof DOMException && loadError.name === 'AbortError') {
          return;
        }

        setStatus('error');
        setError('标签列表加载失败');
      }
    }

    const timer = window.setTimeout(() => {
      void loadTags();
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [refreshTags]);

  async function refreshAfterMutation() {
    try {
      const refreshError = await refreshTags();
      if (refreshError) {
        setStatus('error');
        setError(refreshError);
        return false;
      }

      return true;
    } catch {
      setStatus('error');
      setError('标签列表加载失败');
      return false;
    }
  }

  async function submitTag(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus('loading');
    setError('');

    const method = editingSlug ? 'PATCH' : 'POST';
    const endpoint = editingSlug ? `${endpoints.list}/${encodeURIComponent(editingSlug)}` : endpoints.create;
    const response = await fetch(endpoint, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(draft),
    });
    const body = (await response.json().catch(() => ({}))) as { tag?: ListedTag; error?: string };

    if (!response.ok || !body.tag) {
      setStatus('error');
      setError(body.error ?? '标签保存失败');
      return;
    }

    if (!(await refreshAfterMutation())) {
      return;
    }

    setDraft({ name: '', visibility: 'public' });
    setEditingSlug('');
    setStatus('idle');
  }

  async function previewDelete(slug: string) {
    setStatus('loading');
    setError('');

    const response = await fetch(`${endpoints.list}/${encodeURIComponent(slug)}/delete-preview`, {
      headers: { Accept: 'application/json' },
    });
    const body = (await response.json().catch(() => ({}))) as {
      preview?: DeleteTagPreview;
      error?: string;
    };

    if (!response.ok || !body.preview) {
      setStatus('error');
      setError(body.error ?? '删除影响预览失败');
      return;
    }

    setDeletePreview(body.preview);
    setStatus('idle');
  }

  async function confirmDelete() {
    if (!deletePreview) {
      return;
    }

    setStatus('loading');
    setError('');

    const response = await fetch(`${endpoints.list}/${encodeURIComponent(deletePreview.slug)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ expectedContentCount: deletePreview.contentCount }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      deleted?: DeleteTagPreview;
      preview?: DeleteTagPreview;
      error?: string;
    };

    if (!response.ok || !body.deleted) {
      setStatus('error');
      setError(body.error ?? '标签删除失败');
      if (body.preview) {
        setDeletePreview(body.preview);
      }
      return;
    }

    if (!(await refreshAfterMutation())) {
      return;
    }

    setDeletePreview(undefined);
    setStatus('idle');
  }

  function startEdit(tag: ListedTag) {
    setEditingSlug(tag.slug);
    setDraft({ name: tag.name, visibility: tag.visibility });
    setDeletePreview(undefined);
  }

  return (
    <section className="admin-tags">
      <header className="admin-tags__header">
        <div>
          <p className="admin-tags__eyebrow">Admin</p>
          <h1 className="admin-tags__title">标签管理</h1>
        </div>
      </header>

      <div className="admin-tags__summary" aria-label="标签统计">
        <span>{currentSummary.total} 个标签</span>
        <span>{currentSummary.public} public</span>
        <span>{currentSummary.internal} internal</span>
        <span>{currentSummary.assignedContent} 个内容关联</span>
      </div>

      <div className="admin-tags__filters" aria-label="标签筛选">
        <label className="admin-tags__field">
          <span>搜索</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="名称或 slug"
          />
        </label>
        <label className="admin-tags__field">
          <span>可见性</span>
          <select
            value={visibility}
            onChange={(event) => setVisibility(event.currentTarget.value as AdminTagsFilters['visibility'])}
          >
            <option value="all">全部</option>
            <option value="public">public</option>
            <option value="internal">internal</option>
          </select>
        </label>
      </div>

      <form className="admin-tags__form" onSubmit={submitTag}>
        <label className="admin-tags__field">
          <span>{isEditing ? '编辑标签' : '新建标签'}</span>
          <input
            value={draft.name}
            onChange={(event) => {
              const name = event.currentTarget.value;
              setDraft((current) => ({ ...current, name }));
            }}
            required
          />
        </label>
        <label className="admin-tags__field">
          <span>类型</span>
          <select
            value={draft.visibility}
            onChange={(event) => {
              const nextVisibility = event.currentTarget.value as TagVisibility;
              setDraft((current) => ({
                ...current,
                visibility: nextVisibility,
              }));
            }}
          >
            <option value="public">public</option>
            <option value="internal">internal</option>
          </select>
        </label>
        <div className="admin-tags__actions">
          <button className="admin-tags__button" type="submit" disabled={status === 'loading'}>
            {isEditing ? '保存标签' : '创建标签'}
          </button>
          {isEditing && (
            <button
              className="admin-tags__button admin-tags__button--ghost"
              type="button"
              onClick={() => {
                setEditingSlug('');
                setDraft({ name: '', visibility: 'public' });
              }}
            >
              取消
            </button>
          )}
        </div>
      </form>

      {error && <p className="admin-tags__error">{error}</p>}

      <ol className="admin-tags__list">
        {tags.map((tag) => (
          <li className="admin-tags__item" key={tag.slug}>
            <div>
              <p className="admin-tags__meta">
                <span>{tag.visibility}</span>
                <span>{tag.slug}</span>
                <span>{tag.contentCount} 个内容</span>
              </p>
              <h2 className="admin-tags__item-title">{tag.name}</h2>
            </div>
            <div className="admin-tags__row-actions">
              <button
                className="admin-tags__button admin-tags__button--ghost"
                type="button"
                onClick={() => startEdit(tag)}
              >
                编辑
              </button>
              <button
                className="admin-tags__button admin-tags__button--danger"
                type="button"
                onClick={() => void previewDelete(tag.slug)}
              >
                删除
              </button>
            </div>
          </li>
        ))}
      </ol>

      {deletePreview && (
        <section className="admin-tags__delete-preview" aria-label="删除影响预览">
          <h2>删除 {deletePreview.name}</h2>
          <p>{deletePreview.contentCount} 个内容将失去这个标签关联。</p>
          <div className="admin-tags__actions">
            <button
              className="admin-tags__button admin-tags__button--danger"
              type="button"
              onClick={() => void confirmDelete()}
            >
              确认删除
            </button>
            <button
              className="admin-tags__button admin-tags__button--ghost"
              type="button"
              onClick={() => setDeletePreview(undefined)}
            >
              取消
            </button>
          </div>
        </section>
      )}
    </section>
  );
}

function summarizeTags(tags: ListedTag[]) {
  return {
    total: tags.length,
    public: tags.filter((tag) => tag.visibility === 'public').length,
    internal: tags.filter((tag) => tag.visibility === 'internal').length,
    assignedContent: tags.reduce((total, tag) => total + tag.contentCount, 0),
  };
}
