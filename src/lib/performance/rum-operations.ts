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
