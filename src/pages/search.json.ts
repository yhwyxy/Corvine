import type { APIRoute } from 'astro';
import { createPublicSearchItems } from '../lib/content/search-service.ts';
import { getContentRepository } from '../lib/db/runtime.ts';
import { publicListCacheHeaders } from '../lib/http/cache.ts';

export const GET: APIRoute = async () => {
  const repository = await getContentRepository();
  const content = await Promise.all([
    repository.listContent('post'),
    repository.listContent('knowledge'),
    repository.listContent('dynamic'),
  ]);

  return Response.json({ items: createPublicSearchItems(content.flat()) }, {
    headers: publicListCacheHeaders({
      tags: ['search', 'content-type:post', 'content-type:knowledge', 'content-type:dynamic'],
    }),
  });
};

