import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import zlib from 'node:zlib';
import { parseHTML } from 'linkedom';
import sharp from 'sharp';
import { parse as parseYaml } from 'yaml';

const DIST_DIR = path.resolve('dist');
const STREAMS_DIR = path.resolve('src/data/streams');
const SITE_ORIGIN = 'https://wisekai.cc';

function countCatalogEntries(): { streamCount: number; voiceCount: number } {
  const files = fs.readdirSync(STREAMS_DIR).filter((f) => f.endsWith('.yaml'));
  let voiceCount = 0;
  for (const file of files) {
    const data = parseYaml(fs.readFileSync(path.join(STREAMS_DIR, file), 'utf-8')) as {
      voices?: unknown[];
    };
    voiceCount += Array.isArray(data?.voices) ? data.voices.length : 0;
  }
  return { streamCount: files.length, voiceCount };
}

const { streamCount: EXPECTED_STREAM_COUNT, voiceCount: EXPECTED_VOICE_COUNT } =
  countCatalogEntries();

function walkHtmlFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkHtmlFiles(full));
    } else if (entry.name.endsWith('.html')) {
      results.push(full);
    }
  }
  return results.sort();
}

function toRoutePath(filePath: string): string {
  const rel = path.relative(DIST_DIR, filePath).replaceAll(path.sep, '/');
  if (rel === 'index.html') return '/';
  if (rel === '404.html') return '/404.html';
  if (rel.endsWith('/index.html')) return `/${rel.slice(0, -'index.html'.length)}`;
  return `/${rel}`;
}

function getAccessibleName(el: Element): string {
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel) return ariaLabel;
  const title = el.getAttribute('title')?.trim();
  if (title) return title;
  const text = el.textContent?.trim();
  if (text) return text;
  const imgAlt = el.querySelector('img[alt]')?.getAttribute('alt')?.trim();
  if (imgAlt) return imgAlt;
  return '';
}

const htmlFiles = walkHtmlFiles(DIST_DIR);
const pages = htmlFiles.map((file) => {
  const raw = fs.readFileSync(file, 'utf-8');
  const { document } = parseHTML(raw);
  return {
    file,
    route: toRoutePath(file),
    raw,
    document,
  };
});
const NOINDEX_ROUTES = new Set(['/404.html', '/offline/']);
const publicPages = pages.filter((p) => !NOINDEX_ROUTES.has(p.route));

describe('Build output & SEO integrity', () => {
  it('generates expected static pages including all catalog voices and streams', () => {
    assert.ok(
      pages.length >= EXPECTED_VOICE_COUNT + EXPECTED_STREAM_COUNT,
      `Expected >= ${EXPECTED_VOICE_COUNT + EXPECTED_STREAM_COUNT} HTML pages, got ${pages.length}`,
    );
    const voicePages = pages.filter((p) => p.route.startsWith('/voices/'));
    assert.equal(
      voicePages.length,
      EXPECTED_VOICE_COUNT,
      `All ${EXPECTED_VOICE_COUNT} voice detail pages must be generated`,
    );
    const streamPages = pages.filter(
      (p) => p.route.startsWith('/streams/') && p.route !== '/streams/',
    );
    assert.equal(
      streamPages.length,
      EXPECTED_STREAM_COUNT,
      `All ${EXPECTED_STREAM_COUNT} stream detail pages must be generated`,
    );
  });

  it('has unique, non-empty <title> and <meta name="description"> across all public pages', () => {
    const titles = new Map<string, string>();
    const descriptions = new Map<string, string>();

    for (const p of publicPages) {
      const title = p.document.querySelector('title')?.textContent?.trim() ?? '';
      assert.ok(title.length > 0 && title.length <= 120, `Invalid <title> on ${p.route}: "${title}"`);
      assert.ok(
        !titles.has(title),
        `Duplicate <title> "${title}" on ${p.route} and ${titles.get(title)}`,
      );
      titles.set(title, p.route);

      const desc =
        p.document.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() ?? '';
      assert.ok(
        desc.length >= 15 && desc.length <= 200,
        `Invalid meta description length (${desc.length}) on ${p.route}`,
      );
      assert.ok(
        !descriptions.has(desc),
        `Duplicate meta description on ${p.route} and ${descriptions.get(desc)}`,
      );
      descriptions.set(desc, p.route);
    }
  });

  it('has valid canonical URLs, OGP tags, Twitter Card, and existing og:image files', () => {
    for (const p of pages) {
      const canonical = p.document.querySelector('link[rel="canonical"]')?.getAttribute('href');
      if (NOINDEX_ROUTES.has(p.route)) {
        assert.equal(canonical, undefined, `Noindex page ${p.route} should not emit canonical`);
      } else {
        assert.equal(canonical, `${SITE_ORIGIN}${p.route}`, `Canonical mismatch on ${p.route}`);
        const robots = p.document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? '';
        assert.ok(
          robots.includes('max-image-preview:large'),
          `Public page ${p.route} should allow max-image-preview:large`,
        );
      }

      const requiredOg = [
        'og:site_name',
        'og:type',
        'og:url',
        'og:title',
        'og:description',
        'og:image',
        'og:image:width',
        'og:image:height',
        'og:image:type',
        'og:image:alt',
        'og:locale',
      ];
      for (const prop of requiredOg) {
        const val = p.document.querySelector(`meta[property="${prop}"]`)?.getAttribute('content');
        assert.ok(val && val.trim().length > 0, `Missing ${prop} on ${p.route}`);
      }

      if (p.route.startsWith('/voices/')) {
        const ogAudio = p.document.querySelector('meta[property="og:audio"]')?.getAttribute('content');
        assert.ok(ogAudio?.endsWith('.mp3'), `Missing og:audio on ${p.route}`);
        const ogAudioType = p.document
          .querySelector('meta[property="og:audio:type"]')
          ?.getAttribute('content');
        assert.equal(ogAudioType, 'audio/mpeg', `Missing og:audio:type on ${p.route}`);
      }

      const twCard = p.document.querySelector('meta[name="twitter:card"]')?.getAttribute('content');
      assert.equal(twCard, 'summary_large_image', `Missing twitter:card on ${p.route}`);
      for (const twName of ['twitter:title', 'twitter:description', 'twitter:image', 'twitter:image:alt']) {
        const val = p.document.querySelector(`meta[name="${twName}"]`)?.getAttribute('content');
        assert.ok(val && val.trim().length > 0, `Missing ${twName} on ${p.route}`);
      }

      const rssLink = p.document
        .querySelector('link[rel="alternate"][type="application/rss+xml"]')
        ?.getAttribute('href');
      assert.equal(rssLink, '/rss.xml', `Missing RSS link on ${p.route}`);

      const ogImage = p.document.querySelector('meta[property="og:image"]')?.getAttribute('content')!;
      assert.ok(ogImage.startsWith(SITE_ORIGIN), `og:image must be absolute on ${p.route}: ${ogImage}`);
      const ogFilePath = path.join(DIST_DIR, ogImage.slice(SITE_ORIGIN.length));
      assert.ok(fs.existsSync(ogFilePath), `og:image file does not exist: ${ogFilePath} (from ${p.route})`);
      assert.ok(fs.statSync(ogFilePath).size > 1000, `og:image looks empty: ${ogFilePath}`);
    }
  });

  it('renders voice, stream, and tag OGP images at 1200x630 with all four outer frame borders intact', async () => {
    const sampleOgFiles = [
      'voices/pre01/01.png',
      'voices/vol01/11.png',
      'voices/vol36/01.png',
      'voices/vol44/09.png',
      'streams/pre01.png',
      'streams/vol44.png',
      'tags/greeting.png',
      'tags/eccentric.png',
      'ranking.png',
    ];
    const isBlueBorder = (r: number, g: number, b: number) =>
      Math.abs(r - 30) <= 20 && Math.abs(g - 123) <= 20 && Math.abs(b - 232) <= 20;

    for (const rel of sampleOgFiles) {
      const filePath = path.join(DIST_DIR, 'og', rel);
      assert.ok(fs.existsSync(filePath), `Sample OGP image missing: ${filePath}`);
      const { data, info } = await sharp(filePath).raw().toBuffer({ resolveWithObject: true });
      assert.equal(info.width, 1200, `${rel} width must be 1200`);
      assert.equal(info.height, 630, `${rel} height must be 630`);

      const px = (x: number, y: number): [number, number, number] => {
        const i = (y * info.width + x) * info.channels;
        return [data[i], data[i + 1], data[i + 2]];
      };

      for (const [edge, x, y] of [
        ['top', 600, 5],
        ['bottom', 600, 625],
        ['left', 5, 315],
        ['right', 1195, 315],
      ] as const) {
        const [r, g, b] = px(x, y);
        assert.ok(
          isBlueBorder(r, g, b),
          `${rel} ${edge} border at (${x},${y}) is clipped/missing: rgb(${r},${g},${b})`,
        );
      }
    }
  });

  it('marks 404.html and offline page as noindex and emits clean sitemap with lastmod', () => {
    for (const route of NOINDEX_ROUTES) {
      const page = pages.find((p) => p.route === route);
      assert.ok(page, `${route} must exist`);
      const robotsMeta = page.document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? '';
      assert.ok(robotsMeta.includes('noindex'), `${route} must include noindex`);
    }

    const robotsTxt = fs.readFileSync(path.join(DIST_DIR, 'robots.txt'), 'utf-8');
    assert.ok(robotsTxt.includes('Sitemap: https://wisekai.cc/sitemap-index.xml'));

    const sitemapIndex = fs.readFileSync(path.join(DIST_DIR, 'sitemap-index.xml'), 'utf-8');
    assert.ok(sitemapIndex.includes('sitemap-0.xml'));

    const sitemap0 = fs.readFileSync(path.join(DIST_DIR, 'sitemap-0.xml'), 'utf-8');
    assert.ok(!sitemap0.includes('/404'), 'Sitemap must not include 404 page');
    assert.ok(!sitemap0.includes('/offline/'), 'Sitemap must not include offline page');
    assert.ok(!sitemap0.includes('xmlns:news'), 'Sitemap should not include unused news namespace');
    assert.ok(sitemap0.includes('<lastmod>'), 'Sitemap must include lastmod timestamps');
    assert.ok(sitemap0.includes(`${SITE_ORIGIN}/`), 'Sitemap must include root');
    assert.ok(sitemap0.includes(`${SITE_ORIGIN}/ranking/`), 'Sitemap must include /ranking/');
    assert.ok(sitemap0.includes(`${SITE_ORIGIN}/streams/`), 'Sitemap must include /streams/');
    assert.ok(sitemap0.includes(`${SITE_ORIGIN}/voices/pre01/01/`), 'Sitemap must include voice pages');
  });

  it('embeds valid JSON-LD structured data across all public pages', () => {
    const top = pages.find((p) => p.route === '/')!;
    const topLd = top.document.querySelector('script[type="application/ld+json"]')?.textContent;
    assert.ok(topLd, 'Top page must include JSON-LD');
    const topParsed = JSON.parse(topLd);
    assert.equal(topParsed['@type'], 'WebSite');
    assert.equal(topParsed.inLanguage, 'ja');
    assert.equal(topParsed.about?.['@type'], 'Person');

    const parseArrayLd = (route: string) => {
      const page = pages.find((p) => p.route === route)!;
      assert.ok(page, `Missing page ${route}`);
      const ld = page.document.querySelector('script[type="application/ld+json"]')?.textContent;
      assert.ok(ld, `Page ${route} must include JSON-LD`);
      const parsed = JSON.parse(ld);
      assert.ok(Array.isArray(parsed), `JSON-LD should be an array on ${route}`);
      return parsed as Array<Record<string, unknown>>;
    };

    const voicePages = pages.filter((p) => p.route.startsWith('/voices/'));
    for (const vp of voicePages) {
      const parsed = parseArrayLd(vp.route);
      const breadcrumb = parsed.find((item) => item['@type'] === 'BreadcrumbList') as
        | { itemListElement: Array<{ item: string }> }
        | undefined;
      assert.ok(breadcrumb, `Missing BreadcrumbList on ${vp.route}`);
      assert.equal(
        breadcrumb.itemListElement.length,
        4,
        `Voice BreadcrumbList must match 4-level UI breadcrumb on ${vp.route}`,
      );
      assert.equal(breadcrumb.itemListElement[1].item, `${SITE_ORIGIN}/streams/`);

      const audio = parsed.find((item) => item['@type'] === 'AudioObject') as
        | { duration: string; inLanguage: string; url: string; thumbnailUrl: string }
        | undefined;
      assert.ok(audio, `Missing AudioObject on ${vp.route}`);
      assert.match(audio.duration, /^PT(\d+M)?(\d+S)?$/, `Invalid ISO duration on ${vp.route}: ${audio.duration}`);
      assert.equal(audio.inLanguage, 'ja');
      assert.equal(audio.url, `${SITE_ORIGIN}${vp.route}`);
      assert.ok(audio.thumbnailUrl.startsWith(SITE_ORIGIN));
    }

    const streamsIndex = parseArrayLd('/streams/');
    assert.ok(streamsIndex.some((i) => i['@type'] === 'BreadcrumbList'));
    assert.ok(streamsIndex.some((i) => i['@type'] === 'CollectionPage'));

    const rankingPage = parseArrayLd('/ranking/');
    assert.ok(rankingPage.some((i) => i['@type'] === 'BreadcrumbList'));
    assert.ok(rankingPage.some((i) => i['@type'] === 'CollectionPage'));

    for (const sp of pages.filter((p) => p.route.startsWith('/streams/') && p.route !== '/streams/')) {
      const parsed = parseArrayLd(sp.route);
      const types = new Set(parsed.map((i) => i['@type']));
      assert.ok(types.has('BreadcrumbList'), `Missing BreadcrumbList on ${sp.route}`);
      assert.ok(types.has('CollectionPage'), `Missing CollectionPage on ${sp.route}`);
      assert.ok(types.has('VideoObject'), `Missing VideoObject on ${sp.route}`);
    }

    for (const tp of pages.filter((p) => p.route.startsWith('/tags/'))) {
      const parsed = parseArrayLd(tp.route);
      const types = new Set(parsed.map((i) => i['@type']));
      assert.ok(types.has('BreadcrumbList'), `Missing BreadcrumbList on ${tp.route}`);
      assert.ok(types.has('CollectionPage'), `Missing CollectionPage on ${tp.route}`);
    }

    assert.ok(parseArrayLd('/policy/').some((i) => i['@type'] === 'WebPage'));
    assert.ok(parseArrayLd('/sitemap/').some((i) => i['@type'] === 'WebPage'));
    assert.ok(parseArrayLd('/contact/').some((i) => i['@type'] === 'ContactPage'));
  });

  it('ships optimized favicons, PWA manifest + service worker, RSS feed, and llms.txt', async () => {
    const ico = fs.readFileSync(path.join(DIST_DIR, 'favicon.ico'));
    assert.equal(ico.readUInt16LE(4), 3, 'favicon.ico must embed 16, 32, and 48px icons');

    const fav48Meta = await sharp(path.join(DIST_DIR, 'favicon-48.png')).metadata();
    assert.equal(fav48Meta.width, 48);
    assert.equal(fav48Meta.height, 48);

    const manifest = JSON.parse(
      fs.readFileSync(path.join(DIST_DIR, 'manifest.webmanifest'), 'utf-8'),
    ) as {
      id: string;
      lang: string;
      background_color: string;
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
      shortcuts: Array<{ url: string }>;
    };
    assert.equal(manifest.id, '/');
    assert.equal(manifest.lang, 'ja');
    assert.equal(manifest.background_color, '#f7f9fc');
    assert.ok(manifest.icons.some((i) => i.purpose === 'maskable' && i.sizes === '512x512'));
    assert.ok(manifest.shortcuts.length >= 1);
    for (const icon of manifest.icons) {
      const iconPath = path.join(DIST_DIR, icon.src);
      assert.ok(fs.existsSync(iconPath), `Manifest icon missing: ${icon.src}`);
    }

    const sw = fs.readFileSync(path.join(DIST_DIR, 'sw.js'), 'utf-8');
    assert.ok(sw.includes('/offline/'), 'Service worker must precache /offline/');

    const rss = fs.readFileSync(path.join(DIST_DIR, 'rss.xml'), 'utf-8');
    assert.ok(rss.includes('<rss version="2.0"'));
    assert.ok(rss.includes('https://wisekai.cc/rss.xml'));
    const itemCount = (rss.match(/<item>/g) ?? []).length;
    assert.equal(itemCount, EXPECTED_STREAM_COUNT, 'RSS feed should include all streams');

    const llms = fs.readFileSync(path.join(DIST_DIR, 'llms.txt'), 'utf-8');
    assert.ok(llms.includes('# ヰ世界情緒ボタン'));
    assert.ok(llms.includes('https://wisekai.cc/rss.xml'));
    assert.ok(llms.includes('https://wisekai.cc/streams/vol44/'));
  });
});

describe('Semantic HTML & Accessibility', () => {
  it('enforces lang="ja", landmarks, skip link, and single <h1> per page', () => {
    for (const p of pages) {
      const htmlEl = p.document.querySelector('html');
      assert.equal(htmlEl?.getAttribute('lang'), 'ja', `Missing lang="ja" on ${p.route}`);
      assert.ok(p.document.querySelector('header'), `Missing <header> on ${p.route}`);
      assert.ok(p.document.querySelector('nav'), `Missing <nav> on ${p.route}`);
      assert.ok(p.document.querySelector('main#main-content'), `Missing <main id="main-content"> on ${p.route}`);
      assert.ok(p.document.querySelector('footer'), `Missing <footer> on ${p.route}`);
      assert.ok(p.document.querySelector('a[href="#main-content"]'), `Missing skip link on ${p.route}`);

      const h1s = p.document.querySelectorAll('h1');
      assert.equal(h1s.length, 1, `Expected exactly 1 <h1> on ${p.route}, got ${h1s.length}`);
      assert.ok(h1s[0].textContent?.trim(), `Empty <h1> on ${p.route}`);
    }
  });

  it('maintains valid heading hierarchy without skipped levels', () => {
    for (const p of pages) {
      const headings = Array.from(p.document.querySelectorAll('h1, h2, h3, h4, h5, h6'));
      let prevLevel = 0;
      for (const h of headings) {
        const level = Number(h.tagName.slice(1));
        if (prevLevel > 0) {
          assert.ok(
            level <= prevLevel + 1,
            `Heading level jumped from h${prevLevel} to h${level} on ${p.route} ("${h.textContent?.trim()}")`,
          );
        }
        prevLevel = level;
      }
    }
  });

  it('ensures all images have alt and explicit width/height attributes', () => {
    for (const p of pages) {
      for (const img of Array.from(p.document.querySelectorAll('img'))) {
        assert.ok(img.hasAttribute('alt'), `<img> missing alt attribute on ${p.route}: ${img.outerHTML}`);
        assert.ok(img.hasAttribute('width'), `<img> missing width on ${p.route}: ${img.outerHTML}`);
        assert.ok(img.hasAttribute('height'), `<img> missing height on ${p.route}: ${img.outerHTML}`);
      }
    }
  });

  it('ensures all interactive buttons and links have accessible names and safe external rel', () => {
    for (const p of pages) {
      for (const btn of Array.from(p.document.querySelectorAll('button'))) {
        const name = getAccessibleName(btn);
        assert.ok(name.length > 0, `<button> missing accessible name on ${p.route}: ${btn.outerHTML}`);
      }
      for (const a of Array.from(p.document.querySelectorAll('a'))) {
        const name = getAccessibleName(a);
        assert.ok(name.length > 0, `<a> missing accessible name on ${p.route}: ${a.outerHTML}`);
        if (a.getAttribute('target') === '_blank') {
          const rel = a.getAttribute('rel') ?? '';
          assert.ok(
            rel.includes('noopener') && rel.includes('noreferrer'),
            `External link missing rel="noopener noreferrer" on ${p.route}: ${a.outerHTML}`,
          );
        }
      }
    }
  });

  it('has no duplicate id attributes within any page and valid <time> datetime', () => {
    for (const p of pages) {
      const seenIds = new Set<string>();
      for (const el of Array.from(p.document.querySelectorAll('[id]'))) {
        const id = el.getAttribute('id')!;
        assert.ok(!seenIds.has(id), `Duplicate id="${id}" on ${p.route}`);
        seenIds.add(id);
      }

      for (const timeEl of Array.from(p.document.querySelectorAll('time'))) {
        const dt = timeEl.getAttribute('datetime') ?? '';
        assert.match(dt, /^\d{4}-\d{2}-\d{2}/, `Invalid <time datetime="${dt}"> on ${p.route}`);
      }
    }
  });
});

describe('Performance budget (Abe Hiroshi speed target)', () => {
  it('inlines CSS (0 external stylesheets), uses 0 external web fonts, and defers YouTube iframes', () => {
    for (const p of pages) {
      assert.equal(
        p.document.querySelectorAll('link[rel="stylesheet"]').length,
        0,
        `Found render-blocking stylesheet on ${p.route}`,
      );
      assert.ok(
        !p.raw.includes('fonts.googleapis.com') && !p.raw.includes('fonts.gstatic.com'),
        `Found external Google Fonts reference on ${p.route}`,
      );
      assert.equal(
        p.document.querySelectorAll('iframe').length,
        0,
        `Found eager <iframe> on ${p.route} (must use click-to-load facade)`,
      );
      assert.equal(
        p.document.querySelectorAll('audio').length,
        0,
        `Found eager <audio> element on ${p.route}`,
      );
    }
  });

  it('keeps HTML gzip sizes within tight budgets', () => {
    const topRaw = fs.readFileSync(path.join(DIST_DIR, 'index.html'));
    const topGz = zlib.gzipSync(topRaw).length;
    const topBudget = 22_000 + EXPECTED_VOICE_COUNT * 110;
    assert.ok(
      topGz <= topBudget,
      `index.html gzip (${topGz}B) exceeded ${Math.round(topBudget / 1000)}KB budget for ${EXPECTED_VOICE_COUNT} voices`,
    );

    const policyRaw = fs.readFileSync(path.join(DIST_DIR, 'policy/index.html'));
    const policyGz = zlib.gzipSync(policyRaw).length;
    assert.ok(policyGz <= 16_000, `policy/index.html gzip (${policyGz}B) exceeded 16KB budget`);
  });

  it('ships valid Cloudflare _redirects and _headers', () => {
    const redirects = fs.readFileSync(path.join(DIST_DIR, '_redirects'), 'utf-8');
    assert.ok(redirects.includes('/voice/* /voices/:splat 301'));
    assert.ok(redirects.includes('/voice/ogp/* /og/voices/:splat 301'));
    assert.ok(redirects.includes('/tag/* /tags/:splat 301'));
    assert.ok(redirects.includes('/sitemap.xml /sitemap-index.xml 301'));

    const headers = fs.readFileSync(path.join(DIST_DIR, '_headers'), 'utf-8');
    assert.ok(headers.includes('X-Content-Type-Options: nosniff'));
    assert.ok(headers.includes('immutable'));
    assert.ok(headers.includes('/sw.js\n  Cache-Control: no-cache'));
    assert.ok(headers.includes('application/manifest+json'));
  });
});
