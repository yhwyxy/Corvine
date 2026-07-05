import * as React from 'react';
import type { Value } from 'platejs';
import { Plate, PlateContent, usePlateEditor } from 'platejs/react';
import {
  appendImageToPlateValue,
  contentBlocksToPlateValue,
  plateValueToContentBlocks,
} from '../../lib/content/plate-editor-state.ts';
import { createAdminEditorDraftPayload } from '../../lib/content/admin-editor.ts';
import { createRevisionHistoryItems } from '../../lib/content/admin-revisions.ts';
import type { ContentRevision, RevisionHistoryItem } from '../../lib/content/admin-revisions.ts';
import type { ContentBlock } from '../../lib/content/types.ts';
import type { AiSuggestionTarget } from '../../lib/ai/admin-ai-panel.ts';
import ContentAiPanel from './ContentAiPanel.tsx';

export interface PlateContentEditorProps {
  contentId: string;
  initialSlug: string;
  initialTitle: string;
  initialSubtitle?: string;
  initialExcerpt: string;
  initialReadingMinutes: number;
  initialTags: string[];
  initialCategory?: string;
  initialSeries?: string;
  initialLocation?: string;
  initialBlocks: ContentBlock[];
  initialRevisions: ContentRevision[];
}

export default function PlateContentEditor({
  contentId,
  initialSlug,
  initialTitle,
  initialSubtitle = '',
  initialExcerpt,
  initialReadingMinutes,
  initialTags,
  initialCategory = '',
  initialSeries = '',
  initialLocation = '',
  initialBlocks,
  initialRevisions,
}: PlateContentEditorProps) {
  const initialValue = React.useMemo(
    () => contentBlocksToPlateValue(initialBlocks),
    [initialBlocks],
  );
  const editor = usePlateEditor({
    value: initialValue,
  });
  const [slug, setSlug] = React.useState(initialSlug);
  const [title, setTitle] = React.useState(initialTitle);
  const [subtitle, setSubtitle] = React.useState(initialSubtitle);
  const [excerpt, setExcerpt] = React.useState(initialExcerpt);
  const [readingMinutes, setReadingMinutes] = React.useState(String(initialReadingMinutes));
  const [tagsText, setTagsText] = React.useState(initialTags.join(', '));
  const [category, setCategory] = React.useState(initialCategory);
  const [series, setSeries] = React.useState(initialSeries);
  const [location, setLocation] = React.useState(initialLocation);
  const [value, setValue] = React.useState<Value>(initialValue);
  const [status, setStatus] = React.useState<
    'idle' | 'saving' | 'saved' | 'publishing' | 'published' | 'error'
  >('idle');
  const [autosaveStatus, setAutosaveStatus] = React.useState<
    'idle' | 'autosaving' | 'autosaved' | 'error'
  >('idle');
  const [imageStatus, setImageStatus] = React.useState<
    'idle' | 'uploading' | 'inserted' | 'error'
  >('idle');
  const [error, setError] = React.useState('');
  const [restoringRevisionId, setRestoringRevisionId] = React.useState('');
  const didHydrate = React.useRef(false);
  const revisionItems = React.useMemo(
    () => createRevisionHistoryItems(contentId, initialRevisions),
    [contentId, initialRevisions],
  );

  const isSaving = status === 'saving' || status === 'publishing';
  const contentBlocks = React.useMemo(() => plateValueToContentBlocks(value), [value]);
  const aiSourceText = React.useMemo(
    () =>
      [
        title,
        subtitle,
        excerpt,
        tagsText,
        contentBlocks.map(contentBlockToPlainText).join('\n\n'),
      ]
        .filter(Boolean)
        .join('\n\n'),
    [contentBlocks, excerpt, subtitle, tagsText, title],
  );

  const createPayload = React.useCallback(() => {
    return createAdminEditorDraftPayload({
      slug,
      title,
      subtitle,
      excerpt,
      readingMinutes,
      tagsText,
      category,
      series,
      location,
      body: contentBlocks,
    });
  }, [
    category,
    contentBlocks,
    excerpt,
    location,
    readingMinutes,
    series,
    slug,
    subtitle,
    tagsText,
    title,
  ]);

  React.useEffect(() => {
    if (!didHydrate.current) {
      didHydrate.current = true;
      return;
    }

    const timeout = window.setTimeout(() => {
      const payload = createPayload();
      setAutosaveStatus('autosaving');

      void fetch(`/api/admin/content/${encodeURIComponent(contentId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...payload,
          reason: 'autosave',
        }),
      }).then(async (response) => {
        if (!response.ok) {
          const body = await response.json().catch(() => ({ error: 'Autosave failed' }));
          setError(typeof body.error === 'string' ? body.error : 'Autosave failed');
          setAutosaveStatus('error');
          return;
        }

        setAutosaveStatus('autosaved');
      }).catch(() => {
        setError('Autosave failed');
        setAutosaveStatus('error');
      });
    }, 2000);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [contentId, createPayload]);

  function applyAiSuggestion(target: AiSuggestionTarget, suggestion: string) {
    if (target === 'title') {
      setTitle(suggestion);
    }

    if (target === 'excerpt') {
      setExcerpt(suggestion);
    }

    if (target === 'bodyText') {
      setValue(contentBlocksToPlateValue([{ type: 'paragraph', text: suggestion }]));
    }

    setStatus('idle');
  }

  async function saveDraft() {
    setStatus('saving');
    setError('');
    const payload = createPayload();

    const response = await fetch(`/api/admin/content/${encodeURIComponent(contentId)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const body = await response.json().catch(() => ({ error: 'Draft could not be saved' }));
      setError(typeof body.error === 'string' ? body.error : 'Draft could not be saved');
      setStatus('error');
      return;
    }

    setStatus('saved');
  }

  async function publishDraft() {
    setStatus('publishing');
    setError('');
    const payload = createPayload();

    const saveResponse = await fetch(`/api/admin/content/${encodeURIComponent(contentId)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!saveResponse.ok) {
      const body = await saveResponse.json().catch(() => ({ error: 'Draft could not be saved' }));
      setError(typeof body.error === 'string' ? body.error : 'Draft could not be saved');
      setStatus('error');
      return;
    }

    const publishResponse = await fetch(
      `/api/admin/content/${encodeURIComponent(contentId)}/publish`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ slug: payload.slug }),
      },
    );

    if (!publishResponse.ok) {
      const body = await publishResponse.json().catch(() => ({ error: 'Draft could not be published' }));
      setError(typeof body.error === 'string' ? body.error : 'Draft could not be published');
      setStatus('error');
      return;
    }

    setStatus('published');
  }

  async function uploadImage(file: File) {
    setImageStatus('uploading');
    setError('');

    const form = new FormData();
    form.set('file', file);

    const response = await fetch('/api/admin/media', {
      method: 'POST',
      body: form,
    });

    if (!response.ok) {
      const body = await response.json().catch(() => ({ error: 'Image could not be uploaded' }));
      setError(typeof body.error === 'string' ? body.error : 'Image could not be uploaded');
      setImageStatus('error');
      setStatus('error');
      return;
    }

    const body = await response.json();
    const asset = body.asset;

    setValue((current) =>
      appendImageToPlateValue(current, {
        url: asset.previewPath,
        alt: asset.altText ?? asset.filename,
      }),
    );
    setImageStatus('inserted');
    setStatus('idle');
  }

  async function restoreRevision(item: RevisionHistoryItem) {
    setRestoringRevisionId(item.id);
    setError('');

    const response = await fetch(item.restorePath, {
      method: 'POST',
    });

    if (!response.ok) {
      const body = await response.json().catch(() => ({ error: 'Revision could not be restored' }));
      setError(typeof body.error === 'string' ? body.error : 'Revision could not be restored');
      setStatus('error');
      setRestoringRevisionId('');
      return;
    }

    window.location.reload();
  }

  return (
    <form
      className="admin-editor"
      onSubmit={(event) => {
        event.preventDefault();
        void saveDraft();
      }}
    >
      <div className="admin-editor__metadata">
        <label className="admin-editor__field">
          <span className="admin-editor__label">标题</span>
          <input
            className="admin-editor__title"
            value={title}
            onChange={(event) => {
              setTitle(event.currentTarget.value);
              setStatus('idle');
            }}
          />
        </label>

        <label className="admin-editor__field">
          <span className="admin-editor__label">Slug</span>
          <input
            className="admin-editor__input"
            value={slug}
            onChange={(event) => {
              setSlug(event.currentTarget.value);
              setStatus('idle');
            }}
          />
        </label>

        <label className="admin-editor__field">
          <span className="admin-editor__label">副标题</span>
          <input
            className="admin-editor__input"
            value={subtitle}
            onChange={(event) => {
              setSubtitle(event.currentTarget.value);
              setStatus('idle');
            }}
          />
        </label>

        <label className="admin-editor__field">
          <span className="admin-editor__label">摘要</span>
          <textarea
            className="admin-editor__textarea"
            rows={3}
            value={excerpt}
            onChange={(event) => {
              setExcerpt(event.currentTarget.value);
              setStatus('idle');
            }}
          />
        </label>

        <div className="admin-editor__inline-fields">
          <label className="admin-editor__field">
            <span className="admin-editor__label">阅读时间</span>
            <input
              className="admin-editor__input"
              inputMode="numeric"
              min="1"
              type="number"
              value={readingMinutes}
              onChange={(event) => {
                setReadingMinutes(event.currentTarget.value);
                setStatus('idle');
              }}
            />
          </label>

          <label className="admin-editor__field">
            <span className="admin-editor__label">分类</span>
            <input
              className="admin-editor__input"
              value={category}
              onChange={(event) => {
                setCategory(event.currentTarget.value);
                setStatus('idle');
              }}
            />
          </label>

          <label className="admin-editor__field">
            <span className="admin-editor__label">系列</span>
            <input
              className="admin-editor__input"
              value={series}
              onChange={(event) => {
                setSeries(event.currentTarget.value);
                setStatus('idle');
              }}
            />
          </label>

          <label className="admin-editor__field">
            <span className="admin-editor__label">地点</span>
            <input
              className="admin-editor__input"
              value={location}
              onChange={(event) => {
                setLocation(event.currentTarget.value);
                setStatus('idle');
              }}
            />
          </label>
        </div>

        <label className="admin-editor__field">
          <span className="admin-editor__label">标签</span>
          <input
            className="admin-editor__input"
            value={tagsText}
            onChange={(event) => {
              setTagsText(event.currentTarget.value);
              setStatus('idle');
            }}
          />
        </label>
      </div>

      <ContentAiPanel
        contentId={contentId}
        sourceText={aiSourceText}
        onApplySuggestion={applyAiSuggestion}
      />

      <section className="admin-editor__revision-history" aria-labelledby="revision-history-title">
        <div className="admin-editor__revision-header">
          <h2 id="revision-history-title">版本历史</h2>
          <span>{revisionItems.length} 条</span>
        </div>
        <ol className="admin-editor__revision-list">
          {revisionItems.map((item) => (
            <li className="admin-editor__revision-item" key={item.id}>
              <div>
                <strong>{item.title}</strong>
                <span>
                  #{item.revisionNo} · {item.reasonLabel} · {new Date(item.createdAt).toLocaleString()}
                </span>
              </div>
              <button
                className="admin-editor__revision-restore"
                type="button"
                disabled={!item.canRestore || restoringRevisionId === item.id}
                onClick={() => {
                  void restoreRevision(item);
                }}
              >
                {restoringRevisionId === item.id ? '恢复中' : '恢复'}
              </button>
            </li>
          ))}
        </ol>
      </section>

      <div className="admin-editor__field">
        <div className="admin-editor__label-row">
          <span className="admin-editor__label">正文</span>
          <span className="admin-editor__format">Plate document</span>
        </div>
        <label
          className="admin-editor__image-upload"
          onDragOver={(event) => {
            event.preventDefault();
          }}
          onDrop={(event) => {
            event.preventDefault();
            const file = event.dataTransfer.files.item(0);

            if (file) {
              void uploadImage(file);
            }
          }}
        >
          <span>插入图片</span>
          <input
            accept="image/*"
            type="file"
            onChange={(event) => {
              const file = event.currentTarget.files?.item(0);

              if (file) {
                void uploadImage(file);
                event.currentTarget.value = '';
              }
            }}
          />
          <small>
            {imageStatus === 'idle' && '选择或拖入图片'}
            {imageStatus === 'uploading' && '上传中'}
            {imageStatus === 'inserted' && '已插入，保存草稿后生效'}
            {imageStatus === 'error' && '图片上传失败'}
          </small>
        </label>
        <Plate
          editor={editor}
          onValueChange={({ value: nextValue }) => {
            setValue(nextValue);
            setStatus('idle');
          }}
        >
          <PlateContent className="admin-editor__surface" placeholder="开始编辑正文" />
        </Plate>
      </div>

      <div className="admin-editor__actions">
        <button className="admin-editor__save" type="submit" disabled={isSaving}>
          {isSaving ? '保存中' : '保存草稿'}
        </button>
        <button
          className="admin-editor__publish"
          type="button"
          disabled={isSaving}
          onClick={() => {
            void publishDraft();
          }}
        >
          {status === 'publishing' ? '发布中' : '发布'}
        </button>
        <span className="admin-editor__status" role={status === 'error' ? 'alert' : 'status'}>
          {status === 'saved' && '已保存'}
          {status === 'published' && '已发布'}
          {status === 'error' && error}
          {status !== 'error' && autosaveStatus === 'autosaving' && '自动保存中'}
          {status !== 'error' && autosaveStatus === 'autosaved' && '已自动保存'}
          {status !== 'error' && autosaveStatus === 'error' && error}
        </span>
      </div>
    </form>
  );
}

function contentBlockToPlainText(block: ContentBlock): string {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
    case 'quote':
    case 'callout':
    case 'code':
      return block.text;
    case 'list':
      return block.items.join('\n');
    case 'image':
      return block.alt ?? block.url;
    case 'table':
      return [
        block.headers.join('\t'),
        ...block.rows.map((row) => row.join('\t')),
      ].join('\n');
    case 'mermaid':
    case 'math':
      return block.text;
    case 'internalLink':
      return `${block.text} (${block.href})`;
    case 'custom':
      return JSON.stringify(block.data);
  }
}
