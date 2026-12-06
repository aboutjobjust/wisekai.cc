import fs from 'node:fs';
import path from 'node:path';
import sitemap from '@astrojs/sitemap';
import solidJs from '@astrojs/solid-js';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import { parse as parseYaml } from 'yaml';

const SITE_ORIGIN = 'https://wisekai.cc';

function buildLastmodMap() {
  const streamsDir = path.resolve('src/data/streams');
  const lastmod = new Map();
  let latestSite = '';

  const bump = (key, date) => {
    if (!date) return;
    const prev = lastmod.get(key);
    if (!prev || date > prev) lastmod.set(key, date);
  };

  for (const file of fs.readdirSync(streamsDir)) {
    if (!file.endsWith('.yaml')) continue;
    const data = parseYaml(fs.readFileSync(path.join(streamsDir, file), 'utf-8'));
    const streamId = data?.id;
    if (!streamId) continue;

    let streamLatest = data.publishedAt || '';
    for (const v of data.voices ?? []) {
      const voiceDate = v.updatedAt || v.createdAt || streamLatest;
      if (voiceDate) {
        bump(`${SITE_ORIGIN}/voices/${streamId}/${v.id}/`, voiceDate);
        if (voiceDate > streamLatest) streamLatest = voiceDate;
        if (voiceDate > latestSite) latestSite = voiceDate;
        for (const tagId of v.tags ?? []) {
          bump(`${SITE_ORIGIN}/tags/${tagId}/`, voiceDate);
        }
      }
    }
    if (streamLatest) {
      bump(`${SITE_ORIGIN}/streams/${streamId}/`, streamLatest);
      if (streamLatest > latestSite) latestSite = streamLatest;
    }
  }

  if (latestSite) {
    bump(`${SITE_ORIGIN}/`, latestSite);
    bump(`${SITE_ORIGIN}/ranking/`, latestSite);
    bump(`${SITE_ORIGIN}/streams/`, latestSite);
    bump(`${SITE_ORIGIN}/sitemap/`, latestSite);
  }
  return lastmod;
}

const lastmodMap = buildLastmodMap();

/**
 * Local astro dev / preview stub for Worker write endpoints (/api/*)
 * so local previews & Lighthouse runs never emit 404 console errors.
 * Production and `wrangler dev` serve /api/* via worker/index.ts.
 */
function localStatsApiStubPlugin() {
  const apiPaths = new Set(['/api/play', '/api/favorite', '/api/favorites']);
  const middleware = (req, res, next) => {
    const pathname = (req.url || '').split('?')[0];
    if (apiPaths.has(pathname) && (req.method === 'POST' || req.method === 'PUT')) {
      res.statusCode = 204;
      res.setHeader('Cache-Control', 'no-store');
      res.end();
      return;
    }
    next();
  };
  return {
    name: 'wisekai-local-stats-api-stub',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  site: SITE_ORIGIN,
  trailingSlash: 'always',
  compressHTML: true,
  build: {
    inlineStylesheets: 'always',
  },
  integrations: [
    solidJs(),
    sitemap({
      filter: (page) => !page.endsWith('/offline/'),
      namespaces: {
        news: false,
        xhtml: false,
        image: false,
        video: false,
      },
      serialize(item) {
        const date = lastmodMap.get(item.url);
        if (date) {
          item.lastmod = date;
        }
        return item;
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss(), localStatsApiStubPlugin()],
  },
});
