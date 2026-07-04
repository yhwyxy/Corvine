import type {
  ContentUpdateGuard,
  FindActiveContentUpdateGuardInput,
} from './content-update-guards.ts';

export interface ContentUpdateGuardIndex {
  recordGuard(guard: ContentUpdateGuard): void;
  findActiveGuard(
    input: FindActiveContentUpdateGuardInput,
    now?: Date,
  ): ContentUpdateGuard | undefined;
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

export const defaultContentUpdateGuardIndex = new InMemoryContentUpdateGuardIndex();

export function recordGuardToIndex(
  index: ContentUpdateGuardIndex,
  guard: ContentUpdateGuard,
): void {
  index.recordGuard(guard);
}

export function findGuardFromIndex(
  index: ContentUpdateGuardIndex,
  input: FindActiveContentUpdateGuardInput,
  now = new Date(),
): ContentUpdateGuard | undefined {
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
