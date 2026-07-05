import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContentDatabase, migrateContentDatabase } from '../db/client.ts';
import { resetContentDatabaseForTesting } from '../db/runtime.ts';
import { createAdminAuth } from '../auth/admin-auth.ts';
import { adminSessionCookieName, setAdminSessionCookie } from '../auth/cookies.ts';
import { GET, PATCH } from '../../pages/api/admin/settings.ts';

const settingsEndpoint = 'http://localhost/api/admin/settings';

interface MockCookies {
  values: Record<string, string>;
  get(name: string): { value: string } | undefined;
  set(name: string, value: string): void;
  delete(name: string): void;
}

function createMockCookies(values: Record<string, string> = {}): MockCookies {
  return {
    values,
    get(name) {
      return name in values ? { value: values[name] } : undefined;
    },
    set(name, value) {
      values[name] = value;
    },
    delete(name) {
      delete values[name];
    },
  };
}

interface SettingsApiFixture {
  databaseUrl: string;
  temporaryDirectory: string;
  cookies: MockCookies;
}

async function createSettingsApiFixture(): Promise<SettingsApiFixture> {
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'corvine-settings-'));
  const databaseUrl = `file:${temporaryDirectory}/content.sqlite`;

  process.env.TURSO_DATABASE_URL = databaseUrl;
  delete process.env.TURSO_AUTH_TOKEN;
  resetContentDatabaseForTesting();

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);

  const auth = createAdminAuth(database);
  await auth.bootstrapAdmin({ email: 'admin@corvine.test', password: 'correct-horse' });
  const login = await auth.login({ email: 'admin@corvine.test', password: 'correct-horse' });

  if (!login) {
    throw new Error('admin login failed');
  }

  const cookies = createMockCookies();
  setAdminSessionCookie(cookies as unknown as Parameters<typeof setAdminSessionCookie>[0], login);

  return { databaseUrl, temporaryDirectory, cookies };
}

async function withFixture<T>(
  fn: (fixture: SettingsApiFixture) => Promise<T>,
): Promise<T> {
  const fixture = await createSettingsApiFixture();
  try {
    return await fn(fixture);
  } finally {
    await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    delete process.env.TURSO_DATABASE_URL;
    delete process.env.TURSO_AUTH_TOKEN;
    resetContentDatabaseForTesting();
  }
}

test('settings API GET rejects unauthenticated requests with 401', async () => {
  await withFixture(async ({ cookies: authenticatedCookies }) => {
    const anonymousCookies = createMockCookies();
    void authenticatedCookies;

    const response = await GET({
      cookies: anonymousCookies as never,
    } as never);

    assert.equal(response.status, 401);
  });
});

test('settings API PATCH rejects cross-origin requests with 403', async () => {
  await withFixture(async ({ cookies }) => {
    const response = await PATCH({
      cookies: cookies as never,
      request: new Request(settingsEndpoint, {
        method: 'PATCH',
        headers: { origin: 'http://evil.test' },
        body: JSON.stringify({ siteName: 'Hijacked' }),
      }),
    } as never);

    assert.equal(response.status, 403);
  });
});

test('settings API PATCH persists canonical settings and reflects them on GET', async () => {
  await withFixture(async ({ cookies }) => {
    const payload = {
      siteName: 'Field Notes',
      siteDescription: 'A quiet archive.',
      theme: { mode: 'dark', accentColor: '#225577' },
      observability: { rumEnabled: true },
    };

    const patchResponse = await PATCH({
      cookies: cookies as never,
      request: new Request(settingsEndpoint, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    } as never);

    assert.equal(patchResponse.status, 200);
    const patchBody = await patchResponse.json();
    assert.equal(patchBody.settings.theme.accentColor, '#225577');
    assert.equal(patchBody.diagnostics.status, 'ok');

    const getResponse = await GET({
      cookies: cookies as never,
    } as never);

    assert.equal(getResponse.status, 200);
    const getBody = await getResponse.json();
    assert.equal(getBody.settings.siteName, 'Field Notes');
    assert.equal(getBody.settings.theme.accentColor, '#225577');
  });
});

test('settings API PATCH reports validation errors with field order', async () => {
  await withFixture(async ({ cookies }) => {
    const response = await PATCH({
      cookies: cookies as never,
      request: new Request(settingsEndpoint, {
        method: 'PATCH',
        body: JSON.stringify({
          siteName: '',
          theme: { mode: 'blue', accentColor: 'red' },
        }),
      }),
    } as never);

    assert.equal(response.status, 400);
    const body = await response.json();
    assert.deepEqual(
      body.issues.map((issue: { field: string }) => issue.field),
      ['siteName', 'theme.mode', 'theme.accentColor'],
    );
  });
});

test('settings API GET returns canonical defaults for authenticated requests', async () => {
  await withFixture(async ({ cookies }) => {
    const response = await GET({
      cookies: cookies as never,
    } as never);

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.settings.siteName, 'Corvine');
    assert.equal(body.diagnostics.status, 'ok');
  });
});
