export interface CacheInvalidator {
  purgeByPath(path: string): Promise<void> | void;
  purgeByTags(tags: string[]): Promise<void> | void;
}

export interface ConfiguredCacheInvalidatorOptions {
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
}

export interface HttpCacheInvalidatorOptions {
  endpoint: string;
  token?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export class CachePurgeError extends Error {
  readonly code: 'cdn_purge_timeout' | 'cdn_purge_http_status' | 'cdn_purge_network';
  readonly status?: number;

  constructor(
    code: CachePurgeError['code'],
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(`${code}: ${message}`, { cause: options.cause });
    this.name = 'CachePurgeError';
    this.code = code;
    this.status = options.status;
  }
}

export class NoopCacheInvalidator implements CacheInvalidator {
  purgeByPath(_path: string): void {}

  purgeByTags(_tags: string[]): void {}
}

export class MemoryCacheInvalidator implements CacheInvalidator {
  readonly purgedPaths: string[] = [];
  readonly purgedTagBatches: string[][] = [];

  purgeByPath(path: string): void {
    this.purgedPaths.push(path);
  }

  purgeByTags(tags: string[]): void {
    this.purgedTagBatches.push([...tags]);
  }
}

export class HttpCacheInvalidator implements CacheInvalidator {
  private readonly endpoint: string;
  private readonly token?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpCacheInvalidatorOptions) {
    this.endpoint = options.endpoint;
    this.token = options.token;
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.fetchImpl = options.fetch ?? fetch;
  }

  purgeByPath(path: string): Promise<void> {
    return this.purge({ paths: [path] });
  }

  purgeByTags(tags: string[]): Promise<void> {
    return this.purge({ tags });
  }

  private async purge(payload: { paths?: string[]; tags?: string[] }): Promise<void> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new CachePurgeError(
          'cdn_purge_http_status',
          `provider returned ${response.status}`,
          { status: response.status },
        );
      }
    } catch (error) {
      if (error instanceof CachePurgeError) {
        throw error;
      }

      if (isAbortError(error)) {
        throw new CachePurgeError(
          'cdn_purge_timeout',
          `provider did not respond within ${this.timeoutMs}ms`,
          { cause: error },
        );
      }

      throw new CachePurgeError('cdn_purge_network', errorMessage(error), { cause: error });
    } finally {
      clearTimeout(timeout);
    }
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

export function createConfiguredCacheInvalidator(
  options: ConfiguredCacheInvalidatorOptions = {},
): CacheInvalidator {
  const env = options.env ?? process.env;
  const provider = env.CORVINE_CDN_PURGE_PROVIDER;
  const endpoint = env.CORVINE_CDN_PURGE_URL;

  if (provider !== 'http' || !endpoint) {
    return new NoopCacheInvalidator();
  }

  return new HttpCacheInvalidator({
    endpoint,
    token: env.CORVINE_CDN_PURGE_TOKEN,
    timeoutMs: parseTimeoutMs(env.CORVINE_CDN_PURGE_TIMEOUT_MS),
    fetch: options.fetch,
  });
}

function parseTimeoutMs(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
