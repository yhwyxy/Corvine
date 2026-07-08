import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import { createCacheInvalidationEventService } from '../cache/cache-invalidation-events.ts';
import { createContentUpdateGuardService } from '../cache/content-update-guards.ts';
import * as schema from '../db/schema.ts';
import { createJobQueue } from '../jobs/job-queue.ts';
import { createContentService } from './content-service.ts';
import { createContentShareService } from './share-service.ts';

async function createShareFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  const now = () => new Date('2026-07-03T12:00:00.000Z');

  let contentId = 0;
  let revisionId = 0;
  let shareId = 0;
  let shareCodeId = 0;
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
    contentUpdateGuards,
    contentService: createContentService(database, {
      now,
      createId: (prefix) => {
        if (prefix === 'content') {
          contentId += 1;
          return `content-${contentId}`;
        }

        if (prefix.startsWith('revision-')) {
          revisionId += 1;
          return `revision-${revisionId}`;
        }

        return `${prefix}-fixed`;
      },
      contentUpdateGuards,
    }),
    shareService: createContentShareService(database, {
      now,
      createId: () => {
        shareId += 1;
        return `share-${shareId}`;
      },
      createShareCode: () => {
        shareCodeId += 1;
        return `share-code-${shareCodeId}`;
      },
      contentUpdateGuards,
    }),
  };
}

async function createPublishedUnlistedContent(
  fixture: Awaited<ReturnType<typeof createShareFixture>>,
  slug = 'field-note-share',
) {
  const draft = await fixture.contentService.createDraft({
    type: 'post',
    slug,
    title: 'Field Note Share',
    excerpt: 'A note shared by secret link.',
    readingMinutes: 2,
    tags: ['share'],
    body: [{ type: 'paragraph', text: 'Shared body.' }],
  });

  await fixture.contentService.publishContent(draft.id);
  await fixture.database.db
    .update(schema.contentItems)
    .set({ visibility: 'unlisted', listed: false })
    .where(eq(schema.contentItems.id, draft.id));

  return draft.id;
}

test('share service creates active unlisted share codes and resolves content through them', async () => {
  const fixture = await createShareFixture();
  const contentId = await createPublishedUnlistedContent(fixture);

  const share = await fixture.shareService.createShare(contentId);
  const access = await fixture.shareService.verifyShareAccess({
    shareCode: share.shareCode,
  });

  assert.equal(share.shareCode, 'share-code-1');
  assert.equal(share.enabled, true);
  assert.equal(share.passwordProtected, false);
  assert.equal(access?.content.id, contentId);
  assert.equal(access?.content.visibility, 'unlisted');
});

test('share service turns published private content into unlisted share content', async () => {
  const fixture = await createShareFixture();
  const draft = await fixture.contentService.createDraft({
    type: 'post',
    slug: 'private-but-shareable',
    title: 'Private but shareable',
    excerpt: 'Private published content should become unlisted when shared.',
    readingMinutes: 2,
    tags: ['share'],
    body: [{ type: 'paragraph', text: 'Shareable body.' }],
  });
  await fixture.contentService.publishContent(draft.id);
  await fixture.database.db
    .update(schema.contentItems)
    .set({ visibility: 'private', listed: false })
    .where(eq(schema.contentItems.id, draft.id));

  const share = await fixture.shareService.createShare(draft.id);
  const access = await fixture.shareService.verifyShareAccess({
    shareCode: share.shareCode,
  });
  const row = await fixture.database.db.query.contentItems.findFirst({
    where: eq(schema.contentItems.id, draft.id),
  });

  assert.equal(row?.visibility, 'unlisted');
  assert.equal(row?.listed, false);
  assert.equal(access?.content.id, draft.id);
  assert.equal(access?.content.visibility, 'unlisted');
});

test('share service stores password hashes and requires the correct password', async () => {
  const fixture = await createShareFixture();
  const contentId = await createPublishedUnlistedContent(fixture);

  const share = await fixture.shareService.createShare(contentId, {
    password: 'correct horse battery staple',
  });
  const row = await fixture.database.db.query.contentShares.findFirst({
    where: eq(schema.contentShares.shareCode, share.shareCode),
  });

  assert.equal(share.passwordProtected, true);
  assert.ok(row?.passwordHash);
  assert.notEqual(row?.passwordHash, 'correct horse battery staple');
  assert.equal(await fixture.shareService.verifyShareAccess({ shareCode: share.shareCode }), undefined);
  assert.equal(
    await fixture.shareService.verifyShareAccess({
      shareCode: share.shareCode,
      password: 'wrong password',
    }),
    undefined,
  );
  assert.equal(
    (await fixture.shareService.verifyShareAccess({
      shareCode: share.shareCode,
      password: 'correct horse battery staple',
    }))?.content.id,
    contentId,
  );
});

test('share service hides expired and revoked share links', async () => {
  const fixture = await createShareFixture();
  const contentId = await createPublishedUnlistedContent(fixture);

  const expired = await fixture.shareService.createShare(contentId, {
    expiresAt: '2026-07-03T11:59:00.000Z',
  });
  const active = await fixture.shareService.createShare(contentId);

  await fixture.shareService.revokeShare(active.shareCode);

  assert.equal(
    await fixture.shareService.verifyShareAccess({ shareCode: expired.shareCode }),
    undefined,
  );
  assert.equal(
    await fixture.shareService.verifyShareAccess({ shareCode: active.shareCode }),
    undefined,
  );
});

test('share service blocks active share links after content is archived', async () => {
  const fixture = await createShareFixture();
  const contentId = await createPublishedUnlistedContent(fixture);
  const share = await fixture.shareService.createShare(contentId);

  await fixture.contentService.archiveContent(contentId);

  assert.equal(
    await fixture.shareService.verifyShareAccess({ shareCode: share.shareCode }),
    undefined,
  );
});

test('share service lists shares for one content item in stable reverse id order', async () => {
  const fixture = await createShareFixture();
  const contentId = await createPublishedUnlistedContent(fixture);
  const otherContentId = await createPublishedUnlistedContent(fixture, 'other-field-note-share');

  await fixture.shareService.createShare(contentId);
  await fixture.shareService.createShare(otherContentId);
  await fixture.shareService.createShare(contentId, {
    password: 'correct horse battery staple',
  });

  const shares = await fixture.shareService.listContentShares(contentId);

  assert.deepEqual(
    shares.map((share) => ({
      id: share.id,
      shareCode: share.shareCode,
      passwordProtected: share.passwordProtected,
    })),
    [
      {
        id: 'share-3',
        shareCode: 'share-code-3',
        passwordProtected: true,
      },
      {
        id: 'share-1',
        shareCode: 'share-code-1',
        passwordProtected: false,
      },
    ],
  );

});

test('share service records cache invalidation events when shares are created and revoked', async () => {
  const fixture = await createShareFixture();
  const contentId = await createPublishedUnlistedContent(fixture, 'cache-share-flow');

  const share = await fixture.shareService.createShare(contentId);
  await fixture.shareService.revokeShare(share.shareCode);

  const events = await createCacheInvalidationEventService(fixture.database).listPendingEvents();
  const shareEvents = events.filter((event) => event.type === 'share_update');
  const createEvent = shareEvents.find((event) => event.payload.operation === 'create');
  const revokeEvent = shareEvents.find((event) => event.payload.operation === 'revoke');

  assert.deepEqual(
    [createEvent, revokeEvent].map((event) =>
      event
        ? {
            type: event.type,
            status: event.status,
            contentId: event.contentId,
            shareCode: event.shareCode,
            path: event.path,
            cacheTags: event.cacheTags,
            payload: event.payload,
          }
        : undefined,
    ),
    [
      {
        type: 'share_update',
        status: 'pending',
        contentId,
        shareCode: share.shareCode,
        path: `/p/${share.shareCode}/`,
        cacheTags: [`share:${share.shareCode}`, `content:${contentId}`],
        payload: {
          operation: 'create',
          contentId,
        },
      },
      {
        type: 'share_update',
        status: 'pending',
        contentId,
        shareCode: share.shareCode,
        path: `/p/${share.shareCode}/`,
        cacheTags: [`share:${share.shareCode}`, `content:${contentId}`],
        payload: {
          operation: 'revoke',
          contentId,
        },
      },
    ],
  );

  const jobs = await createJobQueue(fixture.database).listJobs({ type: 'cache_purge' });

  assert.deepEqual(
    jobs
      .filter((job) =>
        [createEvent?.id, revokeEvent?.id].includes(
          job.payload.cacheInvalidationEventId as string,
        ),
      )
      .map(({ type, status, dedupeKey, payload }) => ({
        type,
        status,
        dedupeKey,
        payload,
      })),
    [
      {
        type: 'cache_purge',
        status: 'pending',
        dedupeKey: `cache-purge:path:/p/${share.shareCode}/`,
        payload: {
          cacheInvalidationEventId: createEvent?.id,
          eventType: 'share_update',
          contentId,
          shareCode: share.shareCode,
          path: `/p/${share.shareCode}/`,
          cacheTags: [`share:${share.shareCode}`, `content:${contentId}`],
          eventPayload: {
            operation: 'create',
            contentId,
          },
        },
      },
    ],
  );

  const guards = await fixture.contentUpdateGuards.listActiveGuards();
  const shareGuards = guards.filter((guard) => guard.shareCode === share.shareCode);

  assert.deepEqual(
    shareGuards.map(({ reason, contentId, shareCode, path, cacheTags, version }) => ({
      reason,
      contentId,
      shareCode,
      path,
      cacheTags,
      version,
    })),
    [
      {
        reason: 'share_revoke',
        contentId,
        shareCode: share.shareCode,
        path: `/p/${share.shareCode}/`,
        cacheTags: [`share:${share.shareCode}`, `content:${contentId}`],
        version: `share:${share.shareCode}:revoke:2026-07-03T12:00:00.000Z`,
      },
      {
        reason: 'share_create',
        contentId,
        shareCode: share.shareCode,
        path: `/p/${share.shareCode}/`,
        cacheTags: [`share:${share.shareCode}`, `content:${contentId}`],
        version: `share:${share.shareCode}:create:2026-07-03T12:00:00.000Z`,
      },
    ],
  );
});

test('share timestamps are persisted on create and updated on revoke', async () => {
  const fixture = await createShareFixture();
  const contentId = await createPublishedUnlistedContent(fixture);

  const share = await fixture.shareService.createShare(contentId);

  // content_shares.created_at / updated_at must be persisted on insert (design.md §13)
  assert.equal(share.createdAt, '2026-07-03T12:00:00.000Z');
  assert.equal(share.updatedAt, '2026-07-03T12:00:00.000Z');

  const persistedRow = await fixture.database.db.query.contentShares.findFirst({
    where: eq(schema.contentShares.shareCode, share.shareCode),
  });
  assert.equal(persistedRow?.createdAt, '2026-07-03T12:00:00.000Z');
  assert.equal(persistedRow?.updatedAt, '2026-07-03T12:00:00.000Z');

  const revoked = await fixture.shareService.revokeShare(share.shareCode);
  assert.ok(revoked, 'revoked share should be returned');
  // revoke must refresh updated_at (S5: content_shares timestamps)
  assert.equal(revoked?.updatedAt, '2026-07-03T12:00:00.000Z');

  const revokedRow = await fixture.database.db.query.contentShares.findFirst({
    where: eq(schema.contentShares.shareCode, share.shareCode),
  });
  assert.equal(revokedRow?.updatedAt, '2026-07-03T12:00:00.000Z');
});
