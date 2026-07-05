import type { APIRoute } from 'astro';
import { loadAdminShellPageData } from '../../../lib/admin/admin-shell-loader.ts';
import { requireAdminSession } from '../../../lib/auth/require-admin.ts';
import { privateCacheHeaders } from '../../../lib/http/cache.ts';

export const GET: APIRoute = async ({ cookies, request }) => {
  const session = await requireAdminSession(cookies);

  if (!session) {
    return Response.json(
      { error: 'Not authenticated' },
      { status: 401, headers: privateCacheHeaders() },
    );
  }

  const url = new URL(request.url);
  const path = url.searchParams.get('path') ?? '/admin/';

  if (path !== '/admin' && !path.startsWith('/admin/')) {
    return Response.json(
      { error: 'Admin shell path is required' },
      { status: 400, headers: privateCacheHeaders() },
    );
  }

  const pageData = await loadAdminShellPageData(path);

  return Response.json(pageData, {
    status: pageData.model.route.status,
    headers: privateCacheHeaders(),
  });
};
