import test from 'node:test';
import assert from 'node:assert/strict';
import type { Value } from 'platejs';
import {
  appendImageToPlateValue,
  contentBlocksToPlateValue,
  emptyPlateValue,
  plateValueToContentBlocks,
} from './plate-editor-state.ts';
import type { ContentBlock } from './types.ts';

test('plate editor state converts content blocks to a stable Plate value', () => {
  const blocks: ContentBlock[] = [
    { type: 'heading', level: 2, text: 'Release Notes' },
    { type: 'paragraph', text: 'Paragraph body.' },
    { type: 'list', items: ['First item', 'Second item'] },
    { type: 'quote', text: 'Quoted text.' },
    { type: 'callout', variant: 'warning', text: 'Mind the cache.' },
    { type: 'code', lang: 'ts', text: 'const value = 1;' },
    { type: 'image', url: '/img/cache.png', alt: 'Cache diagram' },
  ];

  assert.deepEqual(contentBlocksToPlateValue(blocks), [
    { type: 'h2', children: [{ text: 'Release Notes' }] },
    { type: 'p', children: [{ text: 'Paragraph body.' }] },
    {
      type: 'ul',
      children: [
        { type: 'li', children: [{ text: 'First item' }] },
        { type: 'li', children: [{ text: 'Second item' }] },
      ],
    },
    { type: 'blockquote', children: [{ text: 'Quoted text.' }] },
    {
      type: 'callout',
      variant: 'warning',
      children: [{ text: 'Mind the cache.' }],
    },
    {
      type: 'code_block',
      lang: 'ts',
      children: [{ text: 'const value = 1;' }],
    },
    {
      type: 'img',
      url: '/img/cache.png',
      alt: 'Cache diagram',
      children: [{ text: '' }],
    },
  ] satisfies Value);
});

test('plate editor state converts Plate values back to content blocks', () => {
  const value: Value = [
    { type: 'h3', children: [{ text: 'Portable Draft' }] },
    { type: 'p', children: [{ text: 'Body ' }, { text: 'text.' }] },
    {
      type: 'ul',
      children: [
        { type: 'li', children: [{ text: 'First' }] },
        { type: 'li', children: [{ text: 'Second' }] },
      ],
    },
    { type: 'blockquote', children: [{ text: 'Quote' }] },
    { type: 'callout', variant: 'info', children: [{ text: 'Info' }] },
    { type: 'code_block', lang: 'tsx', children: [{ text: '<Editor />' }] },
    {
      type: 'img',
      url: '/img/editor.png',
      alt: 'Editor',
      children: [{ text: '' }],
    },
  ];

  assert.deepEqual(plateValueToContentBlocks(value), [
    { type: 'heading', level: 3, text: 'Portable Draft' },
    { type: 'paragraph', text: 'Body text.' },
    { type: 'list', items: ['First', 'Second'] },
    { type: 'quote', text: 'Quote' },
    { type: 'callout', variant: 'info', text: 'Info' },
    { type: 'code', lang: 'tsx', text: '<Editor />' },
    { type: 'image', url: '/img/editor.png', alt: 'Editor' },
  ]);
});

test('plate editor state keeps empty documents editable and omits empty blocks on save', () => {
  assert.deepEqual(contentBlocksToPlateValue([]), emptyPlateValue);
  assert.deepEqual(plateValueToContentBlocks(emptyPlateValue), []);
  assert.deepEqual(
    plateValueToContentBlocks([
      { type: 'p', children: [{ text: '   ' }] },
      { type: 'h2', children: [{ text: '' }] },
    ]),
    [],
  );
});

test('plate editor state appends uploaded images as editable image nodes', () => {
  const value = appendImageToPlateValue(emptyPlateValue, {
    url: '/api/admin/media/asset-1/source',
    alt: 'Uploaded image',
  });

  assert.deepEqual(value, [
    { type: 'p', children: [{ text: '' }] },
    {
      type: 'img',
      url: '/api/admin/media/asset-1/source',
      alt: 'Uploaded image',
      children: [{ text: '' }],
    },
  ] satisfies Value);
  assert.deepEqual(plateValueToContentBlocks(value), [
    { type: 'image', url: '/api/admin/media/asset-1/source', alt: 'Uploaded image' },
  ]);
});

test('plate editor state round-trips portable rich blocks', () => {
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
  const value = contentBlocksToPlateValue(blocks);

  assert.deepEqual(value, [
    {
      type: 'table',
      headers: ['Name', 'Value'],
      rows: [['Cache', 'Warm']],
      children: [{ text: '' }],
    },
    { type: 'mermaid', children: [{ text: 'graph TD; A-->B;' }] },
    { type: 'math', display: true, children: [{ text: 'E = mc^2' }] },
    {
      type: 'internal_link',
      contentId: 'content-1',
      url: '/kb/p/related/',
      children: [{ text: 'Related note' }],
    },
    {
      type: 'custom',
      name: 'callout-json',
      data: { tone: 'info', text: 'Portable payload' },
      children: [{ text: '' }],
    },
  ] satisfies Value);
  assert.deepEqual(plateValueToContentBlocks(value), blocks);
});
