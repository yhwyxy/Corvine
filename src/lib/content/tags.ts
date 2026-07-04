export interface PublicTagIndexEntry {
  contentId: string;
  contentType: string;
  contentSlug: string;
  publishedRevisionId?: string;
  publishedAt?: string;
  tagName: string;
  tagSlug: string;
}

export function tagSlugFromName(name: string): string {
  const normalized = name.trim().toLowerCase();
  const slug = normalized
    .replaceAll(/['"]/g, '')
    .replaceAll(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replaceAll(/^-+|-+$/g, '');

  return slug || normalized;
}

export function createPublicTagIndexEntries({
  contentId,
  contentType,
  contentSlug,
  publishedRevisionId,
  publishedAt,
  tags,
}: {
  contentId: string;
  contentType: string;
  contentSlug: string;
  publishedRevisionId?: string;
  publishedAt?: string;
  tags: string[];
}): PublicTagIndexEntry[] {
  const seen = new Set<string>();
  const entries: PublicTagIndexEntry[] = [];

  for (const tagName of tags) {
    const trimmedName = tagName.trim();
    const tagSlug = tagSlugFromName(trimmedName);

    if (!trimmedName || seen.has(tagSlug)) {
      continue;
    }

    seen.add(tagSlug);
    entries.push({
      contentId,
      contentType,
      contentSlug,
      publishedRevisionId,
      publishedAt,
      tagName: trimmedName,
      tagSlug,
    });
  }

  return entries;
}
