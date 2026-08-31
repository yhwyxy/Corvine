import test from 'node:test';
import assert from 'node:assert/strict';
import { checkReadiness, liveHealthResponse, readinessResponse } from './health.ts';

test('liveness response is a cache-free 200 without dependencies', async () => {
  const response = liveHealthResponse();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { status: 'ok' });
});

test('readiness reports healthy when database and media checks pass', async () => {
  const result = await checkReadiness({
    database: async () => undefined,
    media: async () => undefined,
  });

  assert.deepEqual(result, {
    status: 'ok',
    checks: { database: true, media: true },
  });
  assert.equal(readinessResponse(result).status, 200);
});

test('readiness fails without exposing dependency error details', async () => {
  const result = await checkReadiness({
    database: async () => undefined,
    media: async () => {
      throw new Error('secret media endpoint');
    },
  });
  const response = readinessResponse(result);

  assert.deepEqual(result, {
    status: 'not_ready',
    checks: { database: true, media: false },
  });
  assert.equal(response.status, 503);
  const body = await response.text();
  assert.deepEqual(JSON.parse(body), {
    status: 'not_ready',
    checks: { database: true, media: false },
  });
  assert.doesNotMatch(body, /secret media endpoint/);
});
