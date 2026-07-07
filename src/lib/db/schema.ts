import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const contentItems = sqliteTable('content_items', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  subtitle: text('subtitle'),
  status: text('status').notNull(),
  visibility: text('visibility').notNull(),
  listed: integer('listed', { mode: 'boolean' }).notNull().default(false),
  publishedRevisionId: text('published_revision_id'),
  publishedAt: text('published_at'),
  updatedAt: text('updated_at').notNull(),
  createdAt: text('created_at').notNull(),
  excerpt: text('excerpt').notNull(),
  readingMinutes: integer('reading_minutes').notNull(),
  tagsJson: text('tags_json').notNull(),
  bodyJson: text('body_json').notNull(),
  category: text('category'),
  series: text('series'),
  location: text('location'),
});

export const contentRevisions = sqliteTable('content_revisions', {
  id: text('id').primaryKey(),
  contentId: text('content_id')
    .notNull()
    .references(() => contentItems.id),
  revisionNo: integer('revision_no').notNull(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  contentMd: text('content_md').notNull(),
  bodyJson: text('body_json').notNull(),
  excerpt: text('excerpt').notNull(),
  readingMinutes: integer('reading_minutes').notNull(),
  tagsJson: text('tags_json').notNull(),
  reason: text('reason').notNull(),
  contentHash: text('content_hash').notNull(),
  createdAt: text('created_at').notNull(),
});

export const contentAnalysis = sqliteTable('content_analysis', {
  id: text('id').primaryKey(),
  contentId: text('content_id')
    .notNull()
    .references(() => contentItems.id),
  kind: text('kind').notNull(),
  sourceHash: text('source_hash').notNull(),
  resultJson: text('result_json').notNull(),
  generatedAt: text('generated_at').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const contentRedirects = sqliteTable('content_redirects', {
  id: text('id').primaryKey(),
  contentId: text('content_id').references(() => contentItems.id),
  fromPath: text('from_path').notNull().unique(),
  toPath: text('to_path').notNull(),
  status: integer('status').notNull().default(301),
  createdAt: text('created_at').notNull(),
});

export const contentShares = sqliteTable('content_shares', {
  id: text('id').primaryKey(),
  contentId: text('content_id')
    .notNull()
    .references(() => contentItems.id),
  shareCode: text('share_code').notNull().unique(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  listed: integer('listed', { mode: 'boolean' }).notNull().default(false),
  passwordProtected: integer('password_protected', { mode: 'boolean' })
    .notNull()
    .default(false),
  passwordHash: text('password_hash'),
  expiresAt: text('expires_at'),
  revokedAt: text('revoked_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const cacheInvalidationEvents = sqliteTable('cache_invalidation_events', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  status: text('status').notNull(),
  contentId: text('content_id'),
  shareCode: text('share_code'),
  path: text('path'),
  cacheTagsJson: text('cache_tags_json').notNull(),
  payloadJson: text('payload_json').notNull(),
  createdAt: text('created_at').notNull(),
  processedAt: text('processed_at'),
  error: text('error'),
});

export const jobs = sqliteTable('jobs', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  status: text('status').notNull(),
  priority: integer('priority').notNull().default(0),
  dedupeKey: text('dedupe_key'),
  payloadJson: text('payload_json').notNull(),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(3),
  runAt: text('run_at').notNull(),
  leaseOwner: text('lease_owner'),
  leaseExpiresAt: text('lease_expires_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  completedAt: text('completed_at'),
  failedAt: text('failed_at'),
  lastError: text('last_error'),
});

export const contentUpdateGuards = sqliteTable('content_update_guards', {
  id: text('id').primaryKey(),
  reason: text('reason').notNull(),
  contentId: text('content_id'),
  shareCode: text('share_code'),
  path: text('path'),
  cacheTagsJson: text('cache_tags_json').notNull(),
  version: text('version').notNull(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
});

export const publicTagIndex = sqliteTable('public_tag_index', {
  id: text('id').primaryKey(),
  tagSlug: text('tag_slug').notNull(),
  tagName: text('tag_name').notNull(),
  contentId: text('content_id')
    .notNull()
    .references(() => contentItems.id),
  contentType: text('content_type').notNull(),
  contentSlug: text('content_slug').notNull(),
  publishedRevisionId: text('published_revision_id'),
  publishedAt: text('published_at'),
});

export const tags = sqliteTable('tags', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  visibility: text('visibility').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const contentTags = sqliteTable('content_tags', {
  contentId: text('content_id')
    .notNull()
    .references(() => contentItems.id),
  tagId: text('tag_id')
    .notNull()
    .references(() => tags.id),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const knowledgeNodes = sqliteTable('knowledge_nodes', {
  id: text('id').primaryKey(),
  parentId: text('parent_id'),
  type: text('type').notNull(),
  title: text('title').notNull(),
  slug: text('slug').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  contentId: text('content_id').references(() => contentItems.id),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const mediaAssets = sqliteTable('media_assets', {
  id: text('id').primaryKey(),
  sourceObjectKey: text('source_object_key').notNull().unique(),
  filename: text('filename').notNull(),
  contentType: text('content_type').notNull(),
  byteSize: integer('byte_size').notNull(),
  sha256: text('sha256').notNull(),
  width: integer('width'),
  height: integer('height'),
  altText: text('alt_text'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  visibility: text('visibility').notNull().default('private'),
  ownerContentId: text('owner_content_id'),
});

export const mediaVariants = sqliteTable('media_variants', {
  id: text('id').primaryKey(),
  assetId: text('asset_id')
    .notNull()
    .references(() => mediaAssets.id),
  variantKey: text('variant_key').notNull(),
  objectKey: text('object_key').notNull().unique(),
  contentType: text('content_type').notNull(),
  byteSize: integer('byte_size').notNull(),
  width: integer('width'),
  height: integer('height'),
  isPublic: integer('is_public', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull(),
});

export const auditLogs = sqliteTable('audit_logs', {
  id: text('id').primaryKey(),
  action: text('action').notNull(),
  outcome: text('outcome').notNull(),
  actorId: text('actor_id'),
  actorEmail: text('actor_email'),
  entityType: text('entity_type'),
  entityId: text('entity_id'),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  metadataJson: text('metadata_json').notNull(),
  createdAt: text('created_at').notNull(),
});

export const aiUsageLogs = sqliteTable('ai_usage_logs', {
  id: text('id').primaryKey(),
  operation: text('operation').notNull(),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  totalTokens: integer('total_tokens').notNull().default(0),
  actorId: text('actor_id'),
  actorEmail: text('actor_email'),
  entityType: text('entity_type'),
  entityId: text('entity_id'),
  auditLogId: text('audit_log_id').references(() => auditLogs.id),
  metadataJson: text('metadata_json').notNull(),
  createdAt: text('created_at').notNull(),
});

export const rumMetrics = sqliteTable('rum_metrics', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  value: real('value').notNull(),
  rating: text('rating'),
  path: text('path').notNull(),
  metricId: text('metric_id'),
  createdAt: text('created_at').notNull(),
});

export const siteSettings = sqliteTable('site_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('admin'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').notNull(),
});
