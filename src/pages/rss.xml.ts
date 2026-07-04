import type { APIRoute } from 'astro';
import { createRssXml } from '../lib/content/feed.ts';
import { getContentRepository } from '../lib/db/runtime.ts';
import { publicListCacheHeaders } from '../lib/http/cache.ts';

export const GET: APIRoute = async () => {
  const content = await getAllPublicContent();

  return new Response(createRssXml(content), {
    headers: {
      ...publicListCacheHeaders({ tags: ['rss'] }),
      'Content-Type': 'application/rss+xml; charset=utf-8',
    },
  });
};

async function getAllPublicContent() {
  const repository = await getContentRepository();
  const content = await Promise.all([
    repository.listContent('post'),
    repository.listContent('knowledge'),
    repository.listContent('dynamic'),
  ]);

  return content.flat();
}

