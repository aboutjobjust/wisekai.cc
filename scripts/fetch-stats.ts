/**
 * Fetches aggregated play & favorite counts from Cloudflare D1 and writes
 * a build-time snapshot to .astro/play-stats.json for SSG.
 *
 * Modes:
 *   node scripts/fetch-stats.ts            # Uses CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID if present; otherwise writes empty snapshot
 *   node scripts/fetch-stats.ts --strict   # Fails with exit code 1 if remote D1 fetch fails
 *   node scripts/fetch-stats.ts --local    # Reads from local Miniflare D1 via wrangler
 *   node scripts/fetch-stats.ts --remote   # Reads from remote D1 via wrangler OAuth (or API token if set)
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

interface PlayStatsSnapshot {
  updatedAt: string | null;
  playsAll: Record<string, number>;
  plays7d: Record<string, number>;
  plays30d: Record<string, number>;
  favorites: Record<string, number>;
}

interface CountRow {
  slug?: unknown;
  count?: unknown;
}

const OUT_PATH = path.resolve(process.env.PLAY_STATS_PATH ?? '.astro/play-stats.json');
const WRANGLER_CONFIG_PATH = path.resolve('wrangler.jsonc');
const DB_NAME = 'wisekai-stats';

const args = new Set(process.argv.slice(2));
const strict = args.has('--strict');
const useLocal = args.has('--local');
const forceRemote = args.has('--remote');

const QUERIES = {
  playsAll: 'SELECT slug, plays AS count FROM voice_plays_total WHERE plays > 0',
  plays7d:
    "SELECT slug, SUM(plays) AS count FROM voice_plays_daily WHERE day >= date('now', '+9 hours', '-6 days') GROUP BY slug HAVING SUM(plays) > 0",
  plays30d:
    "SELECT slug, SUM(plays) AS count FROM voice_plays_daily WHERE day >= date('now', '+9 hours', '-29 days') GROUP BY slug HAVING SUM(plays) > 0",
  favorites:
    'SELECT slug, COUNT(*) AS count FROM voice_favorites GROUP BY slug HAVING COUNT(*) > 0',
} as const;

function readDatabaseId(): string {
  const raw = fs.readFileSync(WRANGLER_CONFIG_PATH, 'utf-8');
  const match = raw.match(/"database_id"\s*:\s*"([^"]+)"/);
  if (!match?.[1]) {
    throw new Error('Could not find d1_databases[].database_id in wrangler.jsonc');
  }
  return match[1];
}

function rowsToRecord(rows: CountRow[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const row of rows) {
    if (typeof row.slug !== 'string' || !row.slug) continue;
    const n = Number(row.count);
    if (Number.isFinite(n) && n > 0) {
      map[row.slug] = Math.floor(n);
    }
  }
  return map;
}

async function queryViaRestApi(
  accountId: string,
  apiToken: string,
  databaseId: string,
): Promise<PlayStatsSnapshot> {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;
  const sql = Object.values(QUERIES).join('; ');
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ sql }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Cloudflare D1 API returned ${res.status}: ${body.slice(0, 300)}`);
  }

  const json = (await res.json()) as {
    success?: boolean;
    errors?: Array<{ message?: string }>;
    result?: Array<{ results?: CountRow[]; success?: boolean }>;
  };

  if (!json.success || !Array.isArray(json.result) || json.result.length < 4) {
    const errMsg = json.errors?.map((e) => e.message).join('; ') || 'Unexpected D1 API response';
    throw new Error(errMsg);
  }

  return {
    updatedAt: new Date().toISOString(),
    playsAll: rowsToRecord(json.result[0]?.results ?? []),
    plays7d: rowsToRecord(json.result[1]?.results ?? []),
    plays30d: rowsToRecord(json.result[2]?.results ?? []),
    favorites: rowsToRecord(json.result[3]?.results ?? []),
  };
}

function queryViaWrangler(target: '--local' | '--remote'): PlayStatsSnapshot {
  const sql = Object.values(QUERIES).join('; ');
  const raw = execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', DB_NAME, target, '--json', '--command', sql],
    { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const parsed = JSON.parse(raw) as Array<{ results?: CountRow[] }>;
  if (!Array.isArray(parsed) || parsed.length < 4) {
    throw new Error('Unexpected wrangler d1 execute JSON output');
  }
  return {
    updatedAt: new Date().toISOString(),
    playsAll: rowsToRecord(parsed[0]?.results ?? []),
    plays7d: rowsToRecord(parsed[1]?.results ?? []),
    plays30d: rowsToRecord(parsed[2]?.results ?? []),
    favorites: rowsToRecord(parsed[3]?.results ?? []),
  };
}

function writeSnapshot(snapshot: PlayStatsSnapshot): void {
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(snapshot, null, 2) + '\n', 'utf-8');
}

function emptySnapshot(): PlayStatsSnapshot {
  return {
    updatedAt: null,
    playsAll: {},
    plays7d: {},
    plays30d: {},
    favorites: {},
  };
}

async function main() {
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();

  try {
    let snapshot: PlayStatsSnapshot;
    if (useLocal) {
      snapshot = queryViaWrangler('--local');
      console.log('[stats] Fetched stats from local D1');
    } else if (apiToken && accountId) {
      const dbId = readDatabaseId();
      snapshot = await queryViaRestApi(accountId, apiToken, dbId);
      console.log('[stats] Fetched stats from Cloudflare D1 REST API');
    } else if (forceRemote) {
      snapshot = queryViaWrangler('--remote');
      console.log('[stats] Fetched stats from remote D1 via wrangler');
    } else {
      if (fs.existsSync(OUT_PATH)) {
        console.log('[stats] No D1 credentials set; keeping existing snapshot');
        return;
      }
      writeSnapshot(emptySnapshot());
      console.log('[stats] No D1 credentials set; wrote empty snapshot');
      return;
    }

    writeSnapshot(snapshot);
    console.log(
      `[stats] Snapshot saved: playsAll=${Object.keys(snapshot.playsAll).length}, ` +
        `plays7d=${Object.keys(snapshot.plays7d).length}, ` +
        `plays30d=${Object.keys(snapshot.plays30d).length}, ` +
        `favorites=${Object.keys(snapshot.favorites).length}`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (strict) {
      console.error(`[stats] Failed to fetch D1 stats (--strict): ${message}`);
      process.exit(1);
    }
    console.warn(`[stats] Warning: D1 stats fetch failed, continuing with empty snapshot: ${message}`);
    if (!fs.existsSync(OUT_PATH)) {
      writeSnapshot(emptySnapshot());
    }
  }
}

await main();
