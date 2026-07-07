export type MediaVisibility = 'private' | 'public';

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
  visibility: MediaVisibility;
  ownerContentId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MediaVariant {
  id: string;
  assetId: string;
  variantKey: string;
  objectKey: string;
  publicPath: string;
  contentType: string;
  byteSize: number;
  width?: number;
  height?: number;
  isPublic: boolean;
  createdAt: string;
}

export interface CreateSourceAssetInput {
  filename: string;
  contentType: string;
  body: Uint8Array;
  width?: number;
  height?: number;
  altText?: string;
  visibility?: MediaVisibility;
  ownerContentId?: string;
}

export interface CreatePublicVariantInput {
  assetId: string;
  variantKey: string;
  width?: number;
  height?: number;
}

export interface SignedAccessUrlOptions {
  secret: string;
  expiresIn?: number; // 默认 3600 秒
}
