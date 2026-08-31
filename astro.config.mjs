// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

import react from '@astrojs/react';

import tailwindcss from '@tailwindcss/vite';
import {
  createAllowedDomain,
  resolveRequestBodyLimit,
  resolveSiteOrigin,
} from './src/lib/config/site-origin.mjs';

const siteOrigin = resolveSiteOrigin(process.env);

// https://astro.build/config
export default defineConfig({
  site: siteOrigin.origin,
  output: 'server',
  adapter: node({
    mode: 'standalone',
    bodySizeLimit: resolveRequestBodyLimit(process.env),
  }),
  integrations: [react()],
  security: {
    allowedDomains: [createAllowedDomain(siteOrigin)],
  },

  vite: {
    define: {
      __CORVINE_SITE_URL__: JSON.stringify(siteOrigin.origin),
    },
    plugins: [tailwindcss()]
  }
});
