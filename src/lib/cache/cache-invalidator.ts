export interface CacheInvalidator {
  purgeByPath(path: string): Promise<void> | void;
  purgeByTags(tags: string[]): Promise<void> | void;
}

export class NoopCacheInvalidator implements CacheInvalidator {
  purgeByPath(): void {}

  purgeByTags(): void {}
}

export class MemoryCacheInvalidator implements CacheInvalidator {
  readonly purgedPaths: string[] = [];
  readonly purgedTagBatches: string[][] = [];

  purgeByPath(path: string): void {
    this.purgedPaths.push(path);
  }

  purgeByTags(tags: string[]): void {
    this.purgedTagBatches.push([...tags]);
  }
}
