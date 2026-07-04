import type { ContentBlock } from './types.ts';
import { sanitizeContentImageUrl } from './sanitize.ts';

const markdownEscapePattern = /([\\*_{}\[\]()#+\-!|>])/g;

export function serializeContentBlocksToMarkdown(blocks: ContentBlock[]): string {
  return blocks.map(serializeBlockToMarkdown).filter(Boolean).join('\n\n');
}

function serializeBlockToMarkdown(block: ContentBlock): string {
  switch (block.type) {
    case 'heading':
      return `${'#'.repeat(block.level ?? 2)} ${escapeMarkdownInline(block.text)}`;
    case 'paragraph':
      return escapeMarkdownInline(block.text);
    case 'list':
      return block.items.map((item) => `- ${escapeMarkdownInline(item)}`).join('\n');
    case 'quote':
      return block.text
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
    case 'callout':
      return [
        `> [!${(block.variant ?? 'info').toUpperCase()}]`,
        ...block.text.split('\n').map((line) => `> ${line}`),
      ].join('\n');
    case 'code':
      return serializeCodeBlock(block.text, block.lang);
    case 'image': {
      const url = sanitizeContentImageUrl(block.url);
      return url
        ? `![${escapeMarkdownLinkText(block.alt ?? '')}](${escapeMarkdownUrl(url)})`
        : '';
    }
  }
}

function serializeCodeBlock(text: string, lang?: string): string {
  const fence = longestBacktickRun(text) >= 3 ? '`'.repeat(longestBacktickRun(text) + 1) : '```';
  const language = lang ? lang.replaceAll(/[^A-Za-z0-9_-]/g, '') : '';
  return `${fence}${language}\n${text}\n${fence}`;
}

function longestBacktickRun(text: string): number {
  let longest = 0;
  let current = 0;

  for (const char of text) {
    if (char === '`') {
      current += 1;
      longest = Math.max(longest, current);
    } else {
      current = 0;
    }
  }

  return longest;
}

function escapeMarkdownInline(text: string): string {
  return text.replaceAll(markdownEscapePattern, '\\$1');
}

function escapeMarkdownLinkText(text: string): string {
  return text.replaceAll(/([\\\[\]])/g, '\\$1');
}

function escapeMarkdownUrl(url: string): string {
  return url.replaceAll(')', '%29').replaceAll(' ', '%20');
}
