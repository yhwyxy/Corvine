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
    { type: 'image', url: '/img/cache.png', alt: 'Cache diagram' },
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

![Cache diagram](/img/cache.png)`,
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
