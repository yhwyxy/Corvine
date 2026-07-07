import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  canEditContent,
  canIndexContent,
  canPublishContent,
  canViewContent,
  getContentByTypeAndSlug,
  getListedContent,
  getPublicPath,
  getStaticContentPaths,
} from './policy.ts';
import { renderBodyToHtml } from './format.ts';
import { contentItems, contentShares } from './seed.ts';
import type { ContentBlock } from './types.ts';

test('public listed content is indexable and appears in public lists', () => {
  const listed = getListedContent();

  assert.ok(listed.every((item) => item.status === 'published'));
  assert.ok(listed.every((item) => item.visibility === 'public'));
  assert.ok(listed.every((item) => item.listed));
  assert.ok(listed.some((item) => item.slug === 'edge-cache-journal'));
});

test('anonymous visitors cannot index private drafts or unlisted share content', () => {
  const draft = contentItems.find((item) => item.status === 'draft');
  const unlisted = contentItems.find((item) => item.visibility === 'unlisted');

  assert.ok(draft);
  assert.ok(unlisted);
  assert.equal(canIndexContent(draft), false);
  assert.equal(canIndexContent(unlisted), false);
});

test('enabled unlisted share can be viewed but expired share cannot', () => {
  const unlisted = contentItems.find((item) => item.visibility === 'unlisted');
  assert.ok(unlisted);

  const activeShare = contentShares.find(
    (share) => share.contentId === unlisted.id && share.enabled,
  );
  const expiredShare = contentShares.find(
    (share) => share.shareCode === 'expired-field-note',
  );

  assert.ok(activeShare);
  assert.ok(expiredShare);
  assert.equal(canViewContent({ content: unlisted, share: activeShare }), true);
  assert.equal(canViewContent({ content: unlisted, share: expiredShare }), false);
});

test('content lookup and canonical paths follow type-specific public URLs', () => {
  const post = getContentByTypeAndSlug('post', 'edge-cache-journal');
  const knowledge = getContentByTypeAndSlug('knowledge', 'durable-slugs');

  assert.ok(post);
  assert.ok(knowledge);
  assert.equal(getPublicPath(post), '/blog/edge-cache-journal/');
  assert.equal(getPublicPath(knowledge), '/kb/p/durable-slugs/');
});

test('static content paths only include anonymously viewable content', () => {
  const postSlugs = getStaticContentPaths('post').map((path) => path.params.slug);
  const knowledgeSlugs = getStaticContentPaths('knowledge').map((path) => path.params.slug);

  assert.deepEqual(postSlugs, ['edge-cache-journal']);
  assert.deepEqual(knowledgeSlugs, ['durable-slugs']);
});

test('rendered HTML escapes dynamic content and clamps heading levels', () => {
  const html = renderBodyToHtml([
    {
      type: 'heading',
      text: 'Hello <script>alert("x")</script>',
      level: '2 onclick="alert(1)"' as unknown as 2,
    },
    {
      type: 'image',
      url: '/media/asset-1/article-1200w',
      alt: 'Cover <img>',
    },
  ]);

  assert.match(html, /<h2 id="hello-script-alert-x-script">/);
  assert.doesNotMatch(html, /onclick/);
  assert.doesNotMatch(html, /onerror="/);
  assert.match(html, /Hello &lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
  assert.match(html, /src="\/media\/asset-1\/article-1200w"/);
  assert.match(html, /srcset="\/media\/asset-1\/article-1200w 1200w"/);
  assert.match(html, /sizes="\(min-width: 768px\) 720px, 100vw"/);
  assert.match(html, /alt="Cover &lt;img&gt;"/);
});

test('rendered HTML skips unknown blocks and unsafe image URLs', () => {
  const html = renderBodyToHtml([
    {
      type: 'html',
      text: '<img src=x onerror=alert(1)>',
    } as unknown as ContentBlock,
    {
      type: 'image',
      url: 'javascript:alert(1)',
      alt: 'unsafe javascript image',
    },
    {
      type: 'image',
      url: '/api/admin/media/private-source/source',
      alt: 'private source',
    },
    {
      type: 'image',
      url: 'https://example.com/safe.png',
      alt: 'safe remote image',
    },
  ]);

  assert.doesNotMatch(html, /javascript:/);
  assert.doesNotMatch(html, /private-source/);
  assert.doesNotMatch(html, /onerror/);
  assert.match(html, /src="https:\/\/example\.com\/safe\.png"/);
});

test('rendered HTML supports portable safe rich blocks', () => {
  const html = renderBodyToHtml([
    {
      type: 'table',
      headers: ['Name', 'Value'],
      rows: [['Cache', 'Warm <hit>']],
    },
    {
      type: 'internalLink',
      contentId: 'content-1',
      text: 'Related <note>',
      href: '/kb/p/related/',
    },
    {
      type: 'custom',
      name: 'raw-html',
      data: { html: '<script>alert(1)</script>' },
    },
  ]);

  assert.match(html, /<table>/);
  assert.match(html, /<th>Name<\/th>/);
  assert.match(html, /Warm &lt;hit&gt;/);
  assert.match(
    html,
    /<a href="\/kb\/p\/related\/" data-content-id="content-1">Related &lt;note&gt;<\/a>/,
  );
  assert.doesNotMatch(html, /script/);
  assert.doesNotMatch(html, /raw-html/);
});

test('public content entrypoints stay free of admin editor bundles', () => {
  const publicEntrypoints = [
    'src/pages/blog/[slug].astro',
    'src/pages/kb/p/[slug].astro',
    'src/pages/dynamics/[slug].astro',
    'src/components/content/ContentInsights.astro',
  ];
  const forbiddenPatterns = [
    /components\/admin/,
    /PlateContentEditor/,
    /platejs/,
    /admin-content/,
    /\/admin\//,
  ];

  for (const path of publicEntrypoints) {
    const source = readFileSync(path, 'utf8');

    for (const pattern of forbiddenPatterns) {
      assert.doesNotMatch(source, pattern, `${path} should not reference ${pattern}`);
    }
  }
});

test('canEditContent allows admin regardless of content status', () => {
  assert.equal(canEditContent({ user: 'admin', content: { status: 'draft' } }), true);
  assert.equal(canEditContent({ user: 'admin', content: { status: 'published' } }), true);
  assert.equal(canEditContent({ user: 'admin', content: { status: 'revoked' } }), true);
});

test('canEditContent denies anonymous', () => {
  assert.equal(canEditContent({ user: 'anonymous', content: { status: 'draft' } }), false);
  assert.equal(canEditContent({ user: 'anonymous', content: { status: 'published' } }), false);
});

test('canEditContent denies when user omitted', () => {
  assert.equal(canEditContent({ content: { status: 'draft' } }), false);
});

test('canPublishContent allows admin', () => {
  assert.equal(canPublishContent({ user: 'admin', content: { status: 'draft' } }), true);
  assert.equal(canPublishContent({ user: 'admin', content: { status: 'published' } }), true);
});

test('canPublishContent denies anonymous', () => {
  assert.equal(canPublishContent({ user: 'anonymous', content: { status: 'draft' } }), false);
});

test('canPublishContent denies when user omitted', () => {
  assert.equal(canPublishContent({ content: { status: 'draft' } }), false);
});
