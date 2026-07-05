import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../db/client.ts';
import { createRumService } from './rum-service.ts';

async function createRumFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let rumId = 0;
  const rum = createRumService(database, {
    now: () => new Date('2026-07-05T11:00:00.000Z'),
    createId: () => {
      rumId += 1;
      return `rum-${rumId}`;
    },
  });

  return { database, rum };
}

test('RUM service stores only anonymous metric fields', async () => {
  const { database, rum } = await createRumFixture();

  const metric = await rum.recordMetric({
    name: 'LCP',
    value: 1200,
    rating: 'good',
    path: '/notes/edge-cache-journal/',
    id: 'web-vital-1',
  });
  const rows = await database.client.execute('SELECT * FROM rum_metrics');

  assert.deepEqual(metric, {
    id: 'rum-1',
    name: 'LCP',
    value: 1200,
    rating: 'good',
    path: '/notes/edge-cache-journal/',
    metricId: 'web-vital-1',
    createdAt: '2026-07-05T11:00:00.000Z',
  });
  assert.deepEqual(Object.keys(rows.rows[0] ?? {}).sort(), [
    'created_at',
    'id',
    'metric_id',
    'name',
    'path',
    'rating',
    'value',
  ]);
});

test('RUM service aggregates metrics by path with stable metric ordering', async () => {
  const { rum } = await createRumFixture();

  await rum.recordMetric({ name: 'LCP', value: 1200, path: '/notes/edge-cache-journal/' });
  await rum.recordMetric({ name: 'TTFB', value: 80, path: '/kb/p/durable-slugs/' });
  await rum.recordMetric({ name: 'CLS', value: 0.1, path: '/notes/edge-cache-journal/' });

  const summary = await rum.aggregateMetrics({
    from: '2026-07-05T00:00:00.000Z',
    to: '2026-07-06T00:00:00.000Z',
    path: '/notes/edge-cache-journal/',
  });

  assert.deepEqual(summary, {
    from: '2026-07-05T00:00:00.000Z',
    to: '2026-07-06T00:00:00.000Z',
    path: '/notes/edge-cache-journal/',
    totalCount: 2,
    metrics: [
      { name: 'CLS', count: 1, averageValue: 0.1 },
      { name: 'LCP', count: 1, averageValue: 1200 },
    ],
  });
});

test('RUM service rejects identifying metric fields', async () => {
  const { rum } = await createRumFixture();

  await assert.rejects(
    rum.recordMetric({
      name: 'INP',
      value: 128,
      path: '/notes/edge-cache-journal/',
      userId: 'admin-1',
    } as never),
    /Invalid RUM metric/,
  );
});
