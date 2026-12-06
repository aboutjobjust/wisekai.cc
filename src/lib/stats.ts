import fs from 'node:fs';
import path from 'node:path';
import type { PlayStatsSnapshot } from './types';

let cachedSnapshot: PlayStatsSnapshot | undefined;

function toPositiveIntRecord(input: unknown): Record<string, number> {
  if (!input || typeof input !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const n = Number(v);
    if (k && Number.isFinite(n) && n > 0) {
      out[k] = Math.floor(n);
    }
  }
  return out;
}

export function getPlayStatsSnapshot(): PlayStatsSnapshot {
  if (cachedSnapshot) return cachedSnapshot;

  const snapshotPath = path.resolve(process.env.PLAY_STATS_PATH ?? '.astro/play-stats.json');
  try {
    if (fs.existsSync(snapshotPath)) {
      const raw = JSON.parse(fs.readFileSync(snapshotPath, 'utf-8')) as Partial<PlayStatsSnapshot>;
      cachedSnapshot = {
        updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : null,
        playsAll: toPositiveIntRecord(raw.playsAll),
        plays7d: toPositiveIntRecord(raw.plays7d),
        plays30d: toPositiveIntRecord(raw.plays30d),
        favorites: toPositiveIntRecord(raw.favorites),
      };
      return cachedSnapshot;
    }
  } catch {
    // Fall through to empty snapshot
  }

  cachedSnapshot = {
    updatedAt: null,
    playsAll: {},
    plays7d: {},
    plays30d: {},
    favorites: {},
  };
  return cachedSnapshot;
}

/** Format an ISO timestamp in JST (YYYY.MM.DD HH:MM) */
export function formatStatsUpdatedAtJP(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  const y = jst.getUTCFullYear();
  const m = String(jst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(jst.getUTCDate()).padStart(2, '0');
  const hh = String(jst.getUTCHours()).padStart(2, '0');
  const mm = String(jst.getUTCMinutes()).padStart(2, '0');
  return `${y}.${m}.${d} ${hh}:${mm}`;
}
