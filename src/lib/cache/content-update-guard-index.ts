import type {
  ContentUpdateGuard,
  FindActiveContentUpdateGuardInput,
} from './content-update-guards.ts';
import {
  createConfiguredSharedBackend,
  type SharedJsonBackend,
} from '../security/rate-limit.ts';

type MaybePromise<T> = T | Promise<T>;

export interface ContentUpdateGuardIndex {
  recordGuard(guard: ContentUpdateGuard): MaybePromise<void>;
  findActiveGuard(
    input: FindActiveContentUpdateGuardInput,
    now?: Date,
  ): MaybePromise<ContentUpdateGuard | undefined>;
}

export class InMemoryContentUpdateGuardIndex implements ContentUpdateGuardIndex {
  private readonly guards = new Map<string, ContentUpdateGuard>();

  recordGuard(guard: ContentUpdateGuard): void {
    this.guards.set(guard.id, guard);
  }

  findActiveGuard(
    input: FindActiveContentUpdateGuardInput,
    now = new Date(),
  ): ContentUpdateGuard | undefined {
    if (!input.contentId && !input.shareCode && !input.path) {
      return undefined;
    }

    const timestamp = now.getTime();
    return [...this.guards.values()]
      .filter((guard) => guardMatchesInput(guard, input))
      .filter((guard) => Date.parse(guard.expiresAt) > timestamp)
      .sort(compareNewestGuard)[0];
  }
}

export class HttpContentUpdateGuardIndex implements ContentUpdateGuardIndex {
  private readonly backend: SharedJsonBackend;
  private readonly key: string;

  constructor(options: { backend: SharedJsonBackend; key?: string }) {
    this.backend = options.backend;
    this.key = options.key ?? 'content-update-guards';
  }

  async recordGuard(guard: ContentUpdateGuard): Promise<void> {
    const guards = await this.readGuards();
    const next = [
      ...guards.filter((existing) => existing.id !== guard.id),
      guard,
    ];
    const ttlMs = Math.max(Date.parse(guard.expiresAt) - Date.now(), 1000);

    await this.backend.set(this.key, next, ttlMs);
  }

  async findActiveGuard(
    input: FindActiveContentUpdateGuardInput,
    now = new Date(),
  ): Promise<ContentUpdateGuard | undefined> {
    if (!input.contentId && !input.shareCode && !input.path) {
      return undefined;
    }

    const timestamp = now.getTime();
    return (await this.readGuards())
      .filter((guard) => guardMatchesInput(guard, input))
      .filter((guard) => Date.parse(guard.expiresAt) > timestamp)
      .sort(compareNewestGuard)[0];
  }

  private async readGuards(): Promise<ContentUpdateGuard[]> {
    return ((await this.backend.get<ContentUpdateGuard[]>(this.key)) ?? []).map((guard) => ({
      ...guard,
      contentId: guard.contentId ?? undefined,
      shareCode: guard.shareCode ?? undefined,
      path: guard.path ?? undefined,
    }));
  }
}

export function createConfiguredContentUpdateGuardIndex(
  env: Record<string, string | undefined> = process.env,
): ContentUpdateGuardIndex {
  const backend = createConfiguredSharedBackend(env);
  return backend ? new HttpContentUpdateGuardIndex({ backend }) : new InMemoryContentUpdateGuardIndex();
}

export const defaultContentUpdateGuardIndex = createConfiguredContentUpdateGuardIndex();

export function recordGuardToIndex(
  index: ContentUpdateGuardIndex,
  guard: ContentUpdateGuard,
): MaybePromise<void> {
  return index.recordGuard(guard);
}

export function findGuardFromIndex(
  index: ContentUpdateGuardIndex,
  input: FindActiveContentUpdateGuardInput,
  now = new Date(),
): MaybePromise<ContentUpdateGuard | undefined> {
  return index.findActiveGuard(input, now);
}

function guardMatchesInput(
  guard: ContentUpdateGuard,
  input: FindActiveContentUpdateGuardInput,
): boolean {
  return Boolean(
    (input.contentId && guard.contentId === input.contentId) ||
      (input.shareCode && guard.shareCode === input.shareCode) ||
      (input.path && guard.path === input.path),
  );
}

function compareNewestGuard(a: ContentUpdateGuard, b: ContentUpdateGuard): number {
  const createdAtComparison = b.createdAt.localeCompare(a.createdAt);
  return createdAtComparison === 0 ? b.id.localeCompare(a.id) : createdAtComparison;
}
