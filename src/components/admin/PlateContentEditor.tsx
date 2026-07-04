import * as React from 'react';
import type { Value } from 'platejs';
import { Plate, PlateContent, usePlateEditor } from 'platejs/react';
import {
  contentBlocksToPlateValue,
  plateValueToContentBlocks,
} from '../../lib/content/plate-editor-state.ts';
import type { ContentBlock } from '../../lib/content/types.ts';

interface PlateContentEditorProps {
  contentId: string;
  initialTitle: string;
  initialBlocks: ContentBlock[];
}

export default function PlateContentEditor({
  contentId,
  initialTitle,
  initialBlocks,
}: PlateContentEditorProps) {
  const initialValue = React.useMemo(
    () => contentBlocksToPlateValue(initialBlocks),
    [initialBlocks],
  );
  const editor = usePlateEditor({
    value: initialValue,
  });
  const [title, setTitle] = React.useState(initialTitle);
  const [value, setValue] = React.useState<Value>(initialValue);
  const [status, setStatus] = React.useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = React.useState('');

  const isSaving = status === 'saving';

  async function saveDraft() {
    setStatus('saving');
    setError('');

    const response = await fetch(`/api/admin/content/${encodeURIComponent(contentId)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title,
        body: plateValueToContentBlocks(value),
      }),
    });

    if (!response.ok) {
      const body = await response.json().catch(() => ({ error: 'Draft could not be saved' }));
      setError(typeof body.error === 'string' ? body.error : 'Draft could not be saved');
      setStatus('error');
      return;
    }

    setStatus('saved');
  }

  return (
    <form
      className="admin-editor"
      onSubmit={(event) => {
        event.preventDefault();
        void saveDraft();
      }}
    >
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

      <div className="admin-editor__field">
        <div className="admin-editor__label-row">
          <span className="admin-editor__label">正文</span>
          <span className="admin-editor__format">Plate document</span>
        </div>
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
        <span className="admin-editor__status" role={status === 'error' ? 'alert' : 'status'}>
          {status === 'saved' && '已保存'}
          {status === 'error' && error}
        </span>
      </div>
    </form>
  );
}
