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
