export interface MediaAsset {
  id: string;
  sourceObjectKey: string;
  filename: string;
  contentType: string;
  byteSize: number;
  sha256: string;
  width?: number;
  height?: number;
  altText?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSourceAssetInput {
  filename: string;
  contentType: string;
  body: Uint8Array;
  width?: number;
  height?: number;
  altText?: string;
}

