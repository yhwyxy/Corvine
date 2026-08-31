import type { APIRoute } from 'astro';
import { readinessResponse, runtimeReadiness } from '../../lib/health/health.ts';

export const GET: APIRoute = async () => readinessResponse(await runtimeReadiness());
