import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('docker image is a production-only non-root Astro and worker runtime', () => {
  const dockerfile = readFileSync('Dockerfile', 'utf8');

  for (const required of [
    'FROM node:22-bookworm-slim AS dependencies',
    'FROM dependencies AS build',
    'FROM dependencies AS production-dependencies',
    'npm prune --omit=dev',
    'COPY --from=build --chown=node:node /app/dist ./dist',
    'COPY --chown=node:node scripts ./scripts',
    'COPY --chown=node:node src ./src',
    'USER node',
    'CMD ["npm", "start"]',
  ]) {
    assert.match(dockerfile, new RegExp(escapeRegExp(required)), `Dockerfile should contain ${required}`);
  }

  assert.doesNotMatch(dockerfile, /OPENAI_API_KEY|TURSO_AUTH_TOKEN|CORVINE_S3_SECRET_ACCESS_KEY|MEDIA_SIGNING_SECRET/);
});

test('compose runs Caddy web and worker with health gating and persistent data', () => {
  const compose = readFileSync('compose.yaml', 'utf8');
  const web = serviceSection(compose, 'web', 'worker');
  const worker = serviceSection(compose, 'worker', 'caddy');
  const caddy = serviceSection(compose, 'caddy');

  assert.match(web, /HOST: 0\.0\.0\.0/);
  assert.match(web, /PORT: 4321/);
  assert.match(web, /expose:\s*\n\s*- "4321"/);
  assert.doesNotMatch(web, /ports:/);
  assert.match(web, /\/health\/ready/);
  assert.match(web, /corvine-data:\/app\/\.data/);
  assert.match(web, /read_only: true/);
  assert.match(web, /no-new-privileges:true/);

  assert.match(worker, /npm run worker/);
  assert.match(worker, /condition: service_healthy/);
  assert.match(worker, /corvine-data:\/app\/\.data/);
  assert.match(worker, /CORVINE_WORKER_ID: \$\{CORVINE_WORKER_ID:-corvine-worker\}/);
  assert.match(caddy, /8080.*:80/);
  assert.match(caddy, /8443.*:443/);
  assert.match(caddy, /condition: service_healthy/);

  for (const volume of ['corvine-data:', 'caddy-data:', 'caddy-config:']) {
    assert.match(compose, new RegExp(escapeRegExp(volume)), `Compose should define ${volume}`);
  }

  assert.match(compose, /OPENAI_BASE_URL: \$\{OPENAI_BASE_URL:-https:\/\/api\.openai\.com\/v1\}/);
  assert.match(compose, /MEDIA_SIGNING_SECRET: \$\{MEDIA_SIGNING_SECRET:-\}/);
});

test('docker proxy and environment example preserve Corvine deployment invariants', () => {
  const caddyfile = readFileSync('deploy/docker/Caddyfile', 'utf8');
  const environment = readFileSync('deploy/docker/corvine.env.example', 'utf8');

  assert.match(caddyfile, /\{\$CORVINE_CADDY_ADDRESS:http:\/\/localhost\}/);
  assert.match(caddyfile, /max_size \{\$CORVINE_PROXY_MAX_REQUEST_BODY_SIZE:12MB\}/);
  assert.match(caddyfile, /reverse_proxy web:4321/);
  assert.match(caddyfile, /X-Real-IP \{remote_host\}/);

  for (const required of [
    'CORVINE_SITE_URL=https://corvine.example.com',
    'CORVINE_CADDY_ADDRESS=corvine.example.com',
    'CORVINE_HTTP_PORT=80',
    'CORVINE_HTTPS_PORT=443',
    'TURSO_DATABASE_URL=file:/app/.data/corvine.sqlite',
    'CORVINE_MEDIA_ROOT=/app/.data/media',
    'CORVINE_MAX_REQUEST_BODY_BYTES=12582912',
    'CORVINE_PROXY_MAX_REQUEST_BODY_SIZE=12MB',
  ]) {
    assert.match(environment, new RegExp(escapeRegExp(required)), `Docker env example should contain ${required}`);
  }

  assert.doesNotMatch(environment, /^OPENAI_API_KEY=\S+/m);
  assert.doesNotMatch(environment, /^TURSO_AUTH_TOKEN=\S+/m);
  assert.doesNotMatch(environment, /^CORVINE_S3_SECRET_ACCESS_KEY=\S+/m);
  assert.match(environment, /^# MEDIA_SIGNING_SECRET=$/m);
});

test('deployment docs cover Docker lifecycle persistence and rebuild requirements', () => {
  const deployment = readFileSync('docs/deployment.md', 'utf8');
  const operations = readFileSync('docs/operations.md', 'utf8');

  for (const required of [
    'docker compose up -d --build',
    'docker compose --env-file deploy/docker/corvine.env up -d --build',
    'docker compose logs -f web worker caddy',
    'docker compose down',
    'docker compose down -v',
    'CORVINE_SITE_URL',
    'CORVINE_MAX_REQUEST_BODY_BYTES',
    '/health/live',
    '/health/ready',
  ]) {
    assert.match(deployment, new RegExp(escapeRegExp(required)), `Deployment guide should contain ${required}`);
  }

  assert.match(deployment, /down -v.*(delete|remove|删除).*volume|down -v.*卷.*删除/is);
  assert.match(operations, /Docker Compose/i);
  assert.match(operations, /named volume/i);
});

function serviceSection(source: string, name: string, nextName?: string): string {
  const start = source.indexOf(`  ${name}:`);
  assert.notEqual(start, -1, `Compose should define ${name}`);
  const end = nextName ? source.indexOf(`  ${nextName}:`, start + 1) : source.indexOf('\nvolumes:', start + 1);
  return source.slice(start, end === -1 ? undefined : end);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
