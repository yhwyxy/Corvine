import type { APIRoute } from 'astro';
import { createSitemapXml } from '../lib/content/feed.ts';
import { getContentRepository } from '../lib/db/runtime.ts';
import { publicListCacheHeaders } from '../lib/http/cache.ts';

export const GET: APIRoute = async () => {
  const repository = await getContentRepository();
  const content = await Promise.all([
    repository.listContent('post'),
    repository.listContent('knowledge'),
    repository.listContent('dynamic'),
  ]);

  return new Response(createSitemapXml(content.flat()), {
    headers: {
      ...publicListCacheHeaders({ tags: ['sitemap'] }),
      'Content-Type': 'application/xml; charset=utf-8',
    },
  });
};

