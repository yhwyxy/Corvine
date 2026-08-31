import { getPublicPath } from './policy.ts';
import type { ContentItem } from './types.ts';

declare const __CORVINE_SITE_URL__: string;

export function getSiteUrl(): string {
  const compiledSiteUrl = typeof __CORVINE_SITE_URL__ === 'string'
    ? __CORVINE_SITE_URL__
    : undefined;
  return resolveCompiledSiteUrl(compiledSiteUrl, process.env);
}

export function resolveCompiledSiteUrl(
  compiledSiteUrl: string | undefined,
  env: Record<string, string | undefined> = process.env,
): string {
  return compiledSiteUrl ?? (env.CORVINE_SITE_URL ?? 'https://corvine.app').replace(/\/+$/, '');
}

export function absoluteContentUrl(content: ContentItem, siteUrl = getSiteUrl()): string {
  return `${siteUrl}${getPublicPath(content)}`;
}

export function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function createRssXml(content: ContentItem[], siteUrl = getSiteUrl()): string {
  const items = content
    .map((item) => {
      const url = absoluteContentUrl(item, siteUrl);

      return [
        '<item>',
        `<title>${escapeXml(item.title)}</title>`,
        `<link>${escapeXml(url)}</link>`,
        `<guid>${escapeXml(url)}</guid>`,
        item.publishedAt ? `<pubDate>${new Date(item.publishedAt).toUTCString()}</pubDate>` : '',
        `<description>${escapeXml(item.excerpt)}</description>`,
        '</item>',
      ].filter(Boolean).join('');
    })
    .join('');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0"><channel>',
    '<title>Corvine</title>',
    `<link>${escapeXml(siteUrl)}</link>`,
    '<description>Corvine personal content feed</description>',
    items,
    '</channel></rss>',
  ].join('');
}

export function createSitemapXml(content: ContentItem[], siteUrl = getSiteUrl()): string {
  const urls = [
    siteUrl,
    ...content.map((item) => absoluteContentUrl(item, siteUrl)),
  ];

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((url) => `<url><loc>${escapeXml(url)}</loc></url>`),
    '</urlset>',
  ].join('');
}
