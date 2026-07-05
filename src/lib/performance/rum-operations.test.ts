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
