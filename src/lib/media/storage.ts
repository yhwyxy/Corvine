export interface PutMediaObjectInput {
  key: string;
  body: Uint8Array;
  contentType: string;
}

export interface MediaStorage {
  putObject(input: PutMediaObjectInput): Promise<void>;
  getObject(key: string): Promise<Uint8Array>;
  deleteObject?(key: string): Promise<void>;
  checkHealth(): Promise<void>;
}
