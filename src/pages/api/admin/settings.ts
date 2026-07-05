import type { APIRoute } from 'astro';
import { requireAdminSession } from '../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../lib/auth/request-guard.ts';
import { getContentDatabase } from '../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../lib/http/cache.ts';
import {
  createSiteSettingsService,
  diagnoseSiteSettings,
  SiteSettingsValidationError,
} from '../../../lib/settings/site-settings.ts';

export const GET: APIRoute = async ({ cookies }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const settings = await createSiteSettingsService(await getContentDatabase()).getSettings();

  return Response.json({
    settings,
    diagnostics: diagnoseSiteSettings(settings),
  }, { headers: privateCacheHeaders() });
};

export const PATCH: APIRoute = async ({ cookies, request }) => {
  const forbidden = requireSameOriginRequest(request);

  if (forbidden) {
    return forbidden;
  }

  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json({ error: 'Not authenticated' }, {
      status: 401,
      headers: privateCacheHeaders(),
    });
  }

  const input = await request.json().catch(() => ({}));

  try {
    const settings = await createSiteSettingsService(await getContentDatabase()).updateSettings(input);
    return Response.json({
      settings,
      diagnostics: diagnoseSiteSettings(settings),
    }, { headers: privateCacheHeaders() });
  } catch (error) {
    if (error instanceof SiteSettingsValidationError) {
      return Response.json({
        error: error.message,
        issues: error.issues,
      }, {
        status: 400,
        headers: privateCacheHeaders(),
      });
    }

    throw error;
  }
};
