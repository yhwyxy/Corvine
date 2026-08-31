// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

import react from '@astrojs/react';

import tailwindcss from '@tailwindcss/vite';
import { createAllowedDomain, resolveSiteOrigin } from './src/lib/config/site-origin.mjs';

const siteOrigin = resolveSiteOrigin(process.env);

// https://astro.build/config
export default defineConfig({
  site: siteOrigin.origin,
  output: 'server',
  adapter: node({
    mode: 'standalone'
  }),
  integrations: [react()],
  security: {
    allowedDomains: [createAllowedDomain(siteOrigin)],
  },

  vite: {
    plugins: [tailwindcss()]
  }
});
