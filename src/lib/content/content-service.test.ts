import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import { createCacheInvalidationEventService } from '../cache/cache-invalidation-events.ts';
import { createContentUpdateGuardService } from '../cache/content-update-guards.ts';
import { createContentRepository } from '../db/content-repository.ts';
import * as schema from '../db/schema.ts';
import { createJobQueue } from '../jobs/job-queue.ts';
import { createMediaService } from '../media/media-service.ts';
import type { MediaStorage } from '../media/storage.ts';
import { createContentService } from './content-service.ts';
import { createTagService } from './tag-service.ts';

class CleanupMediaStorage implements MediaStorage {
  readonly deletedKeys: string[] = [];
  readonly objects = new Map<string, Uint8Array>();

  async checkHealth(): Promise<void> {}

  async putObject(input: {
    key: string;
    body: Uint8Array;
    contentType: string;
  }): Promise<void> {
    this.objects.set(input.key, input.body);
  }

  async getObject(): Promise<Uint8Array> {
    throw new Error('Not used in this test');
  }

  async deleteObject(key: string): Promise<void> {
    this.deletedKeys.push(key);
  }
}

class TestImageVariantProcessor {
  async createVariant(input: {
    body: Uint8Array;
    width: number;
    sourceContentType: string;
  }): Promise<{
    body: Uint8Array;
    contentType: string;
    width: number;
    height: number;
  }> {
    return {
      body: new TextEncoder().encode(`variant:${input.width}:${input.sourceContentType}`),
      contentType: 'image/webp',
      width: input.width,
      height: Math.round(input.width / 2),
    };
  }
}

async function createServiceFixture(
  options: {
    autosaveRevisionLimit?: number;
    mediaStorage?: MediaStorage;
  } = {},
) {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  const now = () => new Date('2026-07-03T12:00:00.000Z');
  let guardId = 0;
  const contentUpdateGuards = createContentUpdateGuardService(database, {
    now,
    createId: () => {
      guardId += 1;
      return `guard-${guardId}`;
    },
  });

  return {
    database,
    repository: createContentRepository(database),
    contentUpdateGuards,
    service: createContentService(database, {
      now,
      createId: (prefix) => `${prefix}-fixed`,
      contentUpdateGuards,
      autosaveRevisionLimit: options.autosaveRevisionLimit,
      mediaStorage: options.mediaStorage,
    }),
  };
}

test('content service creates private drafts that are hidden from public repository', async () => {
  const { repository, service } = await createServiceFixture();

  const draft = await service.createDraft({
    type: 'post',
    slug: 'phase-two-draft',
    title: 'Phase Two Draft',
    excerpt: 'Draft content should stay private.',
    readingMinutes: 2,
    tags: ['draft'],
    body: [{ type: 'paragraph', text: 'Hidden draft body.' }],
  });

  assert.equal(draft.status, 'draft');
  assert.equal(draft.visibility, 'private');
  assert.equal(draft.listed, false);
  assert.equal(await repository.getContentByTypeAndSlug('post', 'phase-two-draft'), undefined);
});

test('content service publishes immutable revisions and keeps draft edits out of public reads', async () => {
  const { repository, service } = await createServiceFixture();

  const draft = await service.createDraft({
    type: 'post',
    slug: 'published-draft',
    title: 'Published Draft',
    excerpt: 'Initial public excerpt.',
    readingMinutes: 3,
    tags: ['publish'],
    body: [{ type: 'paragraph', text: 'Initial public body.' }],
  });
  const published = await service.publishContent(draft.id);
  await service.updateDraft(draft.id, {
    title: 'Edited Private Draft',
    excerpt: 'Edited excerpt that should not leak.',
    body: [{ type: 'paragraph', text: 'Edited private body.' }],
  });

  const publicContent = await repository.getContentByTypeAndSlug('post', 'published-draft');
  const revisions = await service.listRevisions(draft.id);

  assert.equal(published.publishedRevisionId, revisions[0]?.id);
  assert.equal(revisions[0]?.reason, 'publish');
  assert.equal(publicContent?.title, 'Published Draft');
  assert.equal(publicContent?.excerpt, 'Initial public excerpt.');
  assert.equal(publicContent?.body[0]?.type, 'paragraph');
  assert.equal(publicContent?.body[0]?.text, 'Initial public body.');
});

test('content service keeps published URL stable when editing a draft slug', async () => {
  const { repository, service } = await createServiceFixture();

  const draft = await service.createDraft({
    type: 'post',
    slug: 'stable-public-slug',
    title: 'Stable Public Slug',
    excerpt: 'Initial public excerpt.',
    readingMinutes: 3,
    tags: ['publish'],
    body: [{ type: 'paragraph', text: 'Initial public body.' }],
  });
  await service.publishContent(draft.id);
  await service.updateDraft(draft.id, {
    slug: 'draft-slug-candidate',
    title: 'Private Draft Title',
  });

  const publicContent = await repository.getContentByTypeAndSlug('post', 'stable-public-slug');

  assert.equal(publicContent?.slug, 'stable-public-slug');
  assert.equal(publicContent?.title, 'Stable Public Slug');
  assert.equal(await repository.getContentByTypeAndSlug('post', 'draft-slug-candidate'), undefined);
});

test('content service stores serialized markdown in published revisions', async () => {
  const { database, service } = await createServiceFixture();

  const draft = await service.createDraft({
    type: 'post',
    slug: 'markdown-snapshot',
    title: 'Markdown Snapshot',
    excerpt: 'Markdown content should be portable.',
    readingMinutes: 3,
    tags: ['markdown'],
    body: [
      { type: 'heading', level: 3, text: 'Portable Snapshot' },
      { type: 'list', items: ['Stable *markers*', 'Hash # value'] },
    ],
  });
  await service.publishContent(draft.id);

  const revision = await database.db.query.contentRevisions.findFirst();

  assert.equal(
    revision?.contentMd,
    `### Portable Snapshot

- Stable \\*markers\\*
- Hash \\# value`,
  );
});

test('published revisions carry a content-derived hash (S3, design.md §13)', async () => {
  const { service, database } = await createServiceFixture();

  const draft = await service.createDraft({
    type: 'knowledge',
    slug: 'hash-stable-slug',
    title: 'Hash Stable',
    excerpt: 'Hash excerpt.',
    readingMinutes: 2,
    tags: ['hash'],
    body: [{ type: 'paragraph', text: 'Hash body alpha.' }],
  });
  await service.publishContent(draft.id);

  const firstRevision = await database.db.query.contentRevisions.findFirst();
  assert.match(firstRevision?.contentHash ?? '', /^[0-9a-f]{64}$/);

  // Republishing identical content yields the same hash.
  await service.publishContent(draft.id);
  const revisions = await database.db.query.contentRevisions.findMany();
  assert.equal(revisions.length, 2);
  assert.equal(revisions[1].contentHash, revisions[0].contentHash);

  // Mutating the body yields a different hash.
  await service.updateDraft(draft.id, {
    body: [{ type: 'paragraph', text: 'Hash body beta.' }],
  });
  await service.publishContent(draft.id);
  const afterMutation = await database.db.query.contentRevisions.findMany();
  assert.equal(afterMutation.length, 3);
  assert.notEqual(afterMutation[2].contentHash, revisions[0].contentHash);
});

test('publishing with a new slug records a canonical redirect from the old public path', async () => {
  const { service } = await createServiceFixture();

  const draft = await service.createDraft({
    type: 'knowledge',
    slug: 'old-knowledge-slug',
    title: 'Stable Knowledge URL',
    excerpt: 'Stable URL excerpt.',
    readingMinutes: 4,
    tags: ['slug'],
    body: [{ type: 'paragraph', text: 'Knowledge body.' }],
  });
  await service.publishContent(draft.id);
  await service.publishContent(draft.id, { slug: 'new-knowledge-slug' });

  const redirect = await service.resolveRedirect('/kb/p/old-knowledge-slug/');

  assert.deepEqual(redirect, {
    fromPath: '/kb/p/old-knowledge-slug/',
    toPath: '/kb/p/new-knowledge-slug/',
    status: 301,
  });
});

test('publishing writes public tag index from the published snapshot only', async () => {
  const { database, service } = await createServiceFixture();

  const draft = await service.createDraft({
    type: 'post',
    slug: 'tagged-snapshot',
    title: 'Tagged Snapshot',
    excerpt: 'Published tags should stay stable.',
    readingMinutes: 3,
    tags: ['Public Notes', 'Edge Cache'],
    body: [{ type: 'paragraph', text: 'Tagged body.' }],
  });

  await service.publishContent(draft.id);
  await service.updateDraft(draft.id, {
    tags: ['Draft Only'],
  });

  const result = await database.client.execute({
    sql: `SELECT tag_slug, tag_name, content_slug, content_type
      FROM public_tag_index
      WHERE content_id = ?
      ORDER BY tag_slug`,
    args: [draft.id],
  });

  assert.deepEqual(result.rows, [
    {
      tag_slug: 'edge-cache',
      tag_name: 'Edge Cache',
      content_slug: 'tagged-snapshot',
      content_type: 'post',
    },
    {
      tag_slug: 'public-notes',
      tag_name: 'Public Notes',
      content_slug: 'tagged-snapshot',
      content_type: 'post',
    },
  ]);
});

test('publishing only exposes public tags from durable tag assignments', async () => {
  const fixture = await createServiceFixture();
  const tags = createTagService(fixture.database);
  const draft = await fixture.service.createDraft({
    type: 'post',
    slug: 'tagged-post',
    title: 'Tagged post',
    excerpt: 'Only public durable tags should publish.',
    readingMinutes: 1,
    tags: ['Public One', 'Internal One'],
    body: [{ type: 'paragraph', text: 'Tagged body.' }],
  });
  await tags.upsertTag({ name: 'Public One', visibility: 'public' });
  await tags.upsertTag({ name: 'Internal One', visibility: 'internal' });
  await tags.assignContentTags(draft.id, ['Public One', 'Internal One']);

  await fixture.service.publishContent(draft.id);
  const publicTags = await fixture.repository.listPublicTags();

  assert.deepEqual(publicTags.map((tag) => tag.slug), ['public-one']);
});

test('publishing content makes referenced media variants publicly readable', async () => {
  const mediaStorage = new CleanupMediaStorage();
  const fixture = await createServiceFixture({ mediaStorage });
  let mediaId = 0;
  const media = await createMediaService(fixture.database, mediaStorage, {
    createId: (prefix) => {
      mediaId += 1;
      return `${prefix}-${mediaId}`;
    },
    imageVariantProcessor: new TestImageVariantProcessor(),
  }).createSourceAsset({
    filename: 'cover.jpg',
    contentType: 'image/jpeg',
    body: new TextEncoder().encode('jpeg bytes'),
  });

  const draft = await fixture.service.createDraft({
    type: 'post',
    slug: 'media-gate',
    title: 'Media gate',
    excerpt: 'Media variants should publish with content.',
    readingMinutes: 1,
    tags: ['media'],
    body: [{ type: 'image', url: `/media/${media.id}/article`, alt: 'Cover' }],
  });
  await fixture.service.publishContent(draft.id);

  const publicVariants = await createMediaService(
    fixture.database,
    mediaStorage,
  ).listPublicVariants(media.id);

  assert.deepEqual(
    publicVariants.map((variant) => variant.variantKey),
    ['article'],
  );
});

test('content service archives published content out of public reads', async () => {
  const { repository, service } = await createServiceFixture();

  const draft = await service.createDraft({
    type: 'dynamic',
    slug: 'archive-dynamic',
    title: 'Archive Dynamic',
    excerpt: 'Published content that can be archived.',
    readingMinutes: 1,
    tags: ['archive'],
    body: [{ type: 'paragraph', text: 'Public before archive.' }],
  });
  await service.publishContent(draft.id);

  const archived = await service.archiveContent(draft.id);

  assert.equal(archived.status, 'archived');
  assert.equal(archived.visibility, 'private');
  assert.equal(archived.listed, false);
  assert.equal(archived.updatedAt, '2026-07-03T12:00:00.000Z');
  assert.equal(await repository.getContentByTypeAndSlug('dynamic', 'archive-dynamic'), undefined);
});

test('publishing content records a cache invalidation event for the public path and feeds', async () => {
  const { contentUpdateGuards, database, service } = await createServiceFixture();

  const draft = await service.createDraft({
    type: 'post',
    slug: 'publish-cache-event',
    title: 'Publish Cache Event',
    excerpt: 'Publishing should invalidate public caches.',
    readingMinutes: 2,
    tags: ['cache'],
    body: [{ type: 'paragraph', text: 'Cache event body.' }],
  });

  await service.publishContent(draft.id);

  const events = await createCacheInvalidationEventService(database).listPendingEvents();

  assert.deepEqual(
    events.map(({ type, status, contentId, shareCode, path, cacheTags, payload }) => ({
      type,
      status,
      contentId,
      shareCode,
      path,
      cacheTags,
      payload,
    })),
    [
      {
        type: 'content_update',
        status: 'pending',
        contentId: draft.id,
        shareCode: undefined,
        path: '/blog/publish-cache-event/',
        cacheTags: [
          `content:${draft.id}`,
          'content-type:post',
          'slug:post:publish-cache-event',
          'search',
          'rss',
          'sitemap',
        ],
        payload: {
          operation: 'publish',
          type: 'post',
          slug: 'publish-cache-event',
        },
      },
    ],
  );

  const jobs = await createJobQueue(database).listJobs({ type: 'cache_purge' });
  const publishJob = jobs.find(
    (job) => job.payload.cacheInvalidationEventId === events[0]?.id,
  );

  assert.deepEqual(
    publishJob && {
      type: publishJob.type,
      status: publishJob.status,
      dedupeKey: publishJob.dedupeKey,
      payload: publishJob.payload,
    },
    {
      type: 'cache_purge',
      status: 'pending',
      dedupeKey: 'cache-purge:path:/blog/publish-cache-event/',
      payload: {
        cacheInvalidationEventId: events[0]?.id,
        eventType: 'content_update',
        contentId: draft.id,
        path: '/blog/publish-cache-event/',
        cacheTags: [
          `content:${draft.id}`,
          'content-type:post',
          'slug:post:publish-cache-event',
          'search',
          'rss',
          'sitemap',
        ],
        eventPayload: {
          operation: 'publish',
          type: 'post',
          slug: 'publish-cache-event',
        },
      },
    },
  );

  const guards = await contentUpdateGuards.listActiveGuards();
  const publishGuard = guards.find((guard) => guard.reason === 'publish');

  assert.deepEqual(
    publishGuard && {
      reason: publishGuard.reason,
      contentId: publishGuard.contentId,
      path: publishGuard.path,
      cacheTags: publishGuard.cacheTags,
      version: publishGuard.version,
    },
    {
      reason: 'publish',
      contentId: draft.id,
      path: '/blog/publish-cache-event/',
      cacheTags: [
        `content:${draft.id}`,
        'content-type:post',
        'slug:post:publish-cache-event',
        'search',
        'rss',
        'sitemap',
      ],
      version: 'revision-content-fixed-1-fixed',
    },
  );
});

test('archiving published content records cache invalidation for public and share surfaces', async () => {
  const { contentUpdateGuards, database, service } = await createServiceFixture();

  const draft = await service.createDraft({
    type: 'dynamic',
    slug: 'archive-cache-event',
    title: 'Archive Cache Event',
    excerpt: 'Archiving should invalidate public caches.',
    readingMinutes: 1,
    tags: ['cache'],
    body: [{ type: 'paragraph', text: 'Archive cache event body.' }],
  });
  await service.publishContent(draft.id);
  await database.db.insert(schema.contentShares).values({
    id: 'share-archive-cache-event',
    contentId: draft.id,
    shareCode: 'archive-share-code',
    enabled: true,
    listed: false,
    passwordProtected: false,
    createdAt: '2026-07-03T12:00:00.000Z',
    updatedAt: '2026-07-03T12:00:00.000Z',
  });
  const jobQueue = createJobQueue(database);
  const publishJob = await jobQueue.claimNextJob({
    workerId: 'archive-test-worker',
    leaseSeconds: 30,
  });
  assert.ok(publishJob);
  await jobQueue.completeJob(publishJob.id, { workerId: 'archive-test-worker' });

  await service.archiveContent(draft.id);

  const events = await createCacheInvalidationEventService(database).listPendingEvents();
  const archiveEvent = events.find(
    (event) => event.payload.operation === 'archive' && event.contentId === draft.id,
  );

  assert.deepEqual(
    archiveEvent && {
      type: archiveEvent.type,
      status: archiveEvent.status,
      contentId: archiveEvent.contentId,
      shareCode: archiveEvent.shareCode,
      path: archiveEvent.path,
      cacheTags: archiveEvent.cacheTags,
      payload: archiveEvent.payload,
    },
    {
      type: 'content_update',
      status: 'pending',
      contentId: draft.id,
      shareCode: undefined,
      path: '/dynamics/archive-cache-event/',
      cacheTags: [
        `content:${draft.id}`,
        'content-type:dynamic',
        'slug:dynamic:archive-cache-event',
        'share:archive-share-code',
        'search',
        'rss',
        'sitemap',
      ],
      payload: {
        operation: 'archive',
        type: 'dynamic',
        slug: 'archive-cache-event',
      },
    },
  );

  const jobs = await jobQueue.listJobs({ type: 'cache_purge' });
  const archiveJob = jobs.find(
    (job) => job.payload.cacheInvalidationEventId === archiveEvent?.id,
  );

  assert.deepEqual(
    archiveJob && {
      type: archiveJob.type,
      status: archiveJob.status,
      dedupeKey: archiveJob.dedupeKey,
      payload: archiveJob.payload,
    },
    {
      type: 'cache_purge',
      status: 'pending',
      dedupeKey: 'cache-purge:path:/dynamics/archive-cache-event/',
      payload: {
        cacheInvalidationEventId: archiveEvent?.id,
        eventType: 'content_update',
        contentId: draft.id,
        path: '/dynamics/archive-cache-event/',
        cacheTags: [
          `content:${draft.id}`,
          'content-type:dynamic',
          'slug:dynamic:archive-cache-event',
          'share:archive-share-code',
          'search',
          'rss',
          'sitemap',
        ],
        eventPayload: {
          operation: 'archive',
          type: 'dynamic',
          slug: 'archive-cache-event',
        },
      },
    },
  );

  const guards = await contentUpdateGuards.listActiveGuards();
  const archiveGuard = guards.find((guard) => guard.reason === 'archive');

  assert.deepEqual(
    archiveGuard && {
      reason: archiveGuard.reason,
      contentId: archiveGuard.contentId,
      path: archiveGuard.path,
      cacheTags: archiveGuard.cacheTags,
      version: archiveGuard.version,
    },
    {
      reason: 'archive',
      contentId: draft.id,
      path: '/dynamics/archive-cache-event/',
      cacheTags: [
        `content:${draft.id}`,
        'content-type:dynamic',
        'slug:dynamic:archive-cache-event',
        'share:archive-share-code',
        'search',
        'rss',
        'sitemap',
      ],
      version: 'archive:2026-07-03T12:00:00.000Z',
    },
  );
});

test('archiving published content marks referenced public media variants private and cleans objects', async () => {
  const mediaStorage = new CleanupMediaStorage();
  const { database, service } = await createServiceFixture({ mediaStorage });

  await database.db.insert(schema.mediaAssets).values({
    id: 'media-asset-1',
    sourceObjectKey: 'private/media/sources/aa/hash/source.png',
    filename: 'source.png',
    contentType: 'image/png',
    byteSize: 12,
    sha256: 'a'.repeat(64),
    createdAt: '2026-07-03T11:00:00.000Z',
    updatedAt: '2026-07-03T11:00:00.000Z',
  });
  await database.db.insert(schema.mediaVariants).values({
    id: 'media-variant-1',
    assetId: 'media-asset-1',
    variantKey: 'article-1200w',
    objectKey: 'public/media/variants/media-asset-1/article-1200w.png',
    contentType: 'image/png',
    byteSize: 8,
    createdAt: '2026-07-03T11:01:00.000Z',
  });
  const draft = await service.createDraft({
    type: 'post',
    slug: 'archive-media',
    title: 'Archive Media',
    excerpt: 'Archiving should revoke public media variants.',
    readingMinutes: 1,
    tags: ['media'],
    body: [
      {
        type: 'image',
        url: '/media/media-asset-1/article-1200w',
        alt: 'Public media',
      },
    ],
  });
  await service.publishContent(draft.id);

  await service.archiveContent(draft.id);

  const variant = await database.db.query.mediaVariants.findFirst({
    where: eq(schema.mediaVariants.id, 'media-variant-1'),
  });
  const events = await createCacheInvalidationEventService(database).listPendingEvents();
  const mediaEvent = events.find((event) => event.type === 'media_update');

  assert.equal(variant?.isPublic, false);
  assert.deepEqual(mediaStorage.deletedKeys, [
    'public/media/variants/media-asset-1/article-1200w.png',
  ]);
  assert.deepEqual(
    mediaEvent && {
      type: mediaEvent.type,
      contentId: mediaEvent.contentId,
      path: mediaEvent.path,
      cacheTags: mediaEvent.cacheTags,
      payload: mediaEvent.payload,
    },
    {
      type: 'media_update',
      contentId: draft.id,
      path: '/media/media-asset-1/article-1200w',
      cacheTags: [
        `content:${draft.id}`,
        'media:media-asset-1',
        'media-variant:media-asset-1:article-1200w',
      ],
      payload: {
        operation: 'revoke_public_variant',
        assetId: 'media-asset-1',
        variantKey: 'article-1200w',
      },
    },
  );
});

test('content service updates full draft metadata for admin editing', async () => {
  const { service } = await createServiceFixture();

  const draft = await service.createDraft({
    type: 'post',
    slug: 'metadata-before',
    title: 'Metadata Before',
    excerpt: 'Before excerpt.',
    readingMinutes: 2,
    tags: ['Before'],
    body: [{ type: 'paragraph', text: 'Before body.' }],
  });

  const updated = await service.updateDraft(draft.id, {
    slug: 'metadata-after',
    title: 'Metadata After',
    subtitle: 'Subtitle after',
    excerpt: 'After excerpt.',
    readingMinutes: 5,
    tags: ['After', 'Admin'],
    category: 'Notes',
    series: 'Phase 2',
    location: 'Shanghai',
  });

  assert.equal(updated.slug, 'metadata-after');
  assert.equal(updated.title, 'Metadata After');
  assert.equal(updated.subtitle, 'Subtitle after');
  assert.equal(updated.excerpt, 'After excerpt.');
  assert.equal(updated.readingMinutes, 5);
  assert.deepEqual(updated.tags, ['After', 'Admin']);
  assert.equal(updated.category, 'Notes');
  assert.equal(updated.series, 'Phase 2');
  assert.equal(updated.location, 'Shanghai');
});

test('content service restores an old revision into the draft without changing published revision', async () => {
  const { service } = await createServiceFixture();

  const draft = await service.createDraft({
    type: 'post',
    slug: 'restore-old-revision',
    title: 'First Title',
    excerpt: 'First excerpt.',
    readingMinutes: 2,
    tags: ['first'],
    body: [{ type: 'paragraph', text: 'First body.' }],
  });
  const firstPublished = await service.publishContent(draft.id);
  await service.updateDraft(draft.id, {
    title: 'Second Title',
    excerpt: 'Second excerpt.',
    readingMinutes: 3,
    tags: ['second'],
    body: [{ type: 'paragraph', text: 'Second body.' }],
  });
  const secondPublished = await service.publishContent(draft.id);
  await service.updateDraft(draft.id, {
    title: 'Current Draft Title',
    body: [{ type: 'paragraph', text: 'Current draft body.' }],
  });

  const restored = await service.restoreRevision(draft.id, firstPublished.publishedRevisionId);
  const revisions = await service.listRevisions(draft.id);

  assert.equal(restored.title, 'First Title');
  assert.deepEqual(restored.body, [{ type: 'paragraph', text: 'First body.' }]);
  assert.equal(restored.publishedRevisionId, secondPublished.publishedRevisionId);
  assert.equal(revisions[0]?.reason, 'restore');
  assert.equal(revisions[0]?.title, 'Current Draft Title');
  assert.deepEqual(revisions[0]?.body, [{ type: 'paragraph', text: 'Current draft body.' }]);
});

test('content service autosaves draft revisions without changing the published revision', async () => {
  const { service } = await createServiceFixture();
  const draft = await service.createDraft({
    type: 'post',
    slug: 'autosave-draft',
    title: 'Autosave Draft',
    excerpt: 'Draft excerpt.',
    readingMinutes: 2,
    tags: ['draft'],
    body: [{ type: 'paragraph', text: 'Initial body.' }],
  });
  const published = await service.publishContent(draft.id);

  const autosaved = await service.autosaveDraft(draft.id, {
    title: 'Autosaved Title',
    excerpt: 'Autosaved excerpt.',
    readingMinutes: 4,
    tags: ['autosave'],
    body: [{ type: 'paragraph', text: 'Autosaved body.' }],
  });
  const revisions = await service.listRevisions(draft.id);

  assert.equal(autosaved.title, 'Autosaved Title');
  assert.equal(autosaved.publishedRevisionId, published.publishedRevisionId);
  assert.equal(revisions[0]?.reason, 'autosave');
  assert.equal(revisions[0]?.title, 'Autosaved Title');
  assert.deepEqual(revisions[0]?.body, [{ type: 'paragraph', text: 'Autosaved body.' }]);
});

test('content service autosave retention keeps publish manual and restore revisions', async () => {
  const { database, service } = await createServiceFixture({ autosaveRevisionLimit: 2 });
  const draft = await service.createDraft({
    type: 'post',
    slug: 'autosave-retention',
    title: 'Autosave Retention',
    excerpt: 'Retention excerpt.',
    readingMinutes: 2,
    tags: ['retention'],
    body: [{ type: 'paragraph', text: 'Initial body.' }],
  });
  await service.publishContent(draft.id);
  await database.db.insert(schema.contentRevisions).values({
    id: 'revision-manual-save',
    contentId: draft.id,
    revisionNo: 100,
    slug: draft.slug,
    title: 'Manual save',
    contentMd: 'Manual save',
    bodyJson: JSON.stringify([{ type: 'paragraph', text: 'Manual body.' }]),
    excerpt: 'Manual excerpt.',
    readingMinutes: 2,
    tagsJson: JSON.stringify(['manual']),
    reason: 'manual_save',
    contentHash: 'c'.repeat(64),
    createdAt: '2026-07-03T12:00:00.000Z',
  });
  await database.db.insert(schema.contentRevisions).values({
    id: 'revision-restore-save',
    contentId: draft.id,
    revisionNo: 101,
    slug: draft.slug,
    title: 'Restore save',
    contentMd: 'Restore save',
    bodyJson: JSON.stringify([{ type: 'paragraph', text: 'Restore body.' }]),
    excerpt: 'Restore excerpt.',
    readingMinutes: 2,
    tagsJson: JSON.stringify(['restore']),
    reason: 'restore',
    contentHash: 'd'.repeat(64),
    createdAt: '2026-07-03T12:01:00.000Z',
  });

  await service.autosaveDraft(draft.id, { title: 'Autosave 1' });
  await service.autosaveDraft(draft.id, { title: 'Autosave 2' });
  await service.autosaveDraft(draft.id, { title: 'Autosave 3' });
  const revisions = await service.listRevisions(draft.id);
  const reasons = revisions.map((revision) => revision.reason);

  assert.equal(reasons.filter((reason) => reason === 'autosave').length, 2);
  assert.ok(reasons.includes('publish'));
  assert.ok(reasons.includes('manual_save'));
  assert.ok(reasons.includes('restore'));
  assert.deepEqual(
    revisions
      .filter((revision) => revision.reason === 'autosave')
      .map((revision) => revision.title),
    ['Autosave 3', 'Autosave 2'],
  );
});

test('createDraft 设置 createdAt 并由返回的 content 暴露', async () => {
  const { service } = await createServiceFixture();

  const created = await service.createDraft({
    type: 'post',
    slug: 'created-at-test',
    title: 'Created At Test',
    excerpt: '',
    readingMinutes: 1,
    tags: [],
    body: [{ type: 'paragraph', text: 'hello' }],
  });

  assert.equal(typeof created.createdAt, 'string', 'createdAt 应为字符串');
  assert.ok((created.createdAt as string | undefined)?.length ?? 0 > 0, 'createdAt 应非空');
  assert.equal(created.createdAt, '2026-07-03T12:00:00.000Z', 'createdAt 应等于 fixture now');
});
