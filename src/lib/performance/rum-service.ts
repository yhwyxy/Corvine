import { and, eq, gte, lte } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import {
  parseRumMetric,
  type RumMetric,
  type RumMetricName,
  type RumRating,
} from './rum.ts';

export interface StoredRumMetric {
  id: string;
  name: RumMetricName;
  value: number;
  rating?: RumRating;
  path: string;
  metricId?: string;
  createdAt: string;
}

export interface AggregateRumMetricsFilter {
  from?: string;
  to?: string;
  path?: string;
}

export interface AggregateRumMetricsResult {
  from?: string;
  to?: string;
  path?: string;
  totalCount: number;
  metrics: Array<{
    name: RumMetricName;
    count: number;
    averageValue: number;
  }>;
}

export interface RumServiceOptions {
  now?: () => Date;
  createId?: () => string;
}

export interface RumService {
  recordMetric(metric: RumMetric | unknown): Promise<StoredRumMetric>;
  aggregateMetrics(filter?: AggregateRumMetricsFilter): Promise<AggregateRumMetricsResult>;
}

export function createRumService(
  database: ContentDatabase,
  options: RumServiceOptions = {},
): RumService {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? (() => `rum-${crypto.randomUUID()}`);

  return {
    async recordMetric(input) {
      const metric = parseRumMetric(input);

      if (!metric) {
        throw new Error('Invalid RUM metric');
      }

      const row = {
        id: createId(),
        name: metric.name,
        value: metric.value,
        rating: metric.rating ?? null,
        path: metric.path,
        metricId: metric.id ?? null,
        createdAt: now().toISOString(),
      } satisfies typeof schema.rumMetrics.$inferInsert;

      await database.db.insert(schema.rumMetrics).values(row);

      return rumMetricFromRow(row);
    },

    async aggregateMetrics(filter = {}) {
      const rows = await database.db
        .select()
        .from(schema.rumMetrics)
        .where(
          and(
            filter.from ? gte(schema.rumMetrics.createdAt, filter.from) : undefined,
            filter.to ? lte(schema.rumMetrics.createdAt, filter.to) : undefined,
            filter.path ? eq(schema.rumMetrics.path, filter.path) : undefined,
          ),
        );
      const byName = new Map<RumMetricName, { name: RumMetricName; count: number; totalValue: number }>();

      for (const row of rows) {
        const name = row.name as RumMetricName;
        const aggregate = byName.get(name) ?? { name, count: 0, totalValue: 0 };
        aggregate.count += 1;
        aggregate.totalValue += row.value;
        byName.set(name, aggregate);
      }

      return {
        from: filter.from,
        to: filter.to,
        path: filter.path,
        totalCount: rows.length,
        metrics: [...byName.values()]
          .sort((left, right) => left.name.localeCompare(right.name))
          .map((metric) => ({
            name: metric.name,
            count: metric.count,
            averageValue: metric.totalValue / metric.count,
          })),
      };
    },
  };
}

function rumMetricFromRow(row: typeof schema.rumMetrics.$inferSelect): StoredRumMetric {
  return {
    id: row.id,
    name: row.name as RumMetricName,
    value: row.value,
    rating: row.rating === null ? undefined : row.rating as RumRating,
    path: row.path,
    metricId: row.metricId ?? undefined,
    createdAt: row.createdAt,
  };
}
