import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('implementation status marks phase 7 production hardening as done', () => {
  const status = readFileSync('docs/implementation-status.md', 'utf8');

  assert.match(status, /## Phase 7 Done/);

  for (const implemented of [
    'Production runtime diagnostics',
    'Configurable CDN purge provider',
    'Job worker runtime',
    'Shared guard and rate limit backend',
    'Audit log operations',
    'Real media variant pipeline',
    'Media object restore apply',
    'Revision history and autosave',
    'AI operations safeguards',
    'Production performance budgets',
    'Production operations runbook',
  ]) {
    assert.match(status, new RegExp(implemented, 'i'), `status should list ${implemented}`);
  }
});

test('implementation status no longer defers phase 7 completed capabilities', () => {
  const status = readFileSync('docs/implementation-status.md', 'utf8');
  const phase7Start = status.indexOf('## Phase 7 Foundation Only');
  assert.notEqual(phase7Start, -1);
  const phase7Tail = status.slice(phase7Start);

  for (const completed of [
    '真实 CDN purge provider',
    'Worker daemon',
    'Redis/KV backed guard index',
    '媒体真实 resize',
    '真实媒体对象迁移',
    '完整版本历史管理 UI',
    'Lighthouse CI、bundle budget dashboard 和生产 RUM 监控',
  ]) {
    assert.doesNotMatch(phase7Tail, new RegExp(completed), `${completed} should not remain deferred`);
  }
});

test('implementation status has a current non-contradictory phase 8 summary', () => {
  const status = readFileSync('docs/implementation-status.md', 'utf8');

  for (const heading of [
    '## Current Status',
    '### Implemented',
    '### Foundation Only',
    '### Deferred',
  ]) {
    assert.match(status, new RegExp(heading), `status should include ${heading}`);
  }

  for (const completed of [
    'Media variant publish gate',
    'Durable tag model',
    'Admin React SPA shell',
    'AI streaming writing',
    'Portable Markdown rich blocks',
    'Cloudflare compatibility smoke check',
    'Performance observability storage',
  ]) {
    assert.match(status, new RegExp(completed, 'i'), `current status should list ${completed}`);
  }

  for (const stale of [
    /NoopCacheInvalidator.*还没有连接真实 CDN provider/s,
    /Worker daemon \/ scheduler runtime，以及后台 job\/event 诊断页面/,
    /媒体真实 resize\/format pipeline/,
    /更完整的审计查询界面、保留策略/,
    /autosave。/,
    /流式 AI 编辑器深度集成/,
    /RUM endpoint 当前只做.*不持久化指标/s,
    /RUM 指标持久化、趋势分析/,
  ]) {
    assert.doesNotMatch(status, stale);
  }
});

test('implementation status marks admin as a single React SPA shell', () => {
  const status = readFileSync('docs/implementation-status.md', 'utf8');

  assert.match(status, /Admin React SPA shell/i);
  assert.match(status, /src\/pages\/admin\/\[\.\.\.slug\]\.astro/);
  assert.doesNotMatch(status, /多个私有入口页/);
  assert.doesNotMatch(status, /新增 `\/admin\/jobs\/`、`\/admin\/audit\/`、`\/admin\/settings\/`、`\/admin\/tags\/` 私有入口页/);
});

test('implementation status records admin tag management closed loop', () => {
  const status = readFileSync('docs/implementation-status.md', 'utf8');

  assert.match(status, /Admin tag management closed loop/i);
  assert.match(status, /public\/internal 标签创建、搜索、编辑、删除影响预览和确认删除/);
  assert.doesNotMatch(status, /标签.*只有.*数量/);
});

test('implementation status records unified media access policy', () => {
  const status = readFileSync('docs/implementation-status.md', 'utf8');

  assert.match(status, /Unified media access policy/i);
  assert.match(status, /canAccessMedia/);
  assert.match(status, /admin-source-proxy/);
});

test('implementation status records persistent site settings', () => {
  const status = readFileSync('docs/implementation-status.md', 'utf8');

  assert.match(status, /Persistent site settings/i);
  assert.match(status, /canonicalizeSiteSettings/);
  assert.match(status, /validateSiteSettings/);
});

test('implementation status records rum operations dashboard', () => {
  const status = readFileSync('docs/implementation-status.md', 'utf8');

  assert.match(status, /RUM operations dashboard/i);
  assert.match(status, /\/api\/admin\/performance\/rum/);
  assert.doesNotMatch(status, /RUM 已有匿名存储与聚合 service，但还没有后台 dashboard/);
});
