import test from 'node:test';
import assert from 'node:assert/strict';
import { createContentDatabase } from '../db/client.ts';
import {
  RuntimeConfigurationError,
  collectRuntimeConfigIssues,
  assertRuntimeConfig,
  shouldAutoSeedContent,
} from './runtime.ts';

test('production runtime requires an explicit Turso database URL', () => {
  const env = {
    NODE_ENV: 'production',
    CORVINE_ADMIN_EMAIL: 'admin@corvine.app',
    CORVINE_ADMIN_PASSWORD: 'correct horse battery staple',
  };

  assert.throws(
    () => assertRuntimeConfig({ env }),
    (error) => {
      assert.ok(error instanceof RuntimeConfigurationError);
      assert.deepEqual(error.issues.map((issue) => issue.code), ['missing_turso_database_url']);
      assert.equal(error.issues[0]?.env, 'TURSO_DATABASE_URL');
      return true;
    },
  );

  assert.throws(
    () => createContentDatabase({ env }),
    /TURSO_DATABASE_URL/,
  );
});

test('local runtime accepts the file database fallback without production errors', () => {
  const env = {
    NODE_ENV: 'development',
  };

  assert.doesNotThrow(() => assertRuntimeConfig({ env }));
  assert.deepEqual(collectRuntimeConfigIssues(env), []);
});

test('runtime config reports structured media and admin bootstrap issues', () => {
  const env = {
    NODE_ENV: 'production',
    TURSO_DATABASE_URL: 'libsql://database.example',
    CORVINE_MEDIA_STORAGE: 's3',
    CORVINE_ADMIN_EMAIL: 'admin@corvine.app',
  };

  const issues = collectRuntimeConfigIssues(env);

  assert.deepEqual(
    issues.map((issue) => ({
      code: issue.code,
      scope: issue.scope,
      env: issue.env,
    })),
    [
      {
        code: 'missing_admin_bootstrap_secret',
        scope: 'admin',
        env: 'CORVINE_ADMIN_PASSWORD',
      },
      {
        code: 'missing_s3_storage_env',
        scope: 'media',
        env: 'CORVINE_S3_ENDPOINT',
      },
      {
        code: 'missing_s3_storage_env',
        scope: 'media',
        env: 'CORVINE_S3_BUCKET',
      },
      {
        code: 'missing_s3_storage_env',
        scope: 'media',
        env: 'CORVINE_S3_ACCESS_KEY_ID',
      },
      {
        code: 'missing_s3_storage_env',
        scope: 'media',
        env: 'CORVINE_S3_SECRET_ACCESS_KEY',
      },
    ],
  );
});

test('production runtime never auto-seeds example content', () => {
  assert.equal(shouldAutoSeedContent({ NODE_ENV: 'production' }), false);
  assert.equal(shouldAutoSeedContent({ NODE_ENV: 'development' }), true);
});
