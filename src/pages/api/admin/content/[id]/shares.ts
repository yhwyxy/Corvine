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

  if (!params.id) {
    return Response.json({ error: 'Content id is required' }, {
      status: 400,
      headers: privateCacheHeaders(),
    });
  }

  const input = isFormRequest(request)
    ? createShareInputFromForm(await request.formData())
    : await request.json().catch(() => ({}));
  const database = await getContentDatabase();
  const shareService = createContentShareService(database);

  try {
    const share = await shareService.createShare(params.id, input);

    await createAuditLogService(database).recordAuditLog({
      action: 'share.create',
      outcome: 'success',
      actorId: session.user.id,
      actorEmail: session.user.email,
      entityType: 'share',
      entityId: share.shareCode,
      metadata: { contentId: share.contentId },
      ...getAuditRequestContext(request, clientAddress),
    });

    if (isFormRequest(request)) {
      return new Response(null, {
        status: 303,
        headers: {
          ...privateCacheHeaders(),
          Location: input.redirectTo ?? `/admin/content/${params.id}/shares/`,
        },
      });
    }

    return Response.json({ share }, {
      status: 201,
      headers: privateCacheHeaders(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Share could not be created';
    const status = message.startsWith('Content not found') ? 404 : 400;

    return Response.json({ error: message }, {
      status,
      headers: privateCacheHeaders(),
    });
  }
};

interface ShareFormInput {
  password?: string;
  expiresAt?: string;
  listed?: boolean;
  redirectTo?: string;
}

function isFormRequest(request: Request): boolean {
  const contentType = request.headers.get('content-type') ?? '';
  return (
    contentType.includes('application/x-www-form-urlencoded') ||
    contentType.includes('multipart/form-data')
  );
}

function createShareInputFromForm(form: FormData): ShareFormInput {
  const password = form.get('password');
  const expiresAt = form.get('expiresAt');
  const listed = form.get('listed');
  const redirectTo = form.get('redirectTo');

  return {
    password: typeof password === 'string' && password.length > 0 ? password : undefined,
    expiresAt: typeof expiresAt === 'string' && expiresAt.length > 0 ? expiresAt : undefined,
    listed: listed === 'true',
    redirectTo: typeof redirectTo === 'string' && redirectTo.length > 0 ? redirectTo : undefined,
  };
}
