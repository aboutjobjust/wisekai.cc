-- Cumulative play counts per voice (1 row per voice -> fast full scan)
CREATE TABLE IF NOT EXISTS voice_plays_total (
  slug TEXT PRIMARY KEY,
  plays INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Daily play counts per voice (JST 'YYYY-MM-DD' for 7d / 30d rankings)
CREATE TABLE IF NOT EXISTS voice_plays_daily (
  day TEXT NOT NULL,
  slug TEXT NOT NULL,
  plays INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, slug)
);
CREATE INDEX IF NOT EXISTS idx_voice_plays_daily_day ON voice_plays_daily (day);

-- Anonymous client favorite registrations (idempotent: 1 vote per client per voice)
CREATE TABLE IF NOT EXISTS voice_favorites (
  client_hash TEXT NOT NULL,
  slug TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (client_hash, slug)
);
CREATE INDEX IF NOT EXISTS idx_voice_favorites_slug ON voice_favorites (slug);
