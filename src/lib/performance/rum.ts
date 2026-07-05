export type RumMetricName = 'CLS' | 'FCP' | 'INP' | 'LCP' | 'TTFB';
export type RumRating = 'good' | 'needs-improvement' | 'poor';

export interface RumMetric {
  name: RumMetricName;
  value: number;
  path: string;
  rating?: RumRating;
  id?: string;
}

const metricNames = new Set<RumMetricName>(['CLS', 'FCP', 'INP', 'LCP', 'TTFB']);
const metricRatings = new Set<RumRating>(['good', 'needs-improvement', 'poor']);
const identifyingKeys = new Set([
  'actor',
  'actorEmail',
  'cookie',
  'email',
  'session',
  'sessionId',
  'token',
  'user',
  'userId',
]);

export function isRumEnabled(): boolean {
  return process.env.CORVINE_RUM_ENABLED === 'true';
}

export function parseRumMetric(payload: unknown): RumMetric | undefined {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return undefined;
  }

  const record = payload as Record<string, unknown>;

  for (const key of Object.keys(record)) {
    if (identifyingKeys.has(key)) {
      return undefined;
    }
  }

  if (!metricNames.has(record.name as RumMetricName)) {
    return undefined;
  }

  if (typeof record.value !== 'number' || !Number.isFinite(record.value) || record.value < 0) {
    return undefined;
  }

  if (!isPublicPath(record.path)) {
    return undefined;
  }

  if (record.rating !== undefined && !metricRatings.has(record.rating as RumRating)) {
    return undefined;
  }

  if (record.id !== undefined && (typeof record.id !== 'string' || record.id.length > 128)) {
    return undefined;
  }

  return {
    name: record.name as RumMetricName,
    value: record.value,
    path: record.path as string,
    rating: record.rating as RumRating | undefined,
    id: record.id as string | undefined,
  };
}

function isPublicPath(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }

  if (!value.startsWith('/') || value.startsWith('//') || value.includes('?') || value.includes('#')) {
    return false;
  }

  if (value.length > 2048) {
    return false;
  }

  return !value.startsWith('/admin/') && !value.startsWith('/api/admin/');
}
