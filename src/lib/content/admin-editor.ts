import type { ContentBlock } from './types.ts';

export interface AdminEditorDraftFormState {
  slug: string;
  title: string;
  subtitle: string;
  excerpt: string;
  readingMinutes: string;
  tagsText: string;
  category: string;
  series: string;
  location: string;
  body: ContentBlock[];
}

export interface AdminEditorDraftPayload {
  slug: string;
  title: string;
  subtitle?: string;
  excerpt: string;
  readingMinutes: number;
  tags: string[];
  category?: string;
  series?: string;
  location?: string;
  body: ContentBlock[];
}

export function createAdminEditorDraftPayload(
  state: AdminEditorDraftFormState,
): AdminEditorDraftPayload {
  const readingMinutes = Number.parseInt(state.readingMinutes, 10);

  return {
    slug: state.slug.trim(),
    title: state.title.trim(),
    subtitle: optionalText(state.subtitle),
    excerpt: state.excerpt.trim(),
    readingMinutes: Number.isFinite(readingMinutes) && readingMinutes > 0 ? readingMinutes : 1,
    tags: state.tagsText
      .split(/[,\n]/)
      .map((tag) => tag.trim())
      .filter(Boolean),
    category: optionalText(state.category),
    series: optionalText(state.series),
    location: optionalText(state.location),
    body: state.body,
  };
}

function optionalText(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
