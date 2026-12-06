/**
 * Lightweight, privacy-friendly client telemetry for anonymous play & favorite counts.
 * - Zero network requests on page load for new/clean sessions (preserves Lighthouse 100).
 * - Per-slug 30s cooldown to absorb overlap-mode rapid clicks without hurting UX.
 * - Debounced favorite toggles + one-time idle sync for pre-existing localStorage favorites.
 */

const CLIENT_ID_KEY = 'wisekai:client-id:v1';
const FAV_SYNCED_KEY = 'wisekai:fav-synced:v1';
const PLAY_CD_STORAGE_KEY = 'wisekai:play-cd:v1';

const PLAY_COOLDOWN_MS = 30_000;
const FAV_DEBOUNCE_MS = 350;

const recentPlays = new Map<string, number>();
const pendingFavTimers = new Map<string, ReturnType<typeof setTimeout>>();
let syncScheduled = false;

function isTelemetryEnabled(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (navigator.webdriver) return false;
  return true;
}

function generateClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function getOrCreateClientId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const existing = localStorage.getItem(CLIENT_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{16,64}$/.test(existing)) {
      return existing;
    }
    const created = generateClientId();
    localStorage.setItem(CLIENT_ID_KEY, created);
    return created;
  } catch {
    return null;
  }
}

function readSessionPlayCooldowns(now: number): Record<string, number> {
  try {
    const raw = sessionStorage.getItem(PLAY_CD_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    const pruned: Record<string, number> = {};
    for (const [slug, ts] of Object.entries(parsed)) {
      if (typeof ts === 'number' && now - ts < PLAY_COOLDOWN_MS) {
        pruned[slug] = ts;
      }
    }
    return pruned;
  } catch {
    return {};
  }
}

function writeSessionPlayCooldown(slug: string, now: number): void {
  try {
    const map = readSessionPlayCooldowns(now);
    map[slug] = now;
    sessionStorage.setItem(PLAY_CD_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage restrictions
  }
}

function postJsonFireAndForget(url: string, payload: unknown): void {
  const body = JSON.stringify(payload);
  try {
    if (typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon(url, blob)) return;
    }
  } catch {
    // Fall back to fetch
  }

  try {
    void fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
      credentials: 'same-origin',
    }).catch(() => {});
  } catch {
    // Ignore network errors
  }
}

/** Report a voice play with a 30s per-slug cooldown (safe for overlap mode rapid clicks). */
export function reportVoicePlay(slug: string): void {
  if (!isTelemetryEnabled() || !slug) return;
  const now = Date.now();

  const lastMem = recentPlays.get(slug);
  if (lastMem !== undefined && now - lastMem < PLAY_COOLDOWN_MS) {
    return;
  }

  const sessionMap = readSessionPlayCooldowns(now);
  if (sessionMap[slug] !== undefined && now - sessionMap[slug] < PLAY_COOLDOWN_MS) {
    recentPlays.set(slug, sessionMap[slug]);
    return;
  }

  recentPlays.set(slug, now);
  writeSessionPlayCooldown(slug, now);
  postJsonFireAndForget('/api/play', { slug });
}

/** Report an individual favorite toggle, debounced per slug to absorb rapid ON/OFF clicks. */
export function reportFavoriteToggle(slug: string, action: 'add' | 'remove'): void {
  if (!isTelemetryEnabled() || !slug) return;
  const clientId = getOrCreateClientId();
  if (!clientId) return;

  const prev = pendingFavTimers.get(slug);
  if (prev) clearTimeout(prev);

  const timer = setTimeout(() => {
    pendingFavTimers.delete(slug);
    postJsonFireAndForget('/api/favorite', { clientId, slug, action });
  }, FAV_DEBOUNCE_MS);
  pendingFavTimers.set(slug, timer);
}

/**
 * One-time idle sync for users who already had favorites stored in localStorage
 * before favorite aggregation was introduced.
 * Performs 0 network requests when localStorage has no pre-existing favorites.
 */
export function syncExistingFavoritesOnce(slugs: Iterable<string>): void {
  if (!isTelemetryEnabled() || syncScheduled) return;

  let alreadySynced = false;
  try {
    alreadySynced = localStorage.getItem(FAV_SYNCED_KEY) === '1';
  } catch {
    return;
  }
  if (alreadySynced) return;

  const list = Array.from(new Set(slugs)).filter(Boolean);
  if (list.length === 0) return;

  const clientId = getOrCreateClientId();
  if (!clientId) return;

  syncScheduled = true;

  const runSync = () => {
    void fetch('/api/favorites', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId, slugs: list }),
      keepalive: true,
      credentials: 'same-origin',
    })
      .then((res) => {
        if (res.ok) {
          try {
            localStorage.setItem(FAV_SYNCED_KEY, '1');
          } catch {
            // Ignore storage errors
          }
        } else {
          syncScheduled = false;
        }
      })
      .catch(() => {
        syncScheduled = false;
      });
  };

  const ric = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    }
  ).requestIdleCallback;

  if (typeof ric === 'function') {
    ric(runSync, { timeout: 3000 });
  } else {
    setTimeout(runSync, 1500);
  }
}
