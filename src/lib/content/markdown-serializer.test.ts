import test from 'node:test';
import assert from 'node:assert/strict';
import { serializeContentBlocksToMarkdown } from './markdown-serializer.ts';
import type { ContentBlock } from './types.ts';

test('markdown serializer writes a stable golden document for all supported content blocks', () => {
  const blocks: ContentBlock[] = [
    { type: 'heading', level: 2, text: 'Release Notes' },
    { type: 'paragraph', text: 'A paragraph with *literal markers* and [brackets].' },
    { type: 'list', items: ['First item', 'Second item with # hash'] },
    { type: 'quote', text: 'Quoted <text> stays readable.' },
    { type: 'callout', variant: 'warning', text: 'Check the cache tags.' },
    { type: 'code', lang: 'ts', text: 'const tag = `cache:${id}`;\nconsole.log(tag);' },
    { type: 'image', url: '/media/asset-1/cache-diagram', alt: 'Cache diagram' },
  ];

  assert.equal(
    serializeContentBlocksToMarkdown(blocks),
    `## Release Notes

A paragraph with \\*literal markers\\* and \\[brackets\\].

- First item
- Second item with \\# hash

> Quoted <text> stays readable.

> [!WARNING]
> Check the cache tags.

\`\`\`ts
const tag = \`cache:\${id}\`;
console.log(tag);
\`\`\`

![Cache diagram](/media/asset-1/cache-diagram)`,
  );
});

test('markdown serializer preserves code fences by expanding conflicting backtick runs', () => {
  const blocks: ContentBlock[] = [
    { type: 'code', text: '```md\nnested fence\n```' },
  ];

  assert.equal(
    serializeContentBlocksToMarkdown(blocks),
    '````\n```md\nnested fence\n```\n````',
  );
});

test('markdown serializer omits unsafe image URLs', () => {
  const blocks: ContentBlock[] = [
    { type: 'image', url: 'javascript:alert(1)', alt: 'Unsafe' },
    { type: 'image', url: '/api/admin/media/asset-1/source', alt: 'Private source' },
    { type: 'image', url: '/media/asset-1/article-1200w', alt: 'System media' },
    { type: 'image', url: 'https://example.com/safe image.png', alt: 'Remote safe' },
  ];

  assert.equal(
    serializeContentBlocksToMarkdown(blocks),
    '![System media](/media/asset-1/article-1200w)\n\n![Remote safe](https://example.com/safe%20image.png)',
  );
});

test('markdown serializer covers portable rich blocks required by the design', () => {
  const blocks: ContentBlock[] = [
    { type: 'table', headers: ['Name', 'Value'], rows: [['Cache', 'Warm']] },
    { type: 'mermaid', text: 'graph TD; A-->B;' },
    { type: 'math', text: 'E = mc^2', display: true },
    {
      type: 'internalLink',
      contentId: 'content-1',
      text: 'Related note',
      href: '/kb/p/related/',
    },
    {
      type: 'custom',
      name: 'callout-json',
      data: { tone: 'info', text: 'Portable payload' },
    },
  ];

  assert.equal(
    serializeContentBlocksToMarkdown(blocks),
    `| Name | Value |
| --- | --- |
| Cache | Warm |

\`\`\`mermaid
graph TD; A-->B;
\`\`\`

$$
E = mc^2
$$

[Related note](/kb/p/related/)

\`\`\`corvine-custom callout-json
{"tone":"info","text":"Portable payload"}
\`\`\``,
  );
});
