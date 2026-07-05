import test from 'node:test';
import assert from 'node:assert/strict';
import { createContentDatabase, migrateContentDatabase } from '../../../lib/db/client.ts';
import { createAdminAuth } from '../../../lib/auth/admin-auth.ts';
import { setAdminSessionCookie } from '../../../lib/auth/cookies.ts';
import { GET, POST } from './settings.ts';

const origin = 'http://localhost:4321';
const endpointUrl = `${origin}/api/admin/settings`;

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

function createContext({
  method = 'GET',
  body,
  cookies,
  database,
}: {
  method?: string;
  body?: unknown;
  cookies: MockCookies;
  database: unknown;
}) {
  const headers = new Headers({ origin });
  const request = new Request(endpointUrl, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  return {
    request,
    cookies,
    locals: { database },
    site: new URL(origin),
    url: new URL(endpointUrl),
  };
}

async function createAdminApiFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  const auth = createAdminAuth(database);
  await auth.bootstrapAdmin({ email: 'admin@corvine.test', password: 'correct-horse' });
  const login = await auth.login({ email: 'admin@corvine.test', password: 'correct-horse' });
  if (!login) {
    throw new Error('admin login failed');
  }

  const cookies = createMockCookies();
  setAdminSessionCookie(cookies as unknown as Parameters<typeof setAdminSessionCookie>[0], login);

  return { database, cookies, login };
}

test('admin settings API rejects anonymous GET with 401', async () => {
  const { database } = await createAdminApiFixture();
  const cookies = createMockCookies();
  const context = createContext({ cookies, database });

  const response = await GET(context as never);

  assert.equal(response.status, 401);
});

test('admin settings API returns canonical defaults for authenticated GET', async () => {
  const { cookies, database } = await createAdminApiFixture();
  const context = createContext({ cookies, database });

  const response = await GET(context as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.siteName, 'Corvine');
});

test('admin settings API persists updates and reflects them on GET', async () => {
  const { cookies, database } = await createAdminApiFixture();
  const payload = {
    siteName: 'Field Notes',
    siteDescription: 'A quiet archive.',
    theme: { mode: 'dark', accentColor: '#225577' },
    observability: { rumEnabled: true },
  };

  const postContext = createContext({ method: 'POST', body: payload, cookies, database });
  const postResponse = await POST(postContext as never);
  const postBody = await postResponse.json();

  assert.equal(postResponse.status, 200);
  assert.equal(postBody.theme.accentColor, '#225577');

  const getContext = createContext({ cookies, database });
  const getResponse = await GET(getContext as never);
  const getBody = await getResponse.json();

  assert.equal(getBody.theme.accentColor, '#225577');
  assert.equal(getBody.siteName, 'Field Notes');
});

test('admin settings API rejects invalid updates with 400', async () => {
  const { cookies, database } = await createAdminApiFixture();
  const context = createContext({
    method: 'POST',
    body: { siteName: '', theme: { mode: 'sepia', accentColor: 'blue' } },
    cookies,
    database,
  });

  const response = await POST(context as never);

  assert.equal(response.status, 400);
});
