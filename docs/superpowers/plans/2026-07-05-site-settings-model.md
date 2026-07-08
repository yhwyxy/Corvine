# Site Settings Model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 `/admin/settings/` 从 runtime diagnostics 入口升级为持久化、可编辑、可校验的站点设置模型，并把主题设置校验内化为 canonicalize/validate/diagnostics。

**Architecture:** 新增 `site_settings` key-value JSON 表，service 层提供 `canonicalizeSiteSettings`、`validateSiteSettings`、`diagnoseSiteSettings` 和持久化读写。Admin API `GET/PATCH /api/admin/settings` 管理设置；React SPA shell 将 `/admin/settings/` 从 `operations` payload 改为独立 `settings` payload，并渲染 `AdminSettingsPanel`。

**Tech Stack:** Drizzle sqlite schema, Astro API routes, React 19, TypeScript, existing admin auth/request guard, existing `node:test`, no new dependency.

## Global Constraints

- 设计来源：`docs/design.md` 3 的技术边界表要求“主题设置校验”抽象成 settings canonicalize/validate/diagnostics。
- 设计来源：`docs/design.md` 11.4 将“站点设置”列为后台管理能力。
- 不做多用户站点配置、不做完整主题设计器、不迁移公开页面所有 copy；第一版只持久化站点名称、描述、主题模式、accent color 和 RUM 开关。
- `PATCH /api/admin/settings` 必须使用 `requireSameOriginRequest`。
- 所有 settings admin API 响应必须 `private, no-store`。

---

## File Structure

- Modify `src/lib/db/schema.ts`
  - Add `siteSettings` table.
- Modify `src/lib/db/client.ts`
  - Add migration SQL for `site_settings`.
- Create `src/lib/settings/site-settings.ts`
  - Settings types, canonicalize, validate, diagnostics, service.
- Create `src/lib/settings/site-settings.test.ts`
  - Canonicalization, validation, persistence tests.
- Create `src/pages/api/admin/settings.ts`
  - `GET/PATCH /api/admin/settings`.
- Create `src/lib/settings/admin-settings-api.test.ts`
  - Auth, same-origin, validation tests.
- Create `src/components/admin/AdminSettingsPanel.tsx`
  - Settings editor panel.
- Modify `src/lib/admin/admin-shell.ts`
  - Change `/admin/settings/` dataKind from `operations` to `settings`.
- Modify `src/lib/admin/admin-shell-loader.ts`
  - Add settings payload.
- Modify `src/components/admin/AdminAppShell.tsx`
  - Render settings panel.
- Modify `src/styles/admin.css`
  - Settings styles.
- Modify `docs/implementation-status.md`
- Modify `src/lib/operations/implementation-status.test.ts`

---

### Task 1: Settings Schema and Service

**Files:**
- Modify: `src/lib/db/schema.ts`
- Modify: `src/lib/db/client.ts`
- Create: `src/lib/settings/site-settings.ts`
- Create: `src/lib/settings/site-settings.test.ts`

**Interfaces:**
- Produces:
  - `interface SiteSettings`
  - `function canonicalizeSiteSettings(input: unknown): SiteSettings`
  - `function validateSiteSettings(settings: SiteSettings): SettingsIssue[]`
  - `function diagnoseSiteSettings(settings: SiteSettings): SettingsDiagnostics`
  - `function createSiteSettingsService(database: ContentDatabase)`

- [ ] **Step 1: Write failing tests**

Create `src/lib/settings/site-settings.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { createContentDatabase, migrateContentDatabase } from '../db/client.ts';
import {
  canonicalizeSiteSettings,
  createSiteSettingsService,
  diagnoseSiteSettings,
  validateSiteSettings,
} from './site-settings.ts';

async function createSettingsFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  return database;
}

test('site settings canonicalize unknown input into stable defaults', () => {
  assert.deepEqual(canonicalizeSiteSettings({}), {
    siteName: 'Corvine',
    siteDescription: 'Corvine keeps public reading light and private drafting separate.',
    theme: {
      mode: 'system',
      accentColor: '#3f6f5f',
    },
    observability: {
      rumEnabled: false,
    },
  });
});

test('site settings validate theme mode and accent color', () => {
  const settings = canonicalizeSiteSettings({
    siteName: '',
    siteDescription: 'x'.repeat(181),
    theme: { mode: 'sepia', accentColor: 'blue' },
    observability: { rumEnabled: true },
  });

  assert.deepEqual(validateSiteSettings(settings), [
    { field: 'siteName', message: 'Site name is required' },
    { field: 'siteDescription', message: 'Site description must be 180 characters or fewer' },
    { field: 'theme.mode', message: 'Theme mode must be system, light, or dark' },
    { field: 'theme.accentColor', message: 'Accent color must be a 6-digit hex color' },
  ]);
});

test('site settings service persists canonical settings', async () => {
  const database = await createSettingsFixture();
  const service = createSiteSettingsService(database, {
    now: () => new Date('2026-07-05T13:00:00.000Z'),
  });

  const saved = await service.updateSettings({
    siteName: 'Field Notes',
    siteDescription: 'A quiet archive.',
    theme: { mode: 'dark', accentColor: '#225577' },
    observability: { rumEnabled: true },
  });

  assert.deepEqual(saved, {
    siteName: 'Field Notes',
    siteDescription: 'A quiet archive.',
    theme: { mode: 'dark', accentColor: '#225577' },
    observability: { rumEnabled: true },
  });
  assert.deepEqual(await service.getSettings(), saved);
  assert.deepEqual(diagnoseSiteSettings(saved), { status: 'ok', issues: [] });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```bash
npm test -- src/lib/settings/site-settings.test.ts
```

Expected: FAIL because `src/lib/settings/site-settings.ts` and `site_settings` schema do not exist.

- [ ] **Step 3: Add schema and migration**

In `src/lib/db/schema.ts`, add:

```ts
export const siteSettings = sqliteTable('site_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});
```

In `src/lib/db/client.ts` migration batch, add before `users`:

```sql
CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
)
```

- [ ] **Step 4: Implement service**

Create `src/lib/settings/site-settings.ts`:

```ts
import { eq } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';

export type ThemeMode = 'system' | 'light' | 'dark';

export interface SiteSettings {
  siteName: string;
  siteDescription: string;
  theme: {
    mode: ThemeMode | string;
    accentColor: string;
  };
  observability: {
    rumEnabled: boolean;
  };
}

export interface SettingsIssue {
  field: string;
  message: string;
}

export interface SettingsDiagnostics {
  status: 'ok' | 'error';
  issues: SettingsIssue[];
}

export interface SiteSettingsServiceOptions {
  now?: () => Date;
}

export const defaultSiteSettings: SiteSettings = {
  siteName: 'Corvine',
  siteDescription: 'Corvine keeps public reading light and private drafting separate.',
  theme: {
    mode: 'system',
    accentColor: '#3f6f5f',
  },
  observability: {
    rumEnabled: false,
  },
};

const settingsKey = 'site';

export function canonicalizeSiteSettings(input: unknown): SiteSettings {
  const record = isRecord(input) ? input : {};
  const theme = isRecord(record.theme) ? record.theme : {};
  const observability = isRecord(record.observability) ? record.observability : {};

  return {
    siteName: readString(record.siteName, defaultSiteSettings.siteName).trim(),
    siteDescription: readString(record.siteDescription, defaultSiteSettings.siteDescription).trim(),
    theme: {
      mode: readString(theme.mode, defaultSiteSettings.theme.mode),
      accentColor: readString(theme.accentColor, defaultSiteSettings.theme.accentColor).trim(),
    },
    observability: {
      rumEnabled: typeof observability.rumEnabled === 'boolean'
        ? observability.rumEnabled
        : defaultSiteSettings.observability.rumEnabled,
    },
  };
}

export function validateSiteSettings(settings: SiteSettings): SettingsIssue[] {
  const issues: SettingsIssue[] = [];

  if (!settings.siteName) {
    issues.push({ field: 'siteName', message: 'Site name is required' });
  }

  if (settings.siteDescription.length > 180) {
    issues.push({
      field: 'siteDescription',
      message: 'Site description must be 180 characters or fewer',
    });
  }

  if (!['system', 'light', 'dark'].includes(settings.theme.mode)) {
    issues.push({ field: 'theme.mode', message: 'Theme mode must be system, light, or dark' });
  }

  if (!/^#[0-9a-fA-F]{6}$/.test(settings.theme.accentColor)) {
    issues.push({
      field: 'theme.accentColor',
      message: 'Accent color must be a 6-digit hex color',
    });
  }

  return issues;
}

export function diagnoseSiteSettings(settings: SiteSettings): SettingsDiagnostics {
  const issues = validateSiteSettings(settings);
  return { status: issues.length === 0 ? 'ok' : 'error', issues };
}

export function createSiteSettingsService(
  database: ContentDatabase,
  options: SiteSettingsServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());

  return {
    async getSettings(): Promise<SiteSettings> {
      const row = await database.db.query.siteSettings.findFirst({
        where: eq(schema.siteSettings.key, settingsKey),
      });

      return canonicalizeSiteSettings(row ? JSON.parse(row.valueJson) : defaultSiteSettings);
    },
    async updateSettings(input: unknown): Promise<SiteSettings> {
      const settings = canonicalizeSiteSettings(input);
      const issues = validateSiteSettings(settings);

      if (issues.length > 0) {
        throw new SiteSettingsValidationError(issues);
      }

      await database.db
        .insert(schema.siteSettings)
        .values({
          key: settingsKey,
          valueJson: JSON.stringify(settings),
          updatedAt: now().toISOString(),
        })
        .onConflictDoUpdate({
          target: schema.siteSettings.key,
          set: {
            valueJson: JSON.stringify(settings),
            updatedAt: now().toISOString(),
          },
        });

      return settings;
    },
  };
}

export class SiteSettingsValidationError extends Error {
  constructor(readonly issues: SettingsIssue[]) {
    super('Site settings are invalid');
    this.name = 'SiteSettingsValidationError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}
```

- [ ] **Step 5: Run tests**

Run:

```bash
npm test -- src/lib/settings/site-settings.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/db/schema.ts src/lib/db/client.ts src/lib/settings/site-settings.ts src/lib/settings/site-settings.test.ts
git commit -m "feat: add persistent site settings model"
```

---

### Task 2: Admin Settings API

**Files:**
- Create: `src/pages/api/admin/settings.ts`
- Create: `src/lib/settings/admin-settings-api.test.ts`

- [ ] **Step 1: Write failing API test**

Create `src/lib/settings/admin-settings-api.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdminAuth } from '../auth/admin-auth.ts';
import { adminSessionCookieName } from '../auth/cookies.ts';
import { createContentDatabase, migrateContentDatabase } from '../db/client.ts';

function cookiesWithSession(token?: string) {
  return {
    get(name: string) {
      return token && name === adminSessionCookieName ? { value: token } : undefined;
    },
  };
}

async function createSettingsApiFixture() {
  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-settings-api-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);
  const auth = createAdminAuth(database);
  await auth.bootstrapAdmin({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  const login = await auth.login({
    email: 'admin@corvine.app',
    password: 'correct horse battery staple',
  });
  assert.ok(login);

  return { token: login.token };
}

test('admin settings API requires admin session', async () => {
  const route = await import('../../pages/api/admin/settings.ts');
  const response = await route.GET({
    cookies: cookiesWithSession(),
    request: new Request('http://localhost/api/admin/settings'),
  } as never);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
});

test('admin settings API reads and updates settings with validation', async () => {
  const fixture = await createSettingsApiFixture();
  const route = await import('../../pages/api/admin/settings.ts');

  const getResponse = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/settings'),
  } as never);
  const patchResponse = await route.PATCH({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        siteName: 'Field Notes',
        siteDescription: 'A quiet archive.',
        theme: { mode: 'dark', accentColor: '#225577' },
        observability: { rumEnabled: true },
      }),
    }),
  } as never);
  const invalidResponse = await route.PATCH({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        siteName: '',
        siteDescription: 'ok',
        theme: { mode: 'blue', accentColor: 'red' },
        observability: { rumEnabled: false },
      }),
    }),
  } as never);

  assert.equal(getResponse.status, 200);
  assert.equal(patchResponse.status, 200);
  assert.deepEqual((await patchResponse.json()).settings.siteName, 'Field Notes');
  assert.equal(invalidResponse.status, 400);
  assert.deepEqual((await invalidResponse.json()).issues.map((issue: { field: string }) => issue.field), [
    'siteName',
    'theme.mode',
    'theme.accentColor',
  ]);
});

test('admin settings API rejects cross-site writes', async () => {
  const fixture = await createSettingsApiFixture();
  const route = await import('../../pages/api/admin/settings.ts');
  const response = await route.PATCH({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/settings', {
      method: 'PATCH',
      headers: { Origin: 'http://evil.test' },
      body: JSON.stringify({}),
    }),
  } as never);

  assert.equal(response.status, 403);
});
```

- [ ] **Step 2: Implement API route**

Create `src/pages/api/admin/settings.ts`:

```ts
import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../lib/auth/request-guard.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../lib/http/cache.ts';
import {
  createSiteSettingsService,
  diagnoseSiteSettings,
  SiteSettingsValidationError,
} from '../../../lib/settings/site-settings.ts';

export const GET: APIRoute = async ({ cookies }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const settings = await createSiteSettingsService(await getContentDatabase()).getSettings();

  return Response.json({
    settings,
    diagnostics: diagnoseSiteSettings(settings),
  }, { headers: privateCacheHeaders() });
};

export const PATCH: APIRoute = async ({ cookies, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const input = await request.json().catch(() => ({}));

  try {
    const settings = await createSiteSettingsService(await getContentDatabase()).updateSettings(input);
    return Response.json({
      settings,
      diagnostics: diagnoseSiteSettings(settings),
    }, { headers: privateCacheHeaders() });
  } catch (error) {
    if (error instanceof SiteSettingsValidationError) {
      return Response.json({
        error: error.message,
        issues: error.issues,
      }, {
        status: 400,
        headers: privateCacheHeaders(),
      });
    }

    throw error;
  }
};
```

- [ ] **Step 3: Run API tests**

Run:

```bash
npm test -- src/lib/settings/admin-settings-api.test.ts
```

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/pages/api/admin/settings.ts src/lib/settings/admin-settings-api.test.ts
git commit -m "feat: add admin settings api"
```

---

### Task 3: Settings SPA Payload and Panel

**Files:**
- Create: `src/components/admin/AdminSettingsPanel.tsx`
- Modify: `src/lib/admin/admin-shell.ts`
- Modify: `src/lib/admin/admin-shell.test.ts`
- Modify: `src/lib/admin/admin-shell-loader.ts`
- Modify: `src/lib/admin/admin-shell-loader.test.ts`
- Modify: `src/components/admin/AdminAppShell.tsx`
- Modify: `src/styles/admin.css`

- [ ] **Step 1: Update shell route model tests**

In `src/lib/admin/admin-shell.test.ts`, change the `/admin/settings/` expected `dataKind` from `operations` to `settings` and `operationKey` to `undefined`.

Also update the nav expectation:

```ts
{ key: 'settings', href: '/admin/settings/', group: 'operations', dataKind: 'settings' },
```

- [ ] **Step 2: Update shell route model**

In `src/lib/admin/admin-shell.ts`:

- Add `'settings'` to `AdminShellDataKind`.
- Remove `settings` from `operationRoutes`.
- Change the nav item dataKind to `settings`.
- Add a dedicated match before the operations branch:

```ts
if (section === 'settings' && segments.length === 2) {
  return createMatch({
    key: 'settings',
    dataKind: 'settings',
    pathname: normalized,
    canonicalPath: '/admin/settings/',
    title: '站点设置',
  });
}
```

- [ ] **Step 3: Update shell loader**

In `src/lib/admin/admin-shell-loader.ts`, add imports:

```ts
import type { AdminSettingsPanelProps } from '../../components/admin/AdminSettingsPanel.tsx';
import { createSiteSettingsService, diagnoseSiteSettings } from '../settings/site-settings.ts';
```

Add payload variant:

```ts
| { kind: 'settings'; props: AdminSettingsPanelProps }
```

Add dependency:

```ts
getSiteSettings(): Promise<AdminSettingsPanelProps['initialSettings']>;
```

Add branch before operations:

```ts
if (route.dataKind === 'settings') {
  const settings = await dependencies.getSiteSettings();

  return {
    model,
    payload: {
      kind: 'settings',
      props: {
        initialSettings: settings,
        diagnostics: diagnoseSiteSettings(settings),
        endpoint: '/api/admin/settings',
      },
    },
  };
}
```

Add runtime dependency:

```ts
async getSiteSettings() {
  return createSiteSettingsService(await getContentDatabase()).getSettings();
},
```

- [ ] **Step 4: Create settings panel**

Create `src/components/admin/AdminSettingsPanel.tsx`:

```tsx
import * as React from 'react';
import type { SettingsDiagnostics, SiteSettings } from '../../lib/settings/site-settings.ts';

export interface AdminSettingsPanelProps {
  initialSettings: SiteSettings;
  diagnostics: SettingsDiagnostics;
  endpoint: string;
}

export default function AdminSettingsPanel({
  initialSettings,
  diagnostics: initialDiagnostics,
  endpoint,
}: AdminSettingsPanelProps) {
  const [settings, setSettings] = React.useState(initialSettings);
  const [diagnostics, setDiagnostics] = React.useState(initialDiagnostics);
  const [status, setStatus] = React.useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = React.useState('');

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus('saving');
    setError('');

    const response = await fetch(endpoint, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(settings),
    });
    const body = await response.json().catch(() => ({}));

    if (!response.ok) {
      setStatus('error');
      setError(typeof body.error === 'string' ? body.error : 'Settings could not be saved');
      if (Array.isArray(body.issues)) {
        setDiagnostics({ status: 'error', issues: body.issues });
      }
      return;
    }

    setSettings(body.settings);
    setDiagnostics(body.diagnostics);
    setStatus('saved');
  }

  return (
    <section className="admin-settings">
      <header className="admin-settings__header">
        <p className="admin-settings__eyebrow">Admin</p>
        <h1 className="admin-settings__title">站点设置</h1>
      </header>
      <form className="admin-settings__form" onSubmit={save}>
        <label className="admin-settings__field">
          <span>站点名称</span>
          <input value={settings.siteName} onChange={(event) => setSettings({ ...settings, siteName: event.currentTarget.value })} />
        </label>
        <label className="admin-settings__field">
          <span>站点描述</span>
          <textarea value={settings.siteDescription} onChange={(event) => setSettings({ ...settings, siteDescription: event.currentTarget.value })} />
        </label>
        <label className="admin-settings__field">
          <span>主题模式</span>
          <select value={settings.theme.mode} onChange={(event) => setSettings({ ...settings, theme: { ...settings.theme, mode: event.currentTarget.value } })}>
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
        <label className="admin-settings__field">
          <span>强调色</span>
          <input value={settings.theme.accentColor} onChange={(event) => setSettings({ ...settings, theme: { ...settings.theme, accentColor: event.currentTarget.value } })} />
        </label>
        <label className="admin-settings__check">
          <input
            type="checkbox"
            checked={settings.observability.rumEnabled}
            onChange={(event) => setSettings({ ...settings, observability: { rumEnabled: event.currentTarget.checked } })}
          />
          <span>启用 RUM 采集开关记录</span>
        </label>
        <button className="admin-settings__button" type="submit" disabled={status === 'saving'}>保存设置</button>
      </form>
      {status === 'saved' && <p className="admin-settings__status">已保存</p>}
      {status === 'error' && <p className="admin-settings__status">{error}</p>}
      {diagnostics.issues.length > 0 && (
        <ul className="admin-settings__issues">
          {diagnostics.issues.map((issue) => (
            <li key={`${issue.field}:${issue.message}`}>{issue.field}: {issue.message}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
```

- [ ] **Step 5: Wire app shell and styles**

In `src/components/admin/AdminAppShell.tsx`, lazy import and render:

```ts
const AdminSettingsPanel = React.lazy(() => import('./AdminSettingsPanel.tsx'));
```

```tsx
if (payload.kind === 'settings') {
  return <AdminSettingsPanel {...payload.props} />;
}
```

Append to `src/styles/admin.css`:

```css
.admin-settings {
  display: grid;
  gap: 1rem;
  max-width: 56rem;
}

.admin-settings__header,
.admin-settings__form,
.admin-settings__issues {
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  background: var(--color-surface);
  padding: 1rem;
}

.admin-settings__eyebrow,
.admin-settings__status,
.admin-settings__issues {
  color: var(--color-text-muted);
  font-size: 0.8125rem;
}

.admin-settings__title {
  margin: 0;
  color: var(--color-text);
  font-size: 1.5rem;
  line-height: 1.3;
}

.admin-settings__form {
  display: grid;
  gap: 0.85rem;
}

.admin-settings__field {
  display: grid;
  gap: 0.35rem;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.admin-settings__field input,
.admin-settings__field textarea,
.admin-settings__field select {
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-surface-raised);
  padding: 0.5rem 0.6rem;
  color: var(--color-text);
  font: inherit;
}

.admin-settings__field textarea {
  min-height: 5rem;
  resize: vertical;
}

.admin-settings__check {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.admin-settings__button {
  width: fit-content;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-primary);
  padding: 0.5rem 0.8rem;
  color: var(--color-on-primary);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}

.admin-settings__issues {
  margin: 0;
  padding-left: 2rem;
}
```

- [ ] **Step 6: Run checks**

Run:

```bash
npm test -- src/lib/admin/admin-shell.test.ts src/lib/admin/admin-shell-loader.test.ts src/lib/settings/site-settings.test.ts src/lib/settings/admin-settings-api.test.ts
npm run check
npm run build
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/components/admin/AdminSettingsPanel.tsx src/components/admin/AdminAppShell.tsx src/lib/admin/admin-shell.ts src/lib/admin/admin-shell.test.ts src/lib/admin/admin-shell-loader.ts src/lib/admin/admin-shell-loader.test.ts src/styles/admin.css
git commit -m "feat: add admin site settings panel"
```

---

### Task 4: Status Documentation and Verification

**Files:**
- Modify: `docs/implementation-status.md`
- Modify: `src/lib/operations/implementation-status.test.ts`

- [ ] **Step 1: Add status test**

Add:

```ts
test('implementation status records persistent site settings', () => {
  const status = readFileSync('docs/implementation-status.md', 'utf8');

  assert.match(status, /Persistent site settings/i);
  assert.match(status, /canonicalizeSiteSettings/);
  assert.match(status, /validateSiteSettings/);
});
```

- [ ] **Step 2: Update docs**

Add an Implemented bullet:

```md
- Persistent site settings：后台 `/admin/settings/` 已从 runtime diagnostics 入口升级为持久化 settings 模型，提供 `canonicalizeSiteSettings` / `validateSiteSettings` / diagnostics，并通过 `/api/admin/settings` 管理站点名称、描述、主题模式、强调色和 RUM 开关记录。
```

- [ ] **Step 3: Full verification**

Run:

```bash
npm test
npm run check
npm run build
npm run performance:budget
```

Expected: all commands exit `0`.

- [ ] **Step 4: Commit**

```bash
git add docs/implementation-status.md src/lib/operations/implementation-status.test.ts
git commit -m "docs: record persistent site settings"
```

---

## Self-Review

**Spec coverage:** Covers design requirements for `settings canonicalize/validate/diagnostics` and the admin “站点设置” capability.

**Intentional limits:** Does not wire every public layout string to settings yet. It establishes the canonical persistent model and admin edit path first.

**Risk controls:** Tests cover validation, persistence, auth, same-origin writes, and shell route separation from generic operations.
