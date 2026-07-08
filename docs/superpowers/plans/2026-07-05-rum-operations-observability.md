# RUM Operations Observability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将已落库的 RUM 指标从 service 级能力升级为后台可查看的运维观测能力，提供 admin API、健康分级、退化提示和 SPA dashboard。

**Architecture:** 保持公开 `/api/rum` 采集不变。新增纯运维模型 `rum-operations.ts`，基于现有 `createRumService().aggregateMetrics()` 计算 Web Vitals 状态；新增 admin-only `/api/admin/performance/rum`；在 React admin shell 增加 `/admin/performance/` route 和 `AdminRumPanel`。

**Tech Stack:** Existing RUM service, Astro API routes, React 19, TypeScript, existing `node:test`, no new dependency.

## Global Constraints

- 当前 `docs/implementation-status.md` 将 RUM dashboard/告警列为 Foundation Only；本计划将其推进到基础运维产品能力。
- 不引入外部图表库；第一版使用表格、状态徽标和简洁列表。
- 不改变匿名采集 payload，不保存 IP、user agent、cookie、session、actor 或 referrer。
- Admin RUM API 必须要求 admin session，响应 `private, no-store`。
- “告警”第一版为后台健康分级和 warning/critical 列表，不发送邮件/Slack/Webhook。

---

## File Structure

- Create `src/lib/performance/rum-operations.ts`
  - Thresholds, status classification, operations model.
- Create `src/lib/performance/rum-operations.test.ts`
  - Health classification tests.
- Create `src/pages/api/admin/performance/rum.ts`
  - Admin RUM summary endpoint.
- Create `src/lib/performance/rum-admin-api.test.ts`
  - Auth and response shape tests.
- Create `src/components/admin/AdminRumPanel.tsx`
  - Dashboard panel.
- Modify `src/lib/admin/admin-shell.ts`
  - Add `/admin/performance/`.
- Modify `src/lib/admin/admin-shell-loader.ts`
  - Add `rum` payload.
- Modify `src/components/admin/AdminAppShell.tsx`
  - Render RUM panel.
- Modify `src/styles/admin.css`
  - Dashboard styles.
- Modify `docs/implementation-status.md`
- Modify `src/lib/operations/implementation-status.test.ts`

---

### Task 1: RUM Operations Model

**Files:**
- Create: `src/lib/performance/rum-operations.ts`
- Create: `src/lib/performance/rum-operations.test.ts`

**Interfaces:**
- Produces:
  - `type RumHealth = 'ok' | 'warning' | 'critical'`
  - `function classifyRumMetric(name, averageValue): RumHealth`
  - `function createRumOperationsModel(input): RumOperationsModel`

- [ ] **Step 1: Write failing tests**

Create `src/lib/performance/rum-operations.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyRumMetric, createRumOperationsModel } from './rum-operations.ts';

test('rum operations classify core web vitals by average value', () => {
  assert.equal(classifyRumMetric('LCP', 2200), 'ok');
  assert.equal(classifyRumMetric('LCP', 3200), 'warning');
  assert.equal(classifyRumMetric('LCP', 4200), 'critical');
  assert.equal(classifyRumMetric('INP', 180), 'ok');
  assert.equal(classifyRumMetric('INP', 350), 'warning');
  assert.equal(classifyRumMetric('CLS', 0.31), 'critical');
});

test('rum operations model creates dashboard alerts from aggregate metrics', () => {
  const model = createRumOperationsModel({
    aggregate: {
      from: '2026-07-05T00:00:00.000Z',
      to: '2026-07-06T00:00:00.000Z',
      path: undefined,
      totalCount: 4,
      metrics: [
        { name: 'CLS', count: 2, averageValue: 0.08 },
        { name: 'INP', count: 1, averageValue: 520 },
        { name: 'LCP', count: 1, averageValue: 3100 },
      ],
    },
  });

  assert.equal(model.status, 'critical');
  assert.deepEqual(model.alerts, [
    {
      level: 'critical',
      metric: 'INP',
      message: 'INP average 520.00 is above the critical threshold',
    },
    {
      level: 'warning',
      metric: 'LCP',
      message: 'LCP average 3100.00 is above the warning threshold',
    },
  ]);
});
```

- [ ] **Step 2: Implement model**

Create `src/lib/performance/rum-operations.ts`:

```ts
import type { AggregateRumMetricsResult } from './rum-service.ts';
import type { RumMetricName } from './rum.ts';

export type RumHealth = 'ok' | 'warning' | 'critical';

export interface RumOperationsAlert {
  level: Exclude<RumHealth, 'ok'>;
  metric: RumMetricName;
  message: string;
}

export interface RumOperationsMetric {
  name: RumMetricName;
  count: number;
  averageValue: number;
  health: RumHealth;
}

export interface RumOperationsModel {
  title: string;
  status: RumHealth;
  totalCount: number;
  filters: {
    from?: string;
    to?: string;
    path?: string;
  };
  metrics: RumOperationsMetric[];
  alerts: RumOperationsAlert[];
  endpoint: string;
}

const thresholds: Record<RumMetricName, { warning: number; critical: number }> = {
  CLS: { warning: 0.1, critical: 0.25 },
  FCP: { warning: 1800, critical: 3000 },
  INP: { warning: 200, critical: 500 },
  LCP: { warning: 2500, critical: 4000 },
  TTFB: { warning: 800, critical: 1800 },
};

export function classifyRumMetric(name: RumMetricName, averageValue: number): RumHealth {
  const threshold = thresholds[name];

  if (averageValue > threshold.critical) {
    return 'critical';
  }

  if (averageValue > threshold.warning) {
    return 'warning';
  }

  return 'ok';
}

export function createRumOperationsModel(input: {
  aggregate: AggregateRumMetricsResult;
}): RumOperationsModel {
  const metrics = input.aggregate.metrics.map((metric) => ({
    ...metric,
    health: classifyRumMetric(metric.name, metric.averageValue),
  }));
  const alerts = metrics
    .filter((metric): metric is RumOperationsMetric & { health: 'warning' | 'critical' } => metric.health !== 'ok')
    .sort((left, right) => severityScore(right.health) - severityScore(left.health) || left.name.localeCompare(right.name))
    .map((metric) => ({
      level: metric.health,
      metric: metric.name,
      message: `${metric.name} average ${metric.averageValue.toFixed(2)} is above the ${metric.health} threshold`,
    }));

  return {
    title: '性能观测',
    status: alerts[0]?.level ?? 'ok',
    totalCount: input.aggregate.totalCount,
    filters: {
      from: input.aggregate.from,
      to: input.aggregate.to,
      path: input.aggregate.path,
    },
    metrics,
    alerts,
    endpoint: '/api/admin/performance/rum',
  };
}

function severityScore(health: RumHealth): number {
  return health === 'critical' ? 2 : health === 'warning' ? 1 : 0;
}
```

- [ ] **Step 3: Run tests**

Run:

```bash
npm test -- src/lib/performance/rum-operations.test.ts
```

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/lib/performance/rum-operations.ts src/lib/performance/rum-operations.test.ts
git commit -m "feat: add rum operations model"
```

---

### Task 2: Admin RUM API

**Files:**
- Create: `src/pages/api/admin/performance/rum.ts`
- Create: `src/lib/performance/rum-admin-api.test.ts`

- [ ] **Step 1: Write failing API test**

Create `src/lib/performance/rum-admin-api.test.ts`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdminAuth } from '../auth/admin-auth.ts';
import { adminSessionCookieName } from '../auth/cookies.ts';
import { createContentDatabase, migrateContentDatabase } from '../db/client.ts';
import { createRumService } from './rum-service.ts';

function cookiesWithSession(token?: string) {
  return {
    get(name: string) {
      return token && name === adminSessionCookieName ? { value: token } : undefined;
    },
  };
}

async function createRumAdminFixture() {
  const dataDir = await mkdtemp(join(tmpdir(), 'corvine-rum-admin-'));
  const databaseUrl = `file:${join(dataDir, 'content.sqlite')}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  delete process.env.TURSO_AUTH_TOKEN;

  const database = createContentDatabase({ url: databaseUrl });
  await migrateContentDatabase(database);
  let rumId = 0;
  const rum = createRumService(database, {
    now: () => new Date('2026-07-05T12:00:00.000Z'),
    createId: () => {
      rumId += 1;
      return `rum-${rumId}`;
    },
  });
  await rum.recordMetric({ name: 'LCP', value: 3200, rating: 'needs-improvement', path: '/blog/a/', id: 'lcp-1' });
  await rum.recordMetric({ name: 'INP', value: 540, rating: 'poor', path: '/blog/a/', id: 'inp-1' });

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

test('admin rum API requires admin session', async () => {
  const route = await import('../../pages/api/admin/performance/rum.ts');
  const response = await route.GET({
    cookies: cookiesWithSession(),
    request: new Request('http://localhost/api/admin/performance/rum'),
  } as never);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
});

test('admin rum API returns operations model with alerts', async () => {
  const fixture = await createRumAdminFixture();
  const route = await import('../../pages/api/admin/performance/rum.ts');
  const response = await route.GET({
    cookies: cookiesWithSession(fixture.token),
    request: new Request('http://localhost/api/admin/performance/rum?path=/blog/a/'),
  } as never);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(body.model.status, 'critical');
  assert.equal(body.model.totalCount, 2);
  assert.deepEqual(body.model.alerts.map((alert: { metric: string }) => alert.metric), ['INP', 'LCP']);
});
```

- [ ] **Step 2: Implement API**

Create `src/pages/api/admin/performance/rum.ts`:

```ts
import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../../lib/auth/require-admin.ts';
import { getContentDatabase } from '../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../lib/http/cache.ts';
import { createRumOperationsModel } from '../../../../lib/performance/rum-operations.ts';
import { createRumService } from '../../../../lib/performance/rum-service.ts';

export const GET: APIRoute = async ({ cookies, request }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const url = new URL(request.url);
  const aggregate = await createRumService(await getContentDatabase()).aggregateMetrics({
    from: optionalIso(url.searchParams.get('from')),
    to: optionalIso(url.searchParams.get('to')),
    path: optionalPath(url.searchParams.get('path')),
  });

  return Response.json({
    model: createRumOperationsModel({ aggregate }),
  }, { headers: privateCacheHeaders() });
};

function optionalIso(value: string | null): string | undefined {
  return value && !Number.isNaN(Date.parse(value)) ? value : undefined;
}

function optionalPath(value: string | null): string | undefined {
  return value && value.startsWith('/') ? value : undefined;
}
```

- [ ] **Step 3: Run tests**

Run:

```bash
npm test -- src/lib/performance/rum-admin-api.test.ts
```

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/pages/api/admin/performance/rum.ts src/lib/performance/rum-admin-api.test.ts
git commit -m "feat: add admin rum operations api"
```

---

### Task 3: RUM Dashboard in Admin Shell

**Files:**
- Create: `src/components/admin/AdminRumPanel.tsx`
- Modify: `src/lib/admin/admin-shell.ts`
- Modify: `src/lib/admin/admin-shell.test.ts`
- Modify: `src/lib/admin/admin-shell-loader.ts`
- Modify: `src/lib/admin/admin-shell-loader.test.ts`
- Modify: `src/components/admin/AdminAppShell.tsx`
- Modify: `src/styles/admin.css`

- [ ] **Step 1: Add `/admin/performance/` route model**

In `src/lib/admin/admin-shell.ts`:

- Add `'performance'` to `AdminShellRouteKey`.
- Add `'rum'` to `AdminShellDataKind`.
- Add nav item:

```ts
{ key: 'performance', label: '性能', href: '/admin/performance/', group: 'operations', dataKind: 'rum' },
```

- Add match before operations:

```ts
if (section === 'performance' && segments.length === 2) {
  return createMatch({
    key: 'performance',
    dataKind: 'rum',
    pathname: normalized,
    canonicalPath: '/admin/performance/',
    title: '性能观测',
  });
}
```

Update `src/lib/admin/admin-shell.test.ts` to expect `/admin/performance/` and the nav item.

- [ ] **Step 2: Add shell loader payload**

In `src/lib/admin/admin-shell-loader.ts`, import:

```ts
import type { RumOperationsModel } from '../performance/rum-operations.ts';
import { createRumOperationsModel } from '../performance/rum-operations.ts';
import { createRumService } from '../performance/rum-service.ts';
```

Add payload:

```ts
| { kind: 'rum'; model: RumOperationsModel }
```

Add dependency:

```ts
getRumOperationsModel(): Promise<RumOperationsModel>;
```

Add branch:

```ts
if (route.dataKind === 'rum') {
  return {
    model,
    payload: {
      kind: 'rum',
      model: await dependencies.getRumOperationsModel(),
    },
  };
}
```

Add runtime dependency:

```ts
async getRumOperationsModel() {
  const aggregate = await createRumService(await getContentDatabase()).aggregateMetrics();
  return createRumOperationsModel({ aggregate });
},
```

Update `src/lib/admin/admin-shell-loader.test.ts` dependency factory and assert `/admin/performance/` only calls RUM loader.

- [ ] **Step 3: Create panel**

Create `src/components/admin/AdminRumPanel.tsx`:

```tsx
import * as React from 'react';
import type { RumOperationsModel } from '../../lib/performance/rum-operations.ts';

export default function AdminRumPanel({ initialModel }: { initialModel: RumOperationsModel }) {
  const [model, setModel] = React.useState(initialModel);
  const [path, setPath] = React.useState(model.filters.path ?? '');
  const [status, setStatus] = React.useState<'idle' | 'loading' | 'error'>('idle');

  async function refresh(event?: React.FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setStatus('loading');
    const url = new URL(model.endpoint, window.location.origin);
    if (path.trim()) {
      url.searchParams.set('path', path.trim());
    }
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    const body = await response.json().catch(() => undefined);

    if (!response.ok || !body?.model) {
      setStatus('error');
      return;
    }

    setModel(body.model);
    setStatus('idle');
  }

  return (
    <section className="admin-rum">
      <header className="admin-rum__header">
        <p className="admin-rum__eyebrow">Operations</p>
        <h1 className="admin-rum__title">{model.title}</h1>
      </header>
      <form className="admin-rum__filters" onSubmit={(event) => void refresh(event)}>
        <label className="admin-rum__field">
          <span>Path</span>
          <input value={path} onChange={(event) => setPath(event.currentTarget.value)} placeholder="/blog/example/" />
        </label>
        <button className="admin-rum__button" type="submit">刷新</button>
      </form>
      <div className={`admin-rum__status admin-rum__status--${model.status}`}>
        {model.status} · {model.totalCount} metrics
      </div>
      {status === 'error' && <p className="admin-rum__error">RUM 数据加载失败。</p>}
      <ul className="admin-rum__alerts">
        {model.alerts.map((alert) => (
          <li key={`${alert.metric}:${alert.level}`}>{alert.level}: {alert.message}</li>
        ))}
      </ul>
      <table className="admin-rum__table">
        <thead>
          <tr>
            <th>Metric</th>
            <th>Count</th>
            <th>Average</th>
            <th>Health</th>
          </tr>
        </thead>
        <tbody>
          {model.metrics.map((metric) => (
            <tr key={metric.name}>
              <td>{metric.name}</td>
              <td>{metric.count}</td>
              <td>{metric.averageValue.toFixed(2)}</td>
              <td>{metric.health}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
```

- [ ] **Step 4: Wire app shell and styles**

In `AdminAppShell.tsx`, lazy import and render:

```ts
const AdminRumPanel = React.lazy(() => import('./AdminRumPanel.tsx'));
```

```tsx
if (payload.kind === 'rum') {
  return <AdminRumPanel initialModel={payload.model} />;
}
```

Append to `src/styles/admin.css`:

```css
.admin-rum {
  display: grid;
  gap: 1rem;
  max-width: 60rem;
}

.admin-rum__header,
.admin-rum__filters,
.admin-rum__status,
.admin-rum__alerts,
.admin-rum__table {
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  background: var(--color-surface);
}

.admin-rum__header,
.admin-rum__filters,
.admin-rum__status,
.admin-rum__alerts {
  padding: 1rem;
}

.admin-rum__eyebrow,
.admin-rum__error {
  color: var(--color-text-muted);
  font-size: 0.8125rem;
}

.admin-rum__title {
  margin: 0;
  color: var(--color-text);
  font-size: 1.5rem;
  line-height: 1.3;
}

.admin-rum__filters {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 0.75rem;
}

.admin-rum__field {
  display: grid;
  gap: 0.35rem;
  min-width: min(18rem, 100%);
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.admin-rum__field input {
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-surface-raised);
  padding: 0.5rem 0.6rem;
  color: var(--color-text);
  font: inherit;
}

.admin-rum__button {
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-primary);
  padding: 0.5rem 0.8rem;
  color: var(--color-on-primary);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}

.admin-rum__status {
  color: var(--color-text);
  font-weight: 600;
}

.admin-rum__status--ok {
  border-color: color-mix(in oklab, #2c8a4a 55%, var(--color-border));
}

.admin-rum__status--warning {
  border-color: color-mix(in oklab, #b87912 60%, var(--color-border));
}

.admin-rum__status--critical {
  border-color: color-mix(in oklab, #c43b3b 65%, var(--color-border));
}

.admin-rum__alerts {
  display: grid;
  gap: 0.4rem;
  margin: 0;
  padding-left: 2rem;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.admin-rum__table {
  width: 100%;
  border-collapse: collapse;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.admin-rum__table th,
.admin-rum__table td {
  border-bottom: 1px solid var(--color-border-subtle);
  padding: 0.65rem;
  text-align: left;
}

.admin-rum__table th {
  color: var(--color-text);
  font-weight: 600;
}
```

- [ ] **Step 5: Run checks**

Run:

```bash
npm test -- src/lib/performance/rum-operations.test.ts src/lib/performance/rum-admin-api.test.ts src/lib/admin/admin-shell.test.ts src/lib/admin/admin-shell-loader.test.ts
npm run check
npm run build
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/admin/AdminRumPanel.tsx src/components/admin/AdminAppShell.tsx src/lib/admin/admin-shell.ts src/lib/admin/admin-shell.test.ts src/lib/admin/admin-shell-loader.ts src/lib/admin/admin-shell-loader.test.ts src/styles/admin.css
git commit -m "feat: add admin rum dashboard"
```

---

### Task 4: Status Documentation and Verification

**Files:**
- Modify: `docs/implementation-status.md`
- Modify: `src/lib/operations/implementation-status.test.ts`

- [ ] **Step 1: Add status test**

Add:

```ts
test('implementation status records rum operations dashboard', () => {
  const status = readFileSync('docs/implementation-status.md', 'utf8');

  assert.match(status, /RUM operations dashboard/i);
  assert.match(status, /\/api\/admin\/performance\/rum/);
  assert.doesNotMatch(status, /RUM 已有匿名存储与聚合 service，但还没有后台 dashboard/);
});
```

- [ ] **Step 2: Update docs**

Add Implemented bullet:

```md
- RUM operations dashboard：匿名 RUM 指标继续写入 `rum_metrics`；后台新增 `/api/admin/performance/rum` 和 `/admin/performance/`，按 Core Web Vitals 阈值生成 ok/warning/critical 状态和退化提示。
```

Remove or rewrite the Foundation Only sentence that says RUM has no dashboard.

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
git commit -m "docs: record rum operations dashboard"
```

---

## Self-Review

**Spec coverage:** Converts existing RUM storage and aggregation into admin-observable product behavior with API, dashboard and warning/critical model.

**Intentional limits:** No external chart library, no notification delivery, no long-term trend warehouse.

**Risk controls:** Public collection remains unchanged; admin API is private and authenticated; dashboard state is isolated under its own admin route.
