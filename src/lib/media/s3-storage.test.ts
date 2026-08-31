import test from 'node:test';
import assert from 'node:assert/strict';
import { createS3MediaStorage } from './s3-storage.ts';

test('s3 media storage signs PUT and GET requests for S3 compatible buckets', async () => {
  const requests: Request[] = [];
  const storage = createS3MediaStorage({
    endpoint: 'https://media.example.test',
    bucket: 'corvine',
    region: 'auto',
    accessKeyId: 'access-key',
    secretAccessKey: 'secret-key',
    now: () => new Date('2026-07-04T00:00:00.000Z'),
    fetch: async (request: Request) => {
      requests.push(request);

      if (request.method === 'GET') {
        return new Response('stored bytes');
      }

      return new Response(null, { status: 200 });
    },
  });

  await storage.putObject({
    key: 'private/media/source/file.png',
    body: new TextEncoder().encode('stored bytes'),
    contentType: 'image/png',
  });
  const body = await storage.getObject('private/media/source/file.png');

  assert.equal(requests[0]?.method, 'PUT');
  assert.equal(
    requests[0]?.url,
    'https://media.example.test/corvine/private/media/source/file.png',
  );
  assert.equal(requests[0]?.headers.get('content-type'), 'image/png');
  assert.match(
    requests[0]?.headers.get('authorization') ?? '',
    /AWS4-HMAC-SHA256 Credential=access-key\/20260704\/auto\/s3\/aws4_request/,
  );
  assert.equal(requests[1]?.method, 'GET');
  assert.deepEqual(body, new TextEncoder().encode('stored bytes'));
});

test('s3 media storage health check sends a signed HEAD request to the bucket', async () => {
  let healthRequest: Request | undefined;
  const storage = createS3MediaStorage({
    endpoint: 'https://media.example.test',
    bucket: 'corvine',
    region: 'auto',
    accessKeyId: 'access-key',
    secretAccessKey: 'secret-key',
    now: () => new Date('2026-07-04T00:00:00.000Z'),
    fetch: async (request: Request) => {
      healthRequest = request;
      return new Response(null, { status: 200 });
    },
  });

  await storage.checkHealth();

  assert.equal(healthRequest?.method, 'HEAD');
  assert.equal(healthRequest?.url, 'https://media.example.test/corvine');
  assert.match(healthRequest?.headers.get('authorization') ?? '', /AWS4-HMAC-SHA256/);
});

test('s3 media storage health check rejects an unavailable bucket', async () => {
  const storage = createS3MediaStorage({
    endpoint: 'https://media.example.test',
    bucket: 'corvine',
    region: 'auto',
    accessKeyId: 'access-key',
    secretAccessKey: 'secret-key',
    fetch: async () => new Response(null, { status: 503 }),
  });

  await assert.rejects(() => storage.checkHealth(), /status 503/);
});
