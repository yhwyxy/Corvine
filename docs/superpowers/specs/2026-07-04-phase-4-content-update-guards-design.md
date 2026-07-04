# Phase 4 Content Update Guards Design

## Goal

Add a short-lived content update guard foundation so public responses can avoid CDN cache writes during publish/archive/share mutation windows, and add stable cache version headers to public cache helper output. This closes the Phase 4 safety gap between writing cache invalidation jobs and waiting for purge/CDN/database propagation to settle.

## Scope

This spec covers the foundation layer:

- Add a `content_update_guards` table.
- Add a `createContentUpdateGuardService()` service.
- Record guards when content is published or archived.
- Record guards when shares are created or revoked.
- Add cache helper support for active guards returning `Cache-Control: private, no-store`.
- Add `X-Corvine-Cache-Version` to content detail and share page cache headers.
- Keep the SQL guard table as the source of truth.

## Non-Goals

- No Redis/KV/LRU fast guard index.
- No CDN provider integration.
- No worker daemon.
- No full route-by-route SQL guard lookup for every public list/feed route.
- No content hash generation; version headers use existing stable facts.

## Existing Context

The project already has:

- `cache_invalidation_events` as the audit/source-of-truth for purge intent.
- `jobs` and `cache_purge` jobs with lease, retry, and dedupe.
- Public cache helper functions in `src/lib/http/cache.ts`.
- Content publish/archive and share create/revoke service methods that already record cache invalidation events.

The guard layer should follow the same local style: focused service factories, injectable clocks and ids, JSON columns for tag lists, deterministic `file::memory:` tests, and no new dependencies.

## Data Model

Create `content_update_guards`:

```sql
CREATE TABLE IF NOT EXISTS content_update_guards (
  id TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  content_id TEXT,
  share_code TEXT,
  path TEXT,
  cache_tags_json TEXT NOT NULL,
  version TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
)
```

Indexes:

```sql
CREATE INDEX IF NOT EXISTS content_update_guards_content_expires_idx
  ON content_update_guards(content_id, expires_at);

CREATE INDEX IF NOT EXISTS content_update_guards_share_expires_idx
  ON content_update_guards(share_code, expires_at);

CREATE INDEX IF NOT EXISTS content_update_guards_path_expires_idx
  ON content_update_guards(path, expires_at);

CREATE INDEX IF NOT EXISTS content_update_guards_expires_idx
  ON content_update_guards(expires_at);
```

Use an `id` primary key instead of `content_id` primary key because share updates and path-specific guards can overlap a content guard.

## Service API

Create `src/lib/cache/content-update-guards.ts`.

Types:

```ts
export type ContentUpdateGuardReason =
  | 'publish'
  | 'archive'
  | 'share_create'
  | 'share_revoke';

export interface ContentUpdateGuard {
  id: string;
  reason: ContentUpdateGuardReason;
  contentId?: string;
  shareCode?: string;
  path?: string;
  cacheTags: string[];
  version: string;
  createdAt: string;
  expiresAt: string;
}
```

Factory:

```ts
export function createContentUpdateGuardService(
  database: ContentDatabase,
  options?: {
    now?: () => Date;
    createId?: () => string;
    defaultTtlSeconds?: number;
  },
): ContentUpdateGuardService
```

Methods:

- `recordGuard(input)`: inserts a guard with `expiresAt = now + ttl`.
- `findActiveGuard(input)`: returns the newest unexpired guard matching `contentId`, `shareCode`, or `path`.
- `listActiveGuards()`: returns unexpired guards for tests and future diagnostics.

Default TTL is 30 seconds.

## Write Integration

Content publish:

- Record reason `publish`.
- Set `contentId`.
- Set `path` to the new public path.
- Set `cacheTags` to the same content invalidation tags.
- Set `version` to the new `publishedRevisionId`.

Content archive:

- Record reason `archive`.
- Set `contentId`.
- Set `path` to the old public path.
- Set `cacheTags` to the same content invalidation tags.
- Set `version` to `archive:${updatedAt}`.

Share create:

- Record reason `share_create`.
- Set `contentId`, `shareCode`, and path `/p/{shareCode}/`.
- Set `cacheTags` to the same share invalidation tags.
- Set `version` to `share:{shareCode}:create:{createdAt}`.

Share revoke:

- Record reason `share_revoke`.
- Set `contentId`, `shareCode`, and path `/p/{shareCode}/`.
- Set `cacheTags` to the same share invalidation tags.
- Set `version` to `share:{shareCode}:revoke:{revokedAt}`.

The service options for content and share services gain an optional `contentUpdateGuards` dependency. If omitted, each service creates one with the existing database and `now` clock.

## Cache Headers

Extend cache helpers with optional version and guard inputs.

Content detail:

```ts
contentDetailCacheHeaders({
  contentId,
  type,
  slug,
  version,
  guard,
})
```

Share page:

```ts
sharePageCacheHeaders({
  shareCode,
  contentId,
  version,
  guard,
})
```

When `guard` is active:

- `Cache-Control` becomes `private, no-store`.
- `Cache-Tag` is still emitted so diagnostics can see the intended purge scope.
- `X-Corvine-Cache-Guard` is set to the guard reason.
- `X-Corvine-Cache-Version` is set to `guard.version`.

When no guard is active:

- Existing public `Cache-Control` values remain unchanged.
- `X-Corvine-Cache-Version` is set to the provided version when available.

Version guidance:

- Content detail pages should use `publishedRevisionId`.
- Share pages should use a share/content-derived version string; this foundation can use the share code plus content `publishedRevisionId`.

## Route Integration

This foundation only needs to wire guard-aware headers for content detail pages and share pages because those are the high-risk stale HTML surfaces after publish/archive/share mutation.

Public list, RSS, sitemap, search, and tag routes keep their existing short TTL list headers. They can adopt SQL guard lookup or fast guard index in a later task.

## Error Handling

If the primary content/share mutation succeeds but guard recording fails, the service should reject. A successful publish/archive/share without a guard would re-open the stale cache write-back window this task is meant to close.

This task should not introduce broad transactions. A later task can combine content mutation, invalidation event, purge job, and guard insert into a transactional outbox if needed.

## Testing

Use strict TDD.

Guard service tests:

- Records guards with default 30 second expiry.
- Finds active guards by content id, share code, and path.
- Ignores expired guards.
- Returns newest matching active guard.

Content/share service tests:

- Publishing records a `publish` guard with the published revision id as version.
- Archiving records an `archive` guard for the old public path.
- Creating and revoking shares record share guards.

Cache helper tests:

- Content detail headers include `X-Corvine-Cache-Version`.
- Share page headers include `X-Corvine-Cache-Version`.
- Guarded headers return `private, no-store` while preserving `Cache-Tag`.
- Guarded headers include `X-Corvine-Cache-Guard`.

Route-level tests are optional in this foundation because existing route tests do not directly inspect page response headers for content detail/share HTML. The service and helper tests provide the behavioral contract.

## Rollout

The new table is additive. Existing public routes keep rendering the same content. The only observable public response change is the addition of `X-Corvine-Cache-Version` and temporary `private, no-store` cache control when callers pass an active guard.

After implementation, run:

- `npm test`
- `npm run check`
- `npm run build`

Then rebuild codebase-memory index.
