import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';

export type RuntimeMode = 'local' | 'production';
export type RuntimeConfigScope = 'database' | 'media' | 'admin';

export interface RuntimeConfigIssue {
  code: string;
  scope: RuntimeConfigScope;
  env: string;
  severity: 'error';
  message: string;
}

export interface RuntimeConfigOptions {
  env?: Record<string, string | undefined>;
  scopes?: RuntimeConfigScope[];
}

export class RuntimeConfigurationError extends Error {
  readonly issues: RuntimeConfigIssue[];

  constructor(issues: RuntimeConfigIssue[]) {
    super(issues.map((issue) => issue.message).join('; '));
    this.name = 'RuntimeConfigurationError';
    this.issues = issues;
  }
}

export function resolveRuntimeMode(env: Record<string, string | undefined> = process.env): RuntimeMode {
  return env.CORVINE_RUNTIME_ENV === 'production' ||
    env.NODE_ENV === 'production' ||
    env.PROD === 'true'
    ? 'production'
    : 'local';
}

export function shouldAutoSeedContent(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return resolveRuntimeMode(env) === 'local';
}

export function collectRuntimeConfigIssues(
  env: Record<string, string | undefined> = process.env,
  scopes: RuntimeConfigScope[] = ['database', 'admin', 'media'],
): RuntimeConfigIssue[] {
  const mode = resolveRuntimeMode(env);
  const issues: RuntimeConfigIssue[] = [];

  if (scopes.includes('database') && mode === 'production' && !env.TURSO_DATABASE_URL) {
    issues.push({
      code: 'missing_turso_database_url',
      scope: 'database',
      env: 'TURSO_DATABASE_URL',
      severity: 'error',
      message: 'TURSO_DATABASE_URL is required in production runtime',
    });
  }

  if (scopes.includes('admin')) {
    const hasBootstrapEmail = Boolean(env.CORVINE_ADMIN_EMAIL);
    const hasBootstrapPassword = Boolean(env.CORVINE_ADMIN_PASSWORD);

    if (hasBootstrapEmail !== hasBootstrapPassword) {
      issues.push({
        code: 'missing_admin_bootstrap_secret',
        scope: 'admin',
        env: hasBootstrapEmail ? 'CORVINE_ADMIN_PASSWORD' : 'CORVINE_ADMIN_EMAIL',
        severity: 'error',
        message: 'CORVINE_ADMIN_EMAIL and CORVINE_ADMIN_PASSWORD must be configured together',
      });
    }
  }

  if (scopes.includes('media') && env.CORVINE_MEDIA_STORAGE === 's3') {
    for (const name of [
      'CORVINE_S3_ENDPOINT',
      'CORVINE_S3_BUCKET',
      'CORVINE_S3_ACCESS_KEY_ID',
      'CORVINE_S3_SECRET_ACCESS_KEY',
    ]) {
      if (!env[name]) {
        issues.push({
          code: 'missing_s3_storage_env',
          scope: 'media',
          env: name,
          severity: 'error',
          message: `${name} is required when CORVINE_MEDIA_STORAGE=s3`,
        });
      }
    }
  }

  return issues;
}

export function assertRuntimeConfig(options: RuntimeConfigOptions = {}): void {
  const issues = collectRuntimeConfigIssues(options.env, options.scopes);

  if (issues.length > 0) {
    throw new RuntimeConfigurationError(issues);
  }
}

export async function getRuntimeDiagnostics(database: ContentDatabase) {
  const [cacheRows, jobRows] = await Promise.all([
    database.db.select({ id: schema.cacheInvalidationEvents.id }).from(schema.cacheInvalidationEvents).limit(1),
    database.db.select({ id: schema.jobs.id }).from(schema.jobs).limit(1),
  ]);

  await database.client.execute('SELECT 1');

  return {
    mode: resolveRuntimeMode(),
    config: {
      issues: collectRuntimeConfigIssues(),
    },
    database: {
      status: 'ok',
      urlKind: classifyDatabaseUrl(process.env.TURSO_DATABASE_URL),
    },
    media: {
      status: mediaStatus(),
      provider: process.env.CORVINE_MEDIA_STORAGE === 's3' ? 's3' : 'local',
    },
    cache: {
      status: 'ok',
      checked: cacheRows.length >= 0,
    },
    jobs: {
      status: 'ok',
      checked: jobRows.length >= 0,
    },
  };
}

function classifyDatabaseUrl(url: string | undefined): 'file' | 'remote' | 'default-file' {
  if (!url) {
    return 'default-file';
  }

  return url.startsWith('file:') ? 'file' : 'remote';
}

function mediaStatus(): 'ok' | 'error' {
  return collectRuntimeConfigIssues(process.env, ['media']).length === 0 ? 'ok' : 'error';
}
