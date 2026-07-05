#!/usr/bin/env node
import { createCachePurgeWorker } from '../src/lib/cache/cache-purge-worker.ts';
import { getContentDatabase } from '../src/lib/db/runtime.ts';
import { createJobWorkerRuntime } from '../src/lib/jobs/worker-runtime.ts';

const args = new Set(process.argv.slice(2));
const once = args.has('--once');
const idleDelayMs = readNumberArg('--idle-delay-ms') ?? 1000;
const database = await getContentDatabase();
const cacheWorker = createCachePurgeWorker(database, {
  workerId: process.env.CORVINE_WORKER_ID ?? `corvine-worker-${crypto.randomUUID()}`,
  leaseSeconds: readNumberEnv('CORVINE_WORKER_LEASE_SECONDS') ?? 30,
  retryDelaySeconds: readNumberEnv('CORVINE_WORKER_RETRY_DELAY_SECONDS') ?? 60,
});
const runtime = createJobWorkerRuntime({
  workers: [{ name: 'cache-purge', runOnce: () => cacheWorker.runOnce() }],
  idleDelayMs,
});

if (once) {
  const result = await runtime.runOnce();
  console.log(JSON.stringify(result));
  database.client.close();
} else {
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  process.once('SIGTERM', () => controller.abort());
  const result = await runtime.runDaemon({ signal: controller.signal });
  console.log(JSON.stringify(result));
  database.client.close();
}

function readNumberArg(name) {
  const prefix = `${name}=`;
  const value = process.argv.slice(2).find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
  if (!value) {
    return undefined;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function readNumberEnv(name) {
  const value = process.env[name];
  if (!value) {
    return undefined;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}
