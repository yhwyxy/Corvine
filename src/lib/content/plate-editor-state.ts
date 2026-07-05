import type { Value } from 'platejs';
import type { ContentBlock } from './types.ts';

type PlateNode = Value[number] & Record<string, unknown>;

export const emptyPlateValue: Value = [{ type: 'p', children: [{ text: '' }] }];

export function contentBlocksToPlateValue(blocks: ContentBlock[]): Value {
  if (blocks.length === 0) {
    return emptyPlateValue;
  }

  return blocks.map((block) => {
    switch (block.type) {
      case 'heading':
        return {
          type: `h${block.level ?? 2}`,
          children: [{ text: block.text }],
        };
      case 'paragraph':
        return {
          type: 'p',
          children: [{ text: block.text }],
        };
      case 'list':
        return {
          type: 'ul',
          children: block.items.map((item) => ({
            type: 'li',
            children: [{ text: item }],
          })),
        };
      case 'quote':
        return {
          type: 'blockquote',
          children: [{ text: block.text }],
        };
      case 'callout':
        return {
          type: 'callout',
          variant: block.variant ?? 'note',
          children: [{ text: block.text }],
        };
      case 'code':
        return {
          type: 'code_block',
          lang: block.lang,
          children: [{ text: block.text }],
        };
      case 'image':
        return {
          type: 'img',
          url: block.url,
          alt: block.alt,
          children: [{ text: '' }],
        };
      case 'table':
        return {
          type: 'table',
          headers: block.headers,
          rows: block.rows,
          children: [{ text: '' }],
        };
      case 'mermaid':
        return {
          type: 'mermaid',
          children: [{ text: block.text }],
        };
      case 'math':
        return {
          type: 'math',
          display: block.display ?? false,
          children: [{ text: block.text }],
        };
      case 'internalLink':
        return {
          type: 'internal_link',
          contentId: block.contentId,
          url: block.href,
          children: [{ text: block.text }],
        };
      case 'custom':
        return {
          type: 'custom',
          name: block.name,
          data: block.data,
          children: [{ text: '' }],
        };
    }
  }) satisfies Value;
}

export function plateValueToContentBlocks(value: Value): ContentBlock[] {
  const blocks: ContentBlock[] = [];

  for (const node of value) {
    const plateNode = node as PlateNode;
    const nodeType = typeof plateNode.type === 'string' ? plateNode.type : 'p';
    const text = getNodeText(plateNode);

    switch (nodeType) {
      case 'h2':
      case 'h3':
      case 'h4':
        if (text.trim()) {
          blocks.push({
              type: 'heading',
              level: Number(nodeType.slice(1)) as 2 | 3 | 4,
              text,
          });
        }
        break;
      case 'ul': {
        const items = getChildren(plateNode)
          .map(getNodeText)
          .map((item) => item.trim())
          .filter(Boolean);

        if (items.length > 0) {
          blocks.push({ type: 'list', items });
        }
        break;
      }
      case 'blockquote':
        if (text.trim()) {
          blocks.push({ type: 'quote', text });
        }
        break;
      case 'callout':
        if (text.trim()) {
          blocks.push({
            type: 'callout',
            variant: readCalloutVariant(plateNode.variant),
            text,
          });
        }
        break;
      case 'code_block':
        if (text.trim()) {
          blocks.push({
            type: 'code',
            lang: typeof plateNode.lang === 'string' ? plateNode.lang : undefined,
            text,
          });
        }
        break;
      case 'img':
        if (typeof plateNode.url === 'string' && plateNode.url.trim()) {
          blocks.push({
            type: 'image',
            url: plateNode.url,
            alt: typeof plateNode.alt === 'string' ? plateNode.alt : undefined,
          });
        }
        break;
      case 'table': {
        const headers = readStringArray(plateNode.headers);
        const rows = readStringRows(plateNode.rows);

        if (headers.length > 0) {
          blocks.push({ type: 'table', headers, rows });
        }
        break;
      }
      case 'mermaid':
        if (text.trim()) {
          blocks.push({ type: 'mermaid', text });
        }
        break;
      case 'math':
        if (text.trim()) {
          blocks.push({
            type: 'math',
            text,
            display: plateNode.display === true,
          });
        }
        break;
      case 'internal_link':
        if (
          text.trim() &&
          typeof plateNode.contentId === 'string' &&
          typeof plateNode.url === 'string'
        ) {
          blocks.push({
            type: 'internalLink',
            contentId: plateNode.contentId,
            text,
            href: plateNode.url,
          });
        }
        break;
      case 'custom':
        if (typeof plateNode.name === 'string' && isRecord(plateNode.data)) {
          blocks.push({
            type: 'custom',
            name: plateNode.name,
            data: plateNode.data,
          });
        }
        break;
      default:
        if (text.trim()) {
          blocks.push({ type: 'paragraph', text });
        }
        break;
    }
  }

  return blocks;
}

export interface AppendImageInput {
  url: string;
  alt?: string;
}

export function appendImageToPlateValue(value: Value, image: AppendImageInput): Value {
  return [
    ...value,
    {
      type: 'img',
      url: image.url,
      alt: image.alt,
      children: [{ text: '' }],
    },
  ] satisfies Value;
}

function getNodeText(node: PlateNode): string {
  return getChildren(node)
    .map((child) => {
      if (typeof child.text === 'string') {
        return child.text;
      }

      return getNodeText(child);
    })
    .join('');
}

function getChildren(node: PlateNode): PlateNode[] {
  return Array.isArray(node.children) ? (node.children as PlateNode[]) : [];
}

function readCalloutVariant(value: unknown): 'info' | 'warning' | 'note' {
  return value === 'info' || value === 'warning' || value === 'note'
    ? value
    : 'note';
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function readStringRows(value: unknown): string[][] {
  return Array.isArray(value)
    ? value.map(readStringArray).filter((row) => row.length > 0)
    : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
