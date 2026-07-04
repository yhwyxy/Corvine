import { privateCacheHeaders } from '../http/cache.ts';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: Date;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export interface InMemoryRateLimiterOptions {
  limit: number;
  windowMs: number;
  now?: () => Date;
}

export class InMemoryRateLimiter {
  private readonly attempts = new Map<string, RateLimitEntry>();
  private readonly now: () => Date;
  private readonly options: InMemoryRateLimiterOptions;

  constructor(options: InMemoryRateLimiterOptions) {
    this.options = options;
    this.now = options.now ?? (() => new Date());
  }

  check(key: string): RateLimitResult {
    const entry = this.getActiveEntry(key);
    const count = entry?.count ?? 0;

    return this.resultFor(count);
  }

  consume(key: string): RateLimitResult {
    const entry = this.getActiveEntry(key);
    const resetAt = entry?.resetAt ?? this.now().getTime() + this.options.windowMs;
    const count = (entry?.count ?? 0) + 1;

    this.attempts.set(key, { count, resetAt });

    return this.resultFor(count, resetAt);
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }

  private getActiveEntry(key: string): RateLimitEntry | undefined {
    const entry = this.attempts.get(key);

    if (!entry) {
      return undefined;
    }

    if (entry.resetAt <= this.now().getTime()) {
      this.attempts.delete(key);
      return undefined;
    }

    return entry;
  }

  private resultFor(
    count: number,
    resetAt = this.now().getTime() + this.options.windowMs,
  ): RateLimitResult {
    return {
      allowed: count <= this.options.limit,
      remaining: Math.max(this.options.limit - count, 0),
      resetAt: new Date(resetAt),
    };
  }
}

export const adminLoginFailureLimiter = new InMemoryRateLimiter({
  limit: 5,
  windowMs: 15 * 60 * 1000,
});

export const adminBootstrapLimiter = new InMemoryRateLimiter({
  limit: 5,
  windowMs: 15 * 60 * 1000,
});

export function createRateLimitedResponse(result: RateLimitResult): Response {
  const retryAfterSeconds = Math.max(
    Math.ceil((result.resetAt.getTime() - Date.now()) / 1000),
    1,
  );

  return Response.json({ error: 'Too many requests' }, {
    status: 429,
    headers: {
      ...privateCacheHeaders(),
      'Retry-After': String(retryAfterSeconds),
    },
  });
}

export function getClientRateLimitKey(request: Request, scope: string): string {
  return `${scope}:${getClientAddress(request)}`;
}

export function getLoginRateLimitKey(request: Request, email: string): string {
  return `${getClientRateLimitKey(request, 'admin-login')}:${email.toLowerCase()}`;
}

function getClientAddress(request: Request): string {
  const forwardedFor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();

  return (
    forwardedFor ||
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-real-ip') ||
    'unknown'
  );
}
