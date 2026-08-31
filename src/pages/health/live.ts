import type { APIRoute } from 'astro';
import { liveHealthResponse } from '../../lib/health/health.ts';

export const GET: APIRoute = () => liveHealthResponse();
