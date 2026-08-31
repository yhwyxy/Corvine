import { createHash, createHmac } from 'node:crypto';
import type { MediaStorage, PutMediaObjectInput } from './storage.ts';

export interface S3MediaStorageOptions {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  now?: () => Date;
  fetch?: (request: Request) => Promise<Response>;
  healthTimeoutMs?: number;
}

export function createS3MediaStorage(options: S3MediaStorageOptions): MediaStorage {
  const fetcher = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());

  return {
    async checkHealth(): Promise<void> {
      const request = createSignedRequest({
        endpoint: options.endpoint,
        bucket: options.bucket,
        region: options.region,
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
        method: 'HEAD',
        now: now(),
        signal: AbortSignal.timeout(options.healthTimeoutMs ?? 3000),
      });
      const response = await fetcher(request);

      if (!response.ok) {
        throw new Error(`S3 health check failed with status ${response.status}`);
      }
    },

    async putObject(input: PutMediaObjectInput): Promise<void> {
      const body = toArrayBuffer(input.body);
      const request = createSignedRequest({
        ...options,
        method: 'PUT',
        key: input.key,
        body,
        contentType: input.contentType,
        now: now(),
      });
      const response = await fetcher(request);

      if (!response.ok) {
        throw new Error(`S3 putObject failed with status ${response.status}`);
      }
    },

    async getObject(key: string): Promise<Uint8Array> {
      const request = createSignedRequest({
        ...options,
        method: 'GET',
        key,
        now: now(),
      });
      const response = await fetcher(request);

      if (!response.ok) {
        throw new Error(`S3 getObject failed with status ${response.status}`);
      }

      return new Uint8Array(await response.arrayBuffer());
    },

    async deleteObject(key: string): Promise<void> {
      const request = createSignedRequest({
        ...options,
        method: 'DELETE',
        key,
        now: now(),
      });
      const response = await fetcher(request);

      if (!response.ok) {
        throw new Error(`S3 deleteObject failed with status ${response.status}`);
      }
    },
  };
}

interface CreateSignedRequestInput extends Omit<S3MediaStorageOptions, 'fetch' | 'now' | 'healthTimeoutMs'> {
  method: 'DELETE' | 'GET' | 'HEAD' | 'PUT';
  key?: string;
  now: Date;
  body?: ArrayBuffer;
  contentType?: string;
  signal?: AbortSignal;
}

function createSignedRequest(input: CreateSignedRequestInput): Request {
  const endpoint = input.endpoint.replace(/\/+$/, '');
  const bucketUrl = `${endpoint}/${encodePathSegment(input.bucket)}`;
  const url = new URL(input.key ? `${bucketUrl}/${encodeObjectKey(input.key)}` : bucketUrl);
  const amzDate = formatAmzDate(input.now);
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(input.body ? new Uint8Array(input.body) : new Uint8Array());
  const headers = new Headers({
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  });

  if (input.contentType) {
    headers.set('content-type', input.contentType);
  }

  const signedHeaders = Array.from(headers.keys()).sort().join(';');
  const canonicalHeaders = Array.from(headers.keys())
    .sort()
    .map((key) => `${key}:${headers.get(key)}`)
    .join('\n');
  const canonicalRequest = [
    input.method,
    url.pathname,
    '',
    `${canonicalHeaders}\n`,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const scope = `${dateStamp}/${input.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256Hex(new TextEncoder().encode(canonicalRequest)),
  ].join('\n');
  const signature = hmacHex(signingKey(input.secretAccessKey, dateStamp, input.region), stringToSign);

  headers.set(
    'authorization',
    `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  );

  return new Request(url, {
    method: input.method,
    headers,
    body: input.body,
    signal: input.signal,
  });
}

function signingKey(secretAccessKey: string, dateStamp: string, region: string): Uint8Array {
  const dateKey = hmacBytes(`AWS4${secretAccessKey}`, dateStamp);
  const dateRegionKey = hmacBytes(dateKey, region);
  const dateRegionServiceKey = hmacBytes(dateRegionKey, 's3');
  return hmacBytes(dateRegionServiceKey, 'aws4_request');
}

function hmacBytes(key: string | Uint8Array, value: string): Uint8Array {
  return createHmac('sha256', key).update(value).digest();
}

function hmacHex(key: Uint8Array, value: string): string {
  return createHmac('sha256', key).update(value).digest('hex');
}

function sha256Hex(body: Uint8Array): string {
  return createHash('sha256').update(body).digest('hex');
}

function formatAmzDate(date: Date): string {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

function encodeObjectKey(key: string): string {
  return key.split('/').map(encodePathSegment).join('/');
}

function encodePathSegment(segment: string): string {
  return encodeURIComponent(segment).replaceAll('%2F', '/');
}

function toArrayBuffer(body: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(body.byteLength);
  new Uint8Array(buffer).set(body);
  return buffer;
}
