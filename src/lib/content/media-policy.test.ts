import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessMedia } from './policy.ts';
import type { ContentShare } from './types.ts';

const activeShare = {
  id: 'share-1',
  contentId: 'content-1',
  shareCode: 'share-code',
  enabled: true,
  listed: false,
  passwordProtected: false,
  expiresAt: undefined,
  revokedAt: undefined,
  createdAt: '2026-07-03T12:00:00.000Z',
  updatedAt: '2026-07-03T12:00:00.000Z',
} satisfies ContentShare;

test('media policy allows anonymous access only to public variants', () => {
  assert.equal(canAccessMedia({ media: { kind: 'variant', isPublic: true } }), true);
  assert.equal(canAccessMedia({ media: { kind: 'variant', isPublic: false } }), false);
  assert.equal(canAccessMedia({ media: { kind: 'source' } }), false);
});

test('media policy lets admins access private previews through backend proxy', () => {
  assert.equal(canAccessMedia({ user: 'admin', media: { kind: 'source' } }), true);
  assert.equal(canAccessMedia({ user: 'admin', media: { kind: 'variant', isPublic: false } }), true);
});

test('media policy can allow active share-scoped private variants without exposing source objects', () => {
  assert.equal(
    canAccessMedia({
      media: { kind: 'variant', isPublic: false },
      share: activeShare,
      now: new Date('2026-07-05T12:00:00.000Z'),
    }),
    true,
  );
  assert.equal(
    canAccessMedia({
      media: { kind: 'source' },
      share: activeShare,
      now: new Date('2026-07-05T12:00:00.000Z'),
    }),
    false,
  );
});

test('media policy rejects revoked or expired share access', () => {
  assert.equal(
    canAccessMedia({
      media: { kind: 'variant', isPublic: false },
      share: { ...activeShare, revokedAt: '2026-07-05T12:01:00.000Z' },
    }),
    false,
  );
  assert.equal(
    canAccessMedia({
      media: { kind: 'variant', isPublic: false },
      share: { ...activeShare, expiresAt: '2026-07-05T11:59:00.000Z' },
      now: new Date('2026-07-05T12:00:00.000Z'),
    }),
    false,
  );
});
