import type { ContentBlock } from './types.ts';
import {
  sanitizeContentImageUrl,
  sanitizeInternalContentHref,
} from './sanitize.ts';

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
    case 'table':
      return serializeTableBlock(block);
    case 'mermaid':
      return serializeCodeBlock(block.text, 'mermaid');
    case 'math':
      return block.display
        ? `$$\n${block.text}\n$$`
        : `$${block.text}$`;
    case 'internalLink': {
      const href = sanitizeInternalContentHref(block.href);
      return href
        ? `[${escapeMarkdownLinkText(block.text)}](${escapeMarkdownUrl(href)})`
        : '';
    }
    case 'custom':
      return serializeCustomBlock(block);
  }
}

function serializeTableBlock(block: Extract<ContentBlock, { type: 'table' }>): string {
  if (block.headers.length === 0) {
    return '';
  }

  const header = `| ${block.headers.map(escapeMarkdownTableCell).join(' | ')} |`;
  const separator = `| ${block.headers.map(() => '---').join(' | ')} |`;
  const rows = block.rows.map(
    (row) => `| ${block.headers.map((_, index) => escapeMarkdownTableCell(row[index] ?? '')).join(' | ')} |`,
  );

  return [header, separator, ...rows].join('\n');
}

function serializeCustomBlock(block: Extract<ContentBlock, { type: 'custom' }>): string {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(block.name)) {
    return '';
  }

  return serializeCodeBlock(JSON.stringify(block.data), `corvine-custom ${block.name}`);
}

function serializeCodeBlock(text: string, lang?: string): string {
  const fence = longestBacktickRun(text) >= 3 ? '`'.repeat(longestBacktickRun(text) + 1) : '```';
  const language = lang ? lang.replaceAll(/[^A-Za-z0-9_ -]/g, '').trim() : '';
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

function escapeMarkdownTableCell(text: string): string {
  return escapeMarkdownInline(text).replaceAll('|', '\\|');
}

function escapeMarkdownLinkText(text: string): string {
  return text.replaceAll(/([\\\[\]])/g, '\\$1');
}

function escapeMarkdownUrl(url: string): string {
  return url.replaceAll(')', '%29').replaceAll(' ', '%20');
}
