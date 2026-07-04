import * as React from 'react';
import type { AdminMediaRow } from '../../lib/media/admin-media.ts';

export interface AdminMediaLibraryProps {
  initialRows: AdminMediaRow[];
}

export default function AdminMediaLibrary({ initialRows }: AdminMediaLibraryProps) {
  const [rows, setRows] = React.useState(initialRows);
  const [status, setStatus] = React.useState<'idle' | 'uploading' | 'uploaded' | 'error'>('idle');
  const [error, setError] = React.useState('');

  async function uploadFile(file: File) {
    setStatus('uploading');
    setError('');

    const form = new FormData();
    form.set('file', file);

    const response = await fetch('/api/admin/media', {
      method: 'POST',
      body: form,
    });

    if (!response.ok) {
      const body = await response.json().catch(() => ({ error: 'Media could not be uploaded' }));
      setError(typeof body.error === 'string' ? body.error : 'Media could not be uploaded');
      setStatus('error');
      return;
    }

    const body = await response.json();
    const asset = body.asset;

    setRows((current) => [
      {
        id: asset.id,
        filename: asset.filename,
        contentType: asset.contentType,
        sizeLabel: formatByteSize(asset.byteSize),
        dimensionsLabel: asset.width && asset.height ? `${asset.width} x ${asset.height}` : 'unknown',
        altText: asset.altText,
        createdAt: asset.createdAt,
        previewPath: asset.previewPath,
        markdownImage: `![${asset.altText ?? ''}](${asset.previewPath})`,
      },
      ...current,
    ]);
    setStatus('uploaded');
  }

  return (
    <section className="admin-media">
      <header className="admin-media__header">
        <div>
          <p className="admin-media__eyebrow">Admin</p>
          <h1 className="admin-media__title">媒体库</h1>
        </div>
        <a className="admin-media__back" href="/admin/content/">
          返回内容工作台
        </a>
      </header>

      <label
        className="admin-media__dropzone"
        onDragOver={(event) => {
          event.preventDefault();
        }}
        onDrop={(event) => {
          event.preventDefault();
          const file = event.dataTransfer.files.item(0);

          if (file) {
            void uploadFile(file);
          }
        }}
      >
        <span className="admin-media__dropzone-title">上传媒体</span>
        <span className="admin-media__dropzone-copy">选择文件或拖入这里</span>
        <input
          type="file"
          onChange={(event) => {
            const file = event.currentTarget.files?.item(0);

            if (file) {
              void uploadFile(file);
              event.currentTarget.value = '';
            }
          }}
        />
      </label>

      <p className="admin-media__status" role={status === 'error' ? 'alert' : 'status'}>
        {status === 'uploading' && '上传中'}
        {status === 'uploaded' && '已上传'}
        {status === 'error' && error}
      </p>

      {rows.length === 0 ? (
        <p className="admin-media__empty">还没有媒体资产。</p>
      ) : (
        <ol className="admin-media__grid">
          {rows.map((row) => (
            <li className="admin-media__item" key={row.id}>
              {row.contentType.startsWith('image/') ? (
                <img className="admin-media__preview" src={row.previewPath} alt={row.altText ?? ''} />
              ) : (
                <a className="admin-media__file-preview" href={row.previewPath}>
                  {row.contentType}
                </a>
              )}
              <div className="admin-media__item-body">
                <h2 className="admin-media__filename">{row.filename}</h2>
                <p className="admin-media__meta">
                  {row.contentType} · {row.sizeLabel} · {row.dimensionsLabel}
                </p>
                <code className="admin-media__code">{row.markdownImage}</code>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  return `${(bytes / 1024).toFixed(1)} KB`;
}

