import test from 'node:test';
import assert from 'node:assert/strict';

async function postRumMetric(body: unknown) {
  const route = await import('../../pages/api/rum.ts');

  return route.POST({
    request: new Request('http://localhost/api/rum', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  } as never);
}

test('RUM endpoint is disabled by default', async () => {
  const previous = process.env.CORVINE_RUM_ENABLED;
  delete process.env.CORVINE_RUM_ENABLED;

  const response = await postRumMetric({
    name: 'LCP',
    value: 1234,
    path: '/blog/edge-cache-journal/',
  });
  const body = await response.json();

  if (previous === undefined) {
    delete process.env.CORVINE_RUM_ENABLED;
  } else {
    process.env.CORVINE_RUM_ENABLED = previous;
  }

  assert.equal(response.status, 404);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(body, { error: 'RUM collection is disabled' });
});

test('RUM endpoint accepts anonymous public metrics when enabled', async () => {
  const previous = process.env.CORVINE_RUM_ENABLED;
  process.env.CORVINE_RUM_ENABLED = 'true';

  const response = await postRumMetric({
    name: 'INP',
    value: 128,
    rating: 'good',
    path: '/kb/p/durable-slugs/',
    id: 'metric-1',
  });
  const body = await response.json();

  if (previous === undefined) {
    delete process.env.CORVINE_RUM_ENABLED;
  } else {
    process.env.CORVINE_RUM_ENABLED = previous;
  }

  assert.equal(response.status, 202);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(body, { accepted: true });
});

test('RUM endpoint rejects private or identifying metric payloads', async () => {
  const previous = process.env.CORVINE_RUM_ENABLED;
  process.env.CORVINE_RUM_ENABLED = 'true';

  const response = await postRumMetric({
    name: 'LCP',
    value: 1234,
    path: '/admin/content/',
    actorEmail: 'admin@corvine.app',
  });
  const body = await response.json();

  if (previous === undefined) {
    delete process.env.CORVINE_RUM_ENABLED;
  } else {
    process.env.CORVINE_RUM_ENABLED = previous;
  }

  assert.equal(response.status, 400);
  assert.deepEqual(body, { error: 'Invalid RUM metric' });
});
