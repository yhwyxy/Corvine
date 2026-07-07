import { createClient, type Client } from '@libsql/client';
import { sql } from 'drizzle-orm';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { contentItems as seedItems, contentShares as seedShares } from '../content/seed.ts';
import { resolvePublishedPublicTagNames } from '../content/tag-service.ts';
import { createPublicTagIndexEntries } from '../content/tags.ts';
import { assertRuntimeConfig } from '../config/runtime.ts';
import * as schema from './schema.ts';

export interface ContentDatabase {
  client: Client;
  db: LibSQLDatabase<typeof schema>;
}

export interface ContentDatabaseOptions {
  url?: string;
  authToken?: string;
  env?: Record<string, string | undefined>;
}

const localDatabasePath = './.data/corvine.sqlite';

export function createContentDatabase(options: ContentDatabaseOptions = {}): ContentDatabase {
  const env = options.env ?? process.env;
  assertRuntimeConfig({ env, scopes: ['database'] });

  const url = options.url ?? env.TURSO_DATABASE_URL ?? `file:${localDatabasePath}`;
  const authToken = options.authToken ?? env.TURSO_AUTH_TOKEN;

  if (url.startsWith('file:') && url !== 'file::memory:') {
    mkdirSync(dirname(url.slice('file:'.length)), { recursive: true });
  }

  const client = createClient({
    url,
    authToken,
  });

  return {
    client,
    db: drizzle(client, { schema }),
  };
}

export async function migrateContentDatabase(database: ContentDatabase): Promise<void> {
  await database.client.batch(
    [
      `CREATE TABLE IF NOT EXISTS content_items (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        slug TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT,
        status TEXT NOT NULL,
        visibility TEXT NOT NULL,
        listed INTEGER NOT NULL DEFAULT 0,
        published_revision_id TEXT,
        published_at TEXT,
        updated_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        excerpt TEXT NOT NULL,
        reading_minutes INTEGER NOT NULL,
        tags_json TEXT NOT NULL,
        body_json TEXT NOT NULL,
        category TEXT,
        series TEXT,
        location TEXT
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS content_items_type_slug_idx
        ON content_items(type, slug)`,
      `CREATE TABLE IF NOT EXISTS content_revisions (
        id TEXT PRIMARY KEY,
        content_id TEXT NOT NULL REFERENCES content_items(id),
        revision_no INTEGER NOT NULL,
        slug TEXT NOT NULL,
        title TEXT NOT NULL,
        content_md TEXT NOT NULL,
        body_json TEXT NOT NULL,
        excerpt TEXT NOT NULL,
        reading_minutes INTEGER NOT NULL,
        tags_json TEXT NOT NULL,
        reason TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS content_revisions_content_revision_idx
        ON content_revisions(content_id, revision_no)`,
      `CREATE TABLE IF NOT EXISTS content_analysis (
        id TEXT PRIMARY KEY,
        content_id TEXT NOT NULL REFERENCES content_items(id),
        kind TEXT NOT NULL CHECK (kind IN ('summary', 'mindmap', 'knowledge_graph')),
        source_hash TEXT NOT NULL,
        result_json TEXT NOT NULL,
        generated_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS content_analysis_content_kind_hash_idx
        ON content_analysis(content_id, kind, source_hash)`,
      `CREATE INDEX IF NOT EXISTS content_analysis_content_kind_generated_idx
        ON content_analysis(content_id, kind, generated_at, id)`,
      `CREATE TABLE IF NOT EXISTS content_redirects (
        id TEXT PRIMARY KEY,
        content_id TEXT REFERENCES content_items(id),
        from_path TEXT NOT NULL UNIQUE,
        to_path TEXT NOT NULL,
        status INTEGER NOT NULL DEFAULT 301,
        created_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS content_shares (
        id TEXT PRIMARY KEY,
        content_id TEXT NOT NULL REFERENCES content_items(id),
        share_code TEXT NOT NULL UNIQUE,
        enabled INTEGER NOT NULL DEFAULT 1,
        listed INTEGER NOT NULL DEFAULT 0,
        password_protected INTEGER NOT NULL DEFAULT 0,
        password_hash TEXT,
        expires_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS cache_invalidation_events (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        content_id TEXT,
        share_code TEXT,
        path TEXT,
        cache_tags_json TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        processed_at TEXT,
        error TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS cache_invalidation_events_status_created_idx
        ON cache_invalidation_events(status, created_at, id)`,
      `CREATE INDEX IF NOT EXISTS cache_invalidation_events_content_id_idx
        ON cache_invalidation_events(content_id)`,
      `CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 0,
        dedupe_key TEXT,
        payload_json TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        run_at TEXT NOT NULL,
        lease_owner TEXT,
        lease_expires_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        failed_at TEXT,
        last_error TEXT
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS jobs_active_dedupe_key_idx
        ON jobs(dedupe_key)
        WHERE dedupe_key IS NOT NULL AND status IN ('pending', 'leased')`,
      `CREATE INDEX IF NOT EXISTS jobs_status_run_priority_idx
        ON jobs(status, run_at, priority, created_at, id)`,
      `CREATE INDEX IF NOT EXISTS jobs_lease_expires_idx
        ON jobs(status, lease_expires_at)`,
      `CREATE TABLE IF NOT EXISTS content_update_guards (
        id TEXT PRIMARY KEY,
        reason TEXT NOT NULL,
        content_id TEXT,
        share_code TEXT,
        path TEXT,
        cache_tags_json TEXT NOT NULL,
        version TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS content_update_guards_content_expires_idx
        ON content_update_guards(content_id, expires_at)`,
      `CREATE INDEX IF NOT EXISTS content_update_guards_share_expires_idx
        ON content_update_guards(share_code, expires_at)`,
      `CREATE INDEX IF NOT EXISTS content_update_guards_path_expires_idx
        ON content_update_guards(path, expires_at)`,
      `CREATE INDEX IF NOT EXISTS content_update_guards_expires_idx
        ON content_update_guards(expires_at)`,
      `CREATE TABLE IF NOT EXISTS public_tag_index (
        id TEXT PRIMARY KEY,
        tag_slug TEXT NOT NULL,
        tag_name TEXT NOT NULL,
        content_id TEXT NOT NULL REFERENCES content_items(id),
        content_type TEXT NOT NULL,
        content_slug TEXT NOT NULL,
        published_revision_id TEXT,
        published_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS public_tag_index_tag_slug_idx
        ON public_tag_index(tag_slug)`,
      `CREATE INDEX IF NOT EXISTS public_tag_index_content_id_idx
        ON public_tag_index(content_id)`,
      `CREATE TABLE IF NOT EXISTS tags (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        visibility TEXT NOT NULL CHECK (visibility IN ('public', 'internal')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS tags_visibility_slug_idx
        ON tags(visibility, slug)`,
      `CREATE TABLE IF NOT EXISTS content_tags (
        content_id TEXT NOT NULL REFERENCES content_items(id),
        tag_id TEXT NOT NULL REFERENCES tags(id),
        sort_order INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (content_id, tag_id)
      )`,
      `CREATE INDEX IF NOT EXISTS content_tags_tag_id_idx
        ON content_tags(tag_id)`,
      `CREATE TABLE IF NOT EXISTS knowledge_nodes (
        id TEXT PRIMARY KEY,
        parent_id TEXT,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        slug TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        content_id TEXT REFERENCES content_items(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS knowledge_nodes_parent_sort_idx
        ON knowledge_nodes(parent_id, sort_order, title)`,
      `CREATE INDEX IF NOT EXISTS knowledge_nodes_content_id_idx
        ON knowledge_nodes(content_id)`,
      `CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY,
        source_object_key TEXT NOT NULL UNIQUE,
        filename TEXT NOT NULL,
        content_type TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        width INTEGER,
        height INTEGER,
        alt_text TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS media_assets_sha256_byte_size_idx
        ON media_assets(sha256, byte_size)`,
      `CREATE TABLE IF NOT EXISTS media_variants (
        id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL REFERENCES media_assets(id),
        variant_key TEXT NOT NULL,
        object_key TEXT NOT NULL UNIQUE,
        content_type TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        is_public INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS media_variants_asset_variant_idx
        ON media_variants(asset_id, variant_key)`,
      `CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        outcome TEXT NOT NULL,
        actor_id TEXT,
        actor_email TEXT,
        entity_type TEXT,
        entity_id TEXT,
        ip_address TEXT,
        user_agent TEXT,
        metadata_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS audit_logs_created_idx
        ON audit_logs(created_at, id)`,
      `CREATE INDEX IF NOT EXISTS audit_logs_action_created_idx
        ON audit_logs(action, created_at)`,
      `CREATE INDEX IF NOT EXISTS audit_logs_entity_idx
        ON audit_logs(entity_type, entity_id)`,
      `CREATE TABLE IF NOT EXISTS ai_usage_logs (
        id TEXT PRIMARY KEY,
        operation TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        actor_id TEXT,
        actor_email TEXT,
        entity_type TEXT,
        entity_id TEXT,
        audit_log_id TEXT REFERENCES audit_logs(id),
        metadata_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS ai_usage_logs_created_idx
        ON ai_usage_logs(created_at, id)`,
      `CREATE INDEX IF NOT EXISTS ai_usage_logs_operation_created_idx
        ON ai_usage_logs(operation, created_at)`,
      `CREATE INDEX IF NOT EXISTS ai_usage_logs_entity_idx
        ON ai_usage_logs(entity_type, entity_id)`,
      `CREATE TABLE IF NOT EXISTS rum_metrics (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        value REAL NOT NULL,
        rating TEXT,
        path TEXT NOT NULL,
        metric_id TEXT,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS rum_metrics_created_idx
        ON rum_metrics(created_at, id)`,
      `CREATE INDEX IF NOT EXISTS rum_metrics_path_created_idx
        ON rum_metrics(path, created_at, id)`,
      `CREATE INDEX IF NOT EXISTS rum_metrics_name_created_idx
        ON rum_metrics(name, created_at)`,
      `CREATE TABLE IF NOT EXISTS site_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'admin',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
    ],
    'write',
  );

  await executeIgnoringDuplicateColumn(
    database,
    'ALTER TABLE content_items ADD COLUMN published_revision_id TEXT',
  );
  await executeIgnoringDuplicateColumn(
    database,
    'ALTER TABLE media_variants ADD COLUMN is_public INTEGER NOT NULL DEFAULT 1',
  );
  await executeIgnoringDuplicateColumn(
    database,
    "ALTER TABLE content_items ADD COLUMN created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
  );
  await executeIgnoringDuplicateColumn(
    database,
    "ALTER TABLE content_shares ADD COLUMN created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
  );
  await executeIgnoringDuplicateColumn(
    database,
    "ALTER TABLE content_shares ADD COLUMN updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
  );
  await executeIgnoringDuplicateColumn(
    database,
    "ALTER TABLE media_assets ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'",
  );
  await executeIgnoringDuplicateColumn(
    database,
    'ALTER TABLE media_assets ADD COLUMN owner_content_id TEXT',
  );
  await executeIgnoringDuplicateColumn(
    database,
    "ALTER TABLE content_revisions ADD COLUMN content_hash TEXT NOT NULL DEFAULT ''",
  );

  await rebuildPublicTagIndex(database);
}

export async function seedContentDatabase(database: ContentDatabase): Promise<void> {
  await database.db
    .insert(schema.contentItems)
    .values(
      seedItems.map((item) => ({
        id: item.id,
        type: item.type,
        slug: item.slug,
        title: item.title,
        subtitle: item.subtitle,
        status: item.status,
        visibility: item.visibility,
        listed: item.listed,
        publishedRevisionId: undefined,
        publishedAt: item.publishedAt,
        updatedAt: item.updatedAt,
        createdAt: item.updatedAt,
        excerpt: item.excerpt,
        readingMinutes: item.readingMinutes,
        tagsJson: JSON.stringify(item.tags),
        bodyJson: JSON.stringify(item.body),
        category: item.category,
        series: item.series,
        location: item.location,
      })),
    )
    .onConflictDoNothing();

  const publicTagEntries = seedItems
    .filter(
      (item) =>
        item.status === 'published' &&
        item.visibility === 'public' &&
        item.listed,
    )
    .flatMap((item) =>
      createPublicTagIndexEntries({
        contentId: item.id,
        contentType: item.type,
        contentSlug: item.slug,
        publishedRevisionId: item.publishedRevisionId,
        publishedAt: item.publishedAt,
        tags: item.tags,
      }).map((entry) => ({
        id: `${entry.contentId}:${entry.tagSlug}`,
        tagSlug: entry.tagSlug,
        tagName: entry.tagName,
        contentId: entry.contentId,
        contentType: entry.contentType,
        contentSlug: entry.contentSlug,
        publishedRevisionId: entry.publishedRevisionId,
        publishedAt: entry.publishedAt,
      })),
    );

  if (publicTagEntries.length > 0) {
    await database.db
      .insert(schema.publicTagIndex)
      .values(publicTagEntries)
      .onConflictDoNothing();
  }

  await database.db
    .insert(schema.contentShares)
    .values(
      seedShares.map((share) => ({
        id: share.id,
        contentId: share.contentId,
        shareCode: share.shareCode,
        enabled: share.enabled,
        listed: share.listed,
        passwordProtected: share.passwordProtected,
        expiresAt: share.expiresAt,
        revokedAt: share.revokedAt,
        createdAt: share.createdAt,
        updatedAt: share.updatedAt,
      })),
    )
    .onConflictDoNothing();
}

async function executeIgnoringDuplicateColumn(
  database: ContentDatabase,
  statement: string,
): Promise<void> {
  try {
    await database.client.execute(statement);
  } catch (error) {
    if (error instanceof Error && error.message.includes('duplicate column name')) {
      return;
    }
    throw error;
  }
}

async function rebuildPublicTagIndex(database: ContentDatabase): Promise<void> {
  const contentRows = await database.db
    .select()
    .from(schema.contentItems)
    .where(
      sql`${schema.contentItems.status} = 'published'
        AND ${schema.contentItems.visibility} = 'public'
        AND ${schema.contentItems.listed} = 1`,
    );
  const entries = [];

  for (const content of contentRows) {
    const revision = content.publishedRevisionId
      ? await database.db.query.contentRevisions.findFirst({
          where: sql`${schema.contentRevisions.id} = ${content.publishedRevisionId}`,
        })
      : undefined;
    const tags = await resolvePublishedPublicTagNames(
      database,
      content.id,
      JSON.parse(revision?.tagsJson ?? content.tagsJson) as string[],
    );
    const contentSlug = revision?.slug ?? content.slug;

    entries.push(
      ...createPublicTagIndexEntries({
        contentId: content.id,
        contentType: content.type,
        contentSlug,
        publishedRevisionId: content.publishedRevisionId ?? undefined,
        publishedAt: content.publishedAt ?? undefined,
        tags,
      }).map((entry) => ({
        id: `${entry.contentId}:${entry.tagSlug}`,
        tagSlug: entry.tagSlug,
        tagName: entry.tagName,
        contentId: entry.contentId,
        contentType: entry.contentType,
        contentSlug: entry.contentSlug,
        publishedRevisionId: entry.publishedRevisionId,
        publishedAt: entry.publishedAt,
      })),
    );
  }

  await database.db.delete(schema.publicTagIndex);

  if (entries.length === 0) {
    return;
  }

  await database.db.insert(schema.publicTagIndex).values(entries).onConflictDoNothing();
}
