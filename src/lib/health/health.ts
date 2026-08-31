import { collectRuntimeConfigIssues } from '../config/runtime.ts';
import { getContentDatabase } from '../db/runtime.ts';

export interface ReadinessChecks {
  database: boolean;
  media: boolean;
}

export interface ReadinessResult {
  status: 'ok' | 'not_ready';
  checks: ReadinessChecks;
}

export interface ReadinessDependencies {
  database: () => Promise<void>;
  media: () => boolean;
}

export function liveHealthResponse(): Response {
  return healthResponse({ status: 'ok' });
}

export async function checkReadiness(
  dependencies: ReadinessDependencies = runtimeReadinessDependencies(),
): Promise<ReadinessResult> {
  let database = true;

  try {
    await dependencies.database();
  } catch {
    database = false;
  }

  const media = dependencies.media();

  return {
    status: database && media ? 'ok' : 'not_ready',
    checks: { database, media },
  };
}

export function readinessResponse(result: ReadinessResult): Response {
  return healthResponse(result, result.status === 'ok' ? 200 : 503);
}

export async function runtimeReadiness(): Promise<ReadinessResult> {
  return checkReadiness();
}

function runtimeReadinessDependencies(): ReadinessDependencies {
  return {
    database: async () => {
      const database = await getContentDatabase();
      await database.client.execute('SELECT 1');
    },
    media: () => collectRuntimeConfigIssues(process.env, ['media']).length === 0,
  };
}

function healthResponse(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}
