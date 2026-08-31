import { privateCacheHeaders } from '../http/cache.ts';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: Date;
}

type MaybePromise<T> = T | Promise<T>;

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export interface InMemoryRateLimiterOptions {
  limit: number;
  windowMs: number;
  now?: () => Date;
}

export interface RateLimiter {
  check(key: string): MaybePromise<RateLimitResult>;
  consume(key: string): MaybePromise<RateLimitResult>;
  reset(key: string): MaybePromise<void>;
}

export interface SharedJsonBackend {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlMs: number): Promise<void>;
  delete(key: string): Promise<void>;
}

interface SharedBackendEntry {
  value: unknown;
  expiresAt: number;
}

export class MemorySharedBackend implements SharedJsonBackend {
  private readonly entries = new Map<string, SharedBackendEntry>();
  private readonly now: () => Date;

  constructor(options: { now?: () => Date } = {}) {
    this.now = options.now ?? (() => new Date());
  }

  async get<T>(key: string): Promise<T | undefined> {
    const entry = this.entries.get(key);

    if (!entry) {
      return undefined;
    }

    if (entry.expiresAt <= this.now().getTime()) {
      this.entries.delete(key);
      return undefined;
    }

    return entry.value as T;
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    this.entries.set(key, {
      value,
      expiresAt: this.now().getTime() + ttlMs,
    });
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }
}

export class HttpSharedBackend implements SharedJsonBackend {
  private readonly endpoint: string;
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: { endpoint: string; token?: string; fetch?: typeof fetch }) {
    this.endpoint = options.endpoint;
    this.token = options.token;
    this.fetchImpl = options.fetch ?? fetch;
  }

  async get<T>(key: string): Promise<T | undefined> {
    const response = await this.request({ operation: 'get', key });
    const body = await response.json() as { value?: T | null };
    return body.value ?? undefined;
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    await this.request({ operation: 'set', key, value, ttlMs });
  }

  async delete(key: string): Promise<void> {
    await this.request({ operation: 'delete', key });
  }

  private async request(body: Record<string, unknown>): Promise<Response> {
    const response = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      throw new Error(`shared backend returned ${response.status}`);
    }

    return response;
  }

  private headers(): HeadersInit {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    return headers;
  }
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

export class SharedRateLimiter implements RateLimiter {
  private readonly backend: SharedJsonBackend;
  private readonly now: () => Date;
  private readonly options: InMemoryRateLimiterOptions;

  constructor(options: InMemoryRateLimiterOptions & { backend: SharedJsonBackend }) {
    this.options = options;
    this.backend = options.backend;
    this.now = options.now ?? (() => new Date());
  }

  async check(key: string): Promise<RateLimitResult> {
    try {
      const entry = await this.getActiveEntry(key);
      return this.resultFor(entry?.count ?? 0, entry?.resetAt);
    } catch {
      return this.failClosedResult();
    }
  }

  async consume(key: string): Promise<RateLimitResult> {
    try {
      const entry = await this.getActiveEntry(key);
      const resetAt = entry?.resetAt ?? this.now().getTime() + this.options.windowMs;
      const count = (entry?.count ?? 0) + 1;

      await this.backend.set(`rate-limit:${key}`, { count, resetAt }, resetAt - this.now().getTime());
      return this.resultFor(count, resetAt);
    } catch {
      return this.failClosedResult();
    }
  }

  async reset(key: string): Promise<void> {
    await this.backend.delete(`rate-limit:${key}`);
  }

  private async getActiveEntry(key: string): Promise<RateLimitEntry | undefined> {
    const entry = await this.backend.get<RateLimitEntry>(`rate-limit:${key}`);

    if (!entry) {
      return undefined;
    }

    if (entry.resetAt <= this.now().getTime()) {
      await this.backend.delete(`rate-limit:${key}`);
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

  private failClosedResult(): RateLimitResult {
    return {
      allowed: false,
      remaining: 0,
      resetAt: new Date(this.now().getTime() + this.options.windowMs),
    };
  }
}

export function createConfiguredSharedBackend(
  env: Record<string, string | undefined> = process.env,
): SharedJsonBackend | undefined {
  if (env.CORVINE_SHARED_BACKEND !== 'http' || !env.CORVINE_SHARED_BACKEND_URL) {
    return undefined;
  }

  return new HttpSharedBackend({
    endpoint: env.CORVINE_SHARED_BACKEND_URL,
    token: env.CORVINE_SHARED_BACKEND_TOKEN,
  });
}

export function createConfiguredRateLimiter(
  options: InMemoryRateLimiterOptions,
  env: Record<string, string | undefined> = process.env,
): RateLimiter {
  const backend = createConfiguredSharedBackend(env);
  return backend ? new SharedRateLimiter({ ...options, backend }) : new InMemoryRateLimiter(options);
}

export const adminLoginFailureLimiter = createConfiguredRateLimiter({
  limit: 5,
  windowMs: 15 * 60 * 1000,
});

export const adminBootstrapLimiter = createConfiguredRateLimiter({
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

export function getClientRateLimitKey(
  request: Request,
  scope: string,
  env: Record<string, string | undefined> = process.env,
): string {
  return `${scope}:${getClientAddress(request, env)}`;
}

export function getLoginRateLimitKey(
  request: Request,
  email: string,
  env: Record<string, string | undefined> = process.env,
): string {
  return `${getClientRateLimitKey(request, 'admin-login', env)}:${email.toLowerCase()}`;
}

function getClientAddress(request: Request, env: Record<string, string | undefined>): string {
  if (env.CORVINE_TRUST_PROXY !== 'true') {
    return 'direct';
  }

  const forwardedFor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();

  return (
    forwardedFor ||
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-real-ip') ||
    'unknown'
  );
}
