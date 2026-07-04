import type { MediaAsset } from './types.ts';

export interface AdminMediaRow {
  id: string;
  filename: string;
  contentType: string;
  sizeLabel: string;
  dimensionsLabel: string;
  altText?: string;
  createdAt: string;
  previewPath: string;
  markdownImage: string;
}

export function createAdminMediaRows(assets: MediaAsset[]): AdminMediaRow[] {
  return assets.map((asset) => {
    const previewPath = `/api/admin/media/${encodeURIComponent(asset.id)}/source`;
    const altText = asset.altText ?? '';

    return {
      id: asset.id,
      filename: asset.filename,
      contentType: asset.contentType,
      sizeLabel: formatByteSize(asset.byteSize),
      dimensionsLabel:
        asset.width && asset.height ? `${asset.width} x ${asset.height}` : 'unknown',
      altText: asset.altText,
      createdAt: asset.createdAt,
      previewPath,
      markdownImage: `![${escapeMarkdownAlt(altText)}](${previewPath})`,
    };
  });
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  return `${(bytes / 1024).toFixed(1)} KB`;
}

function escapeMarkdownAlt(value: string): string {
  return value.replaceAll('[', '\\[').replaceAll(']', '\\]');
}

