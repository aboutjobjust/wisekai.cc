/**
 * Lighthouse audit script using Playwright's Chromium binary.
 *
 * Usage:
 *   npm run audit:lighthouse
 *   BASE_URL=http://127.0.0.1:4321 npm run audit:lighthouse
 */

import lighthouse from 'lighthouse';
import { chromium } from 'playwright';

const BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:4321';
const ROUTES = ['/', '/ranking/', '/voices/pre01/01/', '/streams/', '/policy/'];

interface AuditSummary {
  route: string;
  preset: 'mobile' | 'desktop';
  scores: Record<string, number>;
  metrics: Record<string, string>;
  failedAudits: string[];
}

async function runAudit() {
  const browser = await chromium.launch({
    headless: true,
    args: ['--remote-debugging-port=9222', '--no-sandbox', '--disable-gpu'],
  });

  const summaries: AuditSummary[] = [];

  try {
    for (const preset of ['mobile', 'desktop'] as const) {
      for (const route of ROUTES) {
        const url = `${BASE_URL}${route}`;
        const result = await lighthouse(url, {
          port: 9222,
          output: 'json',
          logLevel: 'error',
          onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
          formFactor: preset,
          screenEmulation:
            preset === 'desktop'
              ? { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false }
              : undefined,
          throttling:
            preset === 'desktop'
              ? {
                  rttMs: 40,
                  throughputKbps: 10240,
                  cpuSlowdownMultiplier: 1,
                  requestLatencyMs: 0,
                  downloadThroughputKbps: 0,
                  uploadThroughputKbps: 0,
                }
              : undefined,
          throttlingMethod: 'simulate',
        });

        if (!result?.lhr) {
          throw new Error(`Lighthouse returned empty result for ${url}`);
        }

        const { categories, audits } = result.lhr;
        const scores = {
          performance: Math.round((categories.performance?.score ?? 0) * 100),
          accessibility: Math.round((categories.accessibility?.score ?? 0) * 100),
          'best-practices': Math.round((categories['best-practices']?.score ?? 0) * 100),
          seo: Math.round((categories.seo?.score ?? 0) * 100),
        };

        const metrics = {
          FCP: audits['first-contentful-paint']?.displayValue ?? '-',
          LCP: audits['largest-contentful-paint']?.displayValue ?? '-',
          TBT: audits['total-blocking-time']?.displayValue ?? '-',
          CLS: audits['cumulative-layout-shift']?.displayValue ?? '-',
          SI: audits['speed-index']?.displayValue ?? '-',
        };

        const failedAudits: string[] = [];
        for (const cat of Object.values(categories)) {
          for (const ref of cat.auditRefs) {
            if (ref.weight <= 0) continue;
            const a = audits[ref.id];
            if (a && a.score !== null && a.score < 1) {
              failedAudits.push(`[${cat.id}] ${ref.id} (${Math.round(a.score * 100)}): ${a.title}`);
            }
          }
        }

        summaries.push({ route, preset, scores, metrics, failedAudits });
      }
    }
  } finally {
    await browser.close();
  }

  console.log('\n=== Lighthouse Audit Summary ===');
  for (const s of summaries) {
    console.log(
      `\n[${s.preset.toUpperCase()}] ${s.route}\n` +
        `  Scores : Perf=${s.scores.performance}  A11y=${s.scores.accessibility}  BP=${s.scores['best-practices']}  SEO=${s.scores.seo}\n` +
        `  Metrics: FCP=${s.metrics.FCP}  LCP=${s.metrics.LCP}  TBT=${s.metrics.TBT}  CLS=${s.metrics.CLS}  SI=${s.metrics.SI}`,
    );
    if (s.failedAudits.length > 0) {
      console.log('  Issues :');
      for (const issue of s.failedAudits) {
        console.log(`    - ${issue}`);
      }
    }
  }
}

runAudit().catch((err) => {
  console.error(err);
  process.exit(1);
});
