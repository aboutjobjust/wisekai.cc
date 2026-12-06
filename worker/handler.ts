export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  run(): Promise<unknown>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch(statements: D1PreparedStatementLike[]): Promise<unknown[]>;
}

export interface AssetsFetcherLike {
  fetch(request: Request): Promise<Response>;
}

export interface RateLimitCacheLike {
  match(key: Request | string): Promise<Response | undefined>;
  put(key: Request | string, response: Response): Promise<void>;
}

export interface WorkerEnv {
  ASSETS: AssetsFetcherLike;
  STATS_DB: D1DatabaseLike;
  ALLOW_NON_PROD_WRITES?: string;
  CLIENT_HASH_SALT?: string;
}

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export interface HandlerOptions {
  validSlugs: ReadonlySet<string>;
  cache?: RateLimitCacheLike | null;
  now?: () => Date;
}

const CLIENT_ID_RE = /^[a-zA-Z0-9_-]{16,64}$/;
const BOT_UA_RE =
  /bot|crawler|spider|slurp|headless|lighthouse|pingdom|uptime|python-requests|go-http-client|wget/i;

const PROD_WRITE_HOSTS = new Set(['wisekai.cc', 'localhost', '127.0.0.1']);
const PLAY_COOLDOWN_SEC = 20;
const FAV_SYNC_COOLDOWN_SEC = 60;
const DEFAULT_CLIENT_SALT = 'wisekai.cc:favorites:v1';
const BULK_INSERT_CHUNK_SIZE = 40;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

export function formatJstDay(date: Date): string {
  const jstMs = date.getTime() + 9 * 60 * 60 * 1000;
  return new Date(jstMs).toISOString().slice(0, 10);
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function noContent(): Response {
  return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
}

function jsonError(status: number, error: string, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...NO_STORE_HEADERS,
      ...extraHeaders,
    },
  });
}

async function readJsonBody(request: Request, maxBytes: number): Promise<unknown | null> {
  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return null;
  }
  const text = await request.text();
  if (!text || text.length > maxBytes) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function validateOrigin(request: Request, url: URL): Response | null {
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) {
    return jsonError(403, 'Forbidden origin');
  }
  const secFetchSite = request.headers.get('sec-fetch-site');
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return jsonError(403, 'Cross-site request rejected');
  }
  return null;
}

function isWriteAllowedHost(url: URL, env: WorkerEnv): boolean {
  if (env.ALLOW_NON_PROD_WRITES === 'true') return true;
  return PROD_WRITE_HOSTS.has(url.hostname);
}

function isBotRequest(request: Request): boolean {
  const ua = request.headers.get('user-agent') ?? '';
  return ua.length > 0 && BOT_UA_RE.test(ua);
}

async function isRateLimited(
  cache: RateLimitCacheLike | null | undefined,
  cacheKey: string,
  ttlSeconds: number,
  ctx: ExecutionContextLike,
): Promise<boolean> {
  if (!cache) return false;
  try {
    const existing = await cache.match(cacheKey);
    if (existing) return true;
    const marker = new Response('1', {
      headers: { 'Cache-Control': `public, max-age=${ttlSeconds}` },
    });
    ctx.waitUntil(cache.put(cacheKey, marker).catch(() => {}));
  } catch {
    // Ignore cache errors so stats writes still succeed
  }
  return false;
}

export async function handleApiRequest(
  request: Request,
  env: WorkerEnv,
  ctx: ExecutionContextLike,
  options: HandlerOptions,
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (!pathname.startsWith('/api/')) {
    return env.ASSETS.fetch(request);
  }

  if (pathname === '/api/play') {
    if (request.method !== 'POST') {
      return jsonError(405, 'Method Not Allowed', { Allow: 'POST' });
    }
    const originErr = validateOrigin(request, url);
    if (originErr) return originErr;
    if (!isWriteAllowedHost(url, env) || isBotRequest(request)) {
      return noContent();
    }

    const body = await readJsonBody(request, 1024);
    if (!body || typeof body !== 'object') {
      return jsonError(400, 'Invalid JSON body');
    }
    const slug = (body as { slug?: unknown }).slug;
    if (typeof slug !== 'string' || !options.validSlugs.has(slug)) {
      return jsonError(400, 'Invalid slug');
    }

    const now = options.now ? options.now() : new Date();
    const jstDay = formatJstDay(now);
    const ip =
      request.headers.get('cf-connecting-ip') ??
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
      'unknown';
    const ipHash = (await sha256Hex(`${jstDay}:${ip}:play`)).slice(0, 32);
    const rlKey = `https://rate-limit.wisekai.internal/play/${ipHash}/${encodeURIComponent(slug)}`;

    if (await isRateLimited(options.cache, rlKey, PLAY_COOLDOWN_SEC, ctx)) {
      return noContent();
    }

    const writePromise = env.STATS_DB.batch([
      env.STATS_DB.prepare(
        `INSERT INTO voice_plays_total (slug, plays, updated_at)
         VALUES (?1, 1, datetime('now'))
         ON CONFLICT(slug) DO UPDATE SET plays = plays + 1, updated_at = datetime('now')`,
      ).bind(slug),
      env.STATS_DB.prepare(
        `INSERT INTO voice_plays_daily (day, slug, plays)
         VALUES (?1, ?2, 1)
         ON CONFLICT(day, slug) DO UPDATE SET plays = plays + 1`,
      ).bind(jstDay, slug),
    ]).catch((err) => {
      console.error('[api/play] D1 write failed:', err);
    });

    ctx.waitUntil(writePromise);
    return noContent();
  }

  if (pathname === '/api/favorite') {
    if (request.method !== 'POST') {
      return jsonError(405, 'Method Not Allowed', { Allow: 'POST' });
    }
    const originErr = validateOrigin(request, url);
    if (originErr) return originErr;
    if (!isWriteAllowedHost(url, env) || isBotRequest(request)) {
      return noContent();
    }

    const body = await readJsonBody(request, 1024);
    if (!body || typeof body !== 'object') {
      return jsonError(400, 'Invalid JSON body');
    }
    const { clientId, slug, action } = body as {
      clientId?: unknown;
      slug?: unknown;
      action?: unknown;
    };
    if (typeof clientId !== 'string' || !CLIENT_ID_RE.test(clientId)) {
      return jsonError(400, 'Invalid clientId');
    }
    if (typeof slug !== 'string' || !options.validSlugs.has(slug)) {
      return jsonError(400, 'Invalid slug');
    }
    if (action !== 'add' && action !== 'remove') {
      return jsonError(400, 'Invalid action');
    }

    const salt = env.CLIENT_HASH_SALT || DEFAULT_CLIENT_SALT;
    const clientHash = await sha256Hex(`${salt}:${clientId}`);

    const stmt =
      action === 'add'
        ? env.STATS_DB.prepare(
            `INSERT OR IGNORE INTO voice_favorites (client_hash, slug, created_at)
             VALUES (?1, ?2, datetime('now'))`,
          ).bind(clientHash, slug)
        : env.STATS_DB.prepare(
            `DELETE FROM voice_favorites WHERE client_hash = ?1 AND slug = ?2`,
          ).bind(clientHash, slug);

    ctx.waitUntil(
      stmt.run().catch((err) => {
        console.error('[api/favorite] D1 write failed:', err);
      }),
    );
    return noContent();
  }

  if (pathname === '/api/favorites') {
    if (request.method !== 'PUT') {
      return jsonError(405, 'Method Not Allowed', { Allow: 'PUT' });
    }
    const originErr = validateOrigin(request, url);
    if (originErr) return originErr;
    if (!isWriteAllowedHost(url, env) || isBotRequest(request)) {
      return noContent();
    }

    const body = await readJsonBody(request, 32_768);
    if (!body || typeof body !== 'object') {
      return jsonError(400, 'Invalid JSON body');
    }
    const { clientId, slugs } = body as { clientId?: unknown; slugs?: unknown };
    if (typeof clientId !== 'string' || !CLIENT_ID_RE.test(clientId)) {
      return jsonError(400, 'Invalid clientId');
    }
    if (!Array.isArray(slugs)) {
      return jsonError(400, 'Invalid slugs');
    }

    const uniqueValidSlugs: string[] = [];
    const seen = new Set<string>();
    for (const item of slugs) {
      if (typeof item === 'string' && options.validSlugs.has(item) && !seen.has(item)) {
        seen.add(item);
        uniqueValidSlugs.push(item);
      }
    }
    if (uniqueValidSlugs.length === 0) {
      return noContent();
    }

    const salt = env.CLIENT_HASH_SALT || DEFAULT_CLIENT_SALT;
    const clientHash = await sha256Hex(`${salt}:${clientId}`);
    const rlKey = `https://rate-limit.wisekai.internal/fav-sync/${clientHash}`;
    if (await isRateLimited(options.cache, rlKey, FAV_SYNC_COOLDOWN_SEC, ctx)) {
      return noContent();
    }

    const statements: D1PreparedStatementLike[] = [];
    for (let i = 0; i < uniqueValidSlugs.length; i += BULK_INSERT_CHUNK_SIZE) {
      const chunk = uniqueValidSlugs.slice(i, i + BULK_INSERT_CHUNK_SIZE);
      const placeholders = chunk.map((_, idx) => `(?1, ?${idx + 2}, datetime('now'))`).join(', ');
      statements.push(
        env.STATS_DB.prepare(
          `INSERT OR IGNORE INTO voice_favorites (client_hash, slug, created_at) VALUES ${placeholders}`,
        ).bind(clientHash, ...chunk),
      );
    }

    ctx.waitUntil(
      env.STATS_DB.batch(statements).catch((err) => {
        console.error('[api/favorites] D1 bulk write failed:', err);
      }),
    );
    return noContent();
  }

  return jsonError(404, 'Not Found');
}
