import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('production operations runbook covers the implemented phase 7 surfaces', () => {
  const runbook = readFileSync('docs/operations.md', 'utf8');

  for (const required of [
    'CDN purge provider',
    'worker daemon',
    'shared guard and rate limit backend',
    'media variant pipeline',
    'media object restore apply',
    'audit retention',
    'AI daily token budget',
    'performance budget',
    'RUM endpoint',
    'recovery rehearsal',
  ]) {
    assert.match(runbook, new RegExp(required, 'i'), `runbook should document ${required}`);
  }
});

test('recovery runbook includes dry-run apply and local validation commands', () => {
  const runbook = readFileSync('docs/operations.md', 'utf8');

  for (const command of [
    'npm run restore:backup -- backup.json',
    '--media-manifest media/manifest.json',
    '--attachments-root ./attachments',
    '--apply --yes',
    'npm test',
    'npm run check',
    'npm run build',
  ]) {
    assert.match(runbook, new RegExp(escapeRegExp(command)), `runbook should include ${command}`);
  }
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
