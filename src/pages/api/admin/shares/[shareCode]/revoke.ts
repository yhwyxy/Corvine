import type { APIRoute } from 'astro';
import { createAuditLogService, getAuditRequestContext } from '../../../../../lib/audit/audit-log.ts';
import { requireAdminSession } from '../../../../../lib/auth/require-admin.ts';
import { requireSameOriginRequest } from '../../../../../lib/auth/request-guard.ts';
import { createContentShareService } from '../../../../../lib/content/share-service.ts';
import { getContentDatabase } from '../../../../../lib/db/runtime.ts';
import { privateCacheHeaders } from '../../../../../lib/http/cache.ts';

export const POST: APIRoute = async ({ clientAddress, cookies, params, request }) => {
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

  if (!params.shareCode) {
    return Response.json({ error: 'Share code is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const database = await getContentDatabase();
  const shareService = createContentShareService(database);
  const share = await shareService.revokeShare(params.shareCode);

  if (!share) {
    return Response.json({ error: 'Share not found' }, {
      status: 404,
      headers: privateCacheHeaders(),
    });
  }

  await createAuditLogService(database).recordAuditLog({
    action: 'share.revoke',
    outcome: 'success',
    actorId: session.user.id,
    actorEmail: session.user.email,
    entityType: 'share',
    entityId: share.shareCode,
    metadata: { contentId: share.contentId },
    ...getAuditRequestContext(request, clientAddress),
  });

  if (isFormRequest(request)) {
    const form = await request.formData();
    const redirectTo = form.get('redirectTo');

    return new Response(null, {
      status: 303,
      headers: {
        ...privateCacheHeaders(),
        Location: typeof redirectTo === 'string' ? redirectTo : '/admin/content/',
      },
    });
  }

  return Response.json({ share }, {
    headers: privateCacheHeaders(),
  });
};

function isFormRequest(request: Request | undefined): request is Request {
  if (!request) {
    return false;
  }

  const contentType = request.headers.get('content-type') ?? '';
  return (
    contentType.includes('application/x-www-form-urlencoded') ||
    contentType.includes('multipart/form-data')
  );
}
