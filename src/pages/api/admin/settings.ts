import type { APIRoute, APIContext } from 'astro';
import { createAdminAuth } from '../../../lib/auth/admin-auth.ts';
import { getAdminSessionToken } from '../../../lib/auth/cookies.ts';
import { requireSameOriginRequest } from '../../../lib/auth/request-guard.ts';
import { migrateContentDatabase, type ContentDatabase } from '../../../lib/db/client.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../lib/http/cache.ts';
import {
  createSiteSettingsService,
  SiteSettingsValidationError,
} from '../../../lib/settings/site-settings.ts';

async function resolveDatabase(context: APIContext): Promise<ContentDatabase> {
  const injected = (context.locals as { database?: ContentDatabase }).database;
  if (injected) {
    return injected;
  }

  const database = await getContentDatabase();
  await migrateContentDatabase(database);
  return database;
}

async function requireAdminSession(context: APIContext, database: ContentDatabase) {
  const token = getAdminSessionToken(context.cookies);
  if (!token) {
    return undefined;
  }

  return createAdminAuth(database).getSession(token);
}

function unauthorizedResponse() {
  return Response.json({ error: 'Not authenticated' }, {
    status: 401,
    headers: privateCacheHeaders(),
  });
}

export const GET: APIRoute = async (context) => {
  const blocked = requireSameOriginRequest(context.request);
  if (blocked) {
    return blocked;
  }

  const database = await resolveDatabase(context);
  const session = await requireAdminSession(context, database);
  if (!session) {
    return unauthorizedResponse();
  }

  const settings = await createSiteSettingsService(database).getSettings();
  return Response.json(settings, { headers: privateCacheHeaders() });
};

export const POST: APIRoute = async (context) => {
  const blocked = requireSameOriginRequest(context.request);
  if (blocked) {
    return blocked;
  }

  const database = await resolveDatabase(context);
  const session = await requireAdminSession(context, database);
  if (!session) {
    return unauthorizedResponse();
  }

  const input = await context.request.json().catch(() => null);
  try {
    const saved = await createSiteSettingsService(database).updateSettings(input);
    return Response.json(saved, { headers: privateCacheHeaders() });
  } catch (error) {
    if (error instanceof SiteSettingsValidationError) {
      return Response.json(
        { error: 'validation_failed', issues: error.issues },
        { status: 400, headers: privateCacheHeaders() },
      );
    }
    throw error;
  }
};
