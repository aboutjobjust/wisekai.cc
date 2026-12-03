import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:4321';
const OUT_DIR = process.env.SCREENSHOT_DIR ?? '';

if (OUT_DIR) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const audioRequestsOnLoad: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('request', (req) => {
    if (req.url().includes('r2.wisekai.cc') || req.url().endsWith('.mp3')) {
      audioRequestsOnLoad.push(req.url());
    }
  });

  // 1. Top page (Light mode, Desktop)
  await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
  assert.equal(
    audioRequestsOnLoad.length,
    0,
    `Expected 0 audio requests on initial load, got ${audioRequestsOnLoad.length}`,
  );
  if (OUT_DIR) {
    await page.screenshot({ path: path.join(OUT_DIR, 'top-desktop-light.png') });
  }

  // 2. Test search ("ゴミダス" katakana matching half-width "ｺﾞﾐﾀﾞｽッ")
  const searchInput = page.locator('input[type="search"]');
  await searchInput.fill('ゴミダス');
  await page.waitForTimeout(150);
  const countText = await page.locator('[aria-live="polite"]').textContent();
  console.log('Search "ゴミダス" status:', countText?.trim());
  assert.ok(countText?.includes('7 / 122'), `Expected 7 matches for ゴミダス, got: ${countText}`);

  // Verify URL query sync
  assert.ok(page.url().includes('q='), `Expected URL to sync query param, got: ${page.url()}`);

  // Clear search
  await searchInput.fill('');
  await page.waitForTimeout(100);

  // 3. Click first voice button -> bottom player appears + favorite toggle
  const firstPlayBtn = page.locator('.vc-play').first();
  await firstPlayBtn.click();
  await page.waitForTimeout(250);
  const playerVisible = await page.locator('aside[aria-label="再生コントローラー"]').isVisible();
  assert.ok(playerVisible, 'Bottom player bar should appear after clicking a voice button');
  if (OUT_DIR) {
    await page.screenshot({ path: path.join(OUT_DIR, 'top-desktop-playing.png') });
  }

  // 4. Toggle dark mode (Anemone) + verify favicon switches & header layout stability
  const lightBtnBox = await page.locator('#theme-toggle').boundingBox();
  const lightNavBox = await page.locator('header nav').boundingBox();
  await page.locator('#theme-toggle').click();
  await page.waitForTimeout(400);
  const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  assert.ok(isDark, 'Dark mode should activate on toggle');
  const darkFavHref = await page.locator('#favicon-svg').getAttribute('href');
  assert.equal(darkFavHref, '/favicon-anemone.svg', 'Favicon should switch to Anemone in dark mode');
  const darkBtnBox = await page.locator('#theme-toggle').boundingBox();
  const darkNavBox = await page.locator('header nav').boundingBox();
  assert.equal(lightBtnBox?.width, darkBtnBox?.width, 'Theme toggle width must stay stable across theme switch');
  assert.equal(lightNavBox?.x, darkNavBox?.x, 'Header nav must not shift on theme switch');
  if (OUT_DIR) {
    await page.screenshot({ path: path.join(OUT_DIR, 'top-desktop-dark.png') });
  }

  // Reset to light mode (Nemophila)
  await page.locator('#theme-toggle').click();
  await page.waitForTimeout(100);
  const lightFavHref = await page.locator('#favicon-svg').getAttribute('href');
  assert.equal(lightFavHref, '/favicon-nemophila.svg', 'Favicon should switch to Nemophila in light mode');

  if (OUT_DIR) {
    await page.locator('#artist-heading').scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(OUT_DIR, 'artist-card-desktop.png') });
  }

  // 5. Voice detail page
  await page.goto(`${BASE_URL}/voices/pre01/01/`, { waitUntil: 'networkidle' });
  const detailH1 = await page.locator('h1').textContent();
  assert.equal(detailH1?.trim(), '生麦生米生卵');
  if (OUT_DIR) {
    await page.screenshot({ path: path.join(OUT_DIR, 'voice-detail-desktop.png') });
  }

  // 6. Streams archive & stream detail page
  await page.goto(`${BASE_URL}/streams/`, { waitUntil: 'networkidle' });
  const streamCards = await page.locator('main ul li a').count();
  assert.equal(streamCards, 12, `Expected 12 stream cards, got ${streamCards}`);
  if (OUT_DIR) {
    await page.screenshot({ path: path.join(OUT_DIR, 'streams-desktop.png') });
  }

  await page.goto(`${BASE_URL}/streams/vol01/`, { waitUntil: 'networkidle' });
  const streamYtCount = await page.locator('.lite-yt').count();
  assert.equal(streamYtCount, 1, 'Stream detail page should render LiteYouTube embed');
  if (OUT_DIR) {
    await page.screenshot({ path: path.join(OUT_DIR, 'stream-detail-desktop.png') });
  }

  // 7. Mobile viewport (390x844)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  assert.equal(hasHorizontalOverflow, false, 'Mobile page must not have horizontal overflow');
  if (OUT_DIR) {
    await page.screenshot({ path: path.join(OUT_DIR, 'top-mobile-light.png') });
  }

  assert.equal(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join('; ')}`);
  console.log('UI & interaction verification PASSED! Console errors:', consoleErrors.length);
} finally {
  await browser.close();
}
