import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface YtDlpAuthOptions {
  cookies?: string;
  cookiesFromBrowser?: string;
}

export interface YtVideoMeta {
  ytid: string;
  title: string;
  publishedAt?: string;
  durationSec?: number;
}

interface RunnerSpec {
  cmd: string;
  prefixArgs: string[];
}

let cachedRunner: RunnerSpec | null = null;

/**
 * Resolve `yt-dlp` binary, falling back to `uvx yt-dlp` when not installed globally.
 */
export function resolveYtDlpRunner(): RunnerSpec {
  if (cachedRunner) return cachedRunner;

  const direct = spawnSync('yt-dlp', ['--version'], { stdio: 'ignore' });
  if (direct.status === 0) {
    cachedRunner = { cmd: 'yt-dlp', prefixArgs: [] };
    return cachedRunner;
  }

  const uvx = spawnSync('uvx', ['yt-dlp', '--version'], { stdio: 'ignore' });
  if (uvx.status === 0) {
    cachedRunner = { cmd: 'uvx', prefixArgs: ['yt-dlp'] };
    return cachedRunner;
  }

  throw new Error(
    'yt-dlp が見つかりません。`yt-dlp` を PATH にインストールするか、`uv` (uvx) を利用可能にしてください。',
  );
}

export function buildCookieArgs(auth?: YtDlpAuthOptions): string[] {
  const args: string[] = [];
  if (auth?.cookies) {
    args.push('--cookies', auth.cookies);
  } else if (auth?.cookiesFromBrowser) {
    args.push('--cookies-from-browser', auth.cookiesFromBrowser);
  }
  return args;
}

export function runYtDlp(
  args: string[],
  options?: { stdio?: 'inherit' | 'pipe'; auth?: YtDlpAuthOptions },
): string {
  const runner = resolveYtDlpRunner();
  const fullArgs = [...runner.prefixArgs, ...buildCookieArgs(options?.auth), ...args];
  const stdio = options?.stdio ?? 'pipe';
  const out = execFileSync(runner.cmd, fullArgs, {
    stdio,
    encoding: 'utf-8',
    maxBuffer: 50 * 1024 * 1024,
  });
  return typeof out === 'string' ? out : '';
}

export function extractVideoId(input: string): string {
  try {
    const u = new URL(input);
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.replace(/^\//, '').split('/')[0] ?? input.trim();
    }
    const v = u.searchParams.get('v');
    if (v) return v;
    const liveMatch = u.pathname.match(/\/live\/([^/?#]+)/);
    if (liveMatch?.[1]) return liveMatch[1];
  } catch {
    // Plain video ID
  }
  return input.trim();
}

export function formatUploadDate(uploadDate?: string | null): string | undefined {
  if (!uploadDate) return undefined;
  const cleaned = String(uploadDate).trim();
  if (/^\d{8}$/.test(cleaned)) {
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 6)}-${cleaned.slice(6, 8)}`;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(cleaned)) {
    return cleaned.slice(0, 10);
  }
  return undefined;
}

/**
 * Fetch YouTube metadata (title, publishedAt YYYY-MM-DD, duration).
 * Tries lightweight oEmbed + watch HTML first, then falls back to yt-dlp --dump-json.
 */
export async function fetchYouTubeMeta(
  rawInput: string,
  auth?: YtDlpAuthOptions,
): Promise<YtVideoMeta> {
  const ytid = extractVideoId(rawInput);
  const url = `https://www.youtube.com/watch?v=${ytid}`;

  let title = '';
  let publishedAt: string | undefined;
  let durationSec: number | undefined;

  // 1) Try yt-dlp --dump-json first when auth cookies are supplied (needed for members-only streams)
  const tryYtDlp = () => {
    try {
      const jsonText = runYtDlp(['--dump-json', '--no-download', '--no-warnings', url], {
        stdio: 'pipe',
        auth,
      });
      const data = JSON.parse(jsonText) as {
        title?: string;
        upload_date?: string;
        release_date?: string;
        release_timestamp?: number;
        timestamp?: number;
        duration?: number;
      };
      if (data.title) title = data.title;
      if (data.release_date) {
        publishedAt = formatUploadDate(data.release_date);
      } else if (data.release_timestamp) {
        publishedAt = new Date(data.release_timestamp * 1000).toISOString().slice(0, 10);
      } else if (data.upload_date) {
        publishedAt = formatUploadDate(data.upload_date);
      } else if (data.timestamp) {
        publishedAt = new Date(data.timestamp * 1000).toISOString().slice(0, 10);
      }
      if (typeof data.duration === 'number') {
        durationSec = Math.round(data.duration);
      }
      return true;
    } catch {
      return false;
    }
  };

  if (auth?.cookies || auth?.cookiesFromBrowser) {
    tryYtDlp();
  }

  // 2) Lightweight oEmbed + watch page HTML meta extraction (no bot block for public metadata)
  if (!title) {
    try {
      const res = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
      );
      if (res.ok) {
        const data = (await res.json()) as { title?: string };
        if (data.title) title = data.title;
      }
    } catch {
      // ignore
    }
  }

  if (!publishedAt) {
    try {
      const res = await fetch(url, {
        headers: { 'Accept-Language': 'ja,en;q=0.8' },
      });
      if (res.ok) {
        const html = await res.text();
        const dateMatch =
          html.match(/"startDate"\s*:\s*"(\d{4}-\d{2}-\d{2})/) ??
          html.match(/"publishDate"\s*:\s*"(\d{4}-\d{2}-\d{2})/) ??
          html.match(/"uploadDate"\s*:\s*"(\d{4}-\d{2}-\d{2})/) ??
          html.match(/itemprop="datePublished"\s+content="(\d{4}-\d{2}-\d{2})/);
        if (dateMatch?.[1]) {
          publishedAt = dateMatch[1];
        }
        const durMatch = html.match(/"lengthSeconds"\s*:\s*"(\d+)"/);
        if (durMatch?.[1]) {
          durationSec = Number(durMatch[1]);
        }
        if (!title) {
          const titleMatch = html.match(/<meta\s+name="title"\s+content="([^"]+)"/);
          if (titleMatch?.[1]) title = titleMatch[1];
        }
      }
    } catch {
      // ignore
    }
  }

  // 3) Fallback to yt-dlp if still missing title or publishedAt
  if (!title || !publishedAt) {
    tryYtDlp();
  }

  if (!title) {
    throw new Error(
      `YouTube メタ情報を取得できませんでした (${ytid})。メンバー限定配信の場合は --cookies-from-browser 等を指定してください。`,
    );
  }

  return {
    ytid,
    title,
    ...(publishedAt ? { publishedAt } : {}),
    ...(durationSec ? { durationSec } : {}),
  };
}

/**
 * Download source audio as .m4a into `.tmp_audio/sources/<ytid>.m4a` (shared with sync-voices.ts).
 */
export function ensureSourceAudio(
  ytid: string,
  sourcesDir: string,
  auth?: YtDlpAuthOptions,
): string {
  fs.mkdirSync(sourcesDir, { recursive: true });
  const target = path.join(sourcesDir, `${ytid}.m4a`);
  if (fs.existsSync(target)) return target;

  console.log(`[yt-dlp] Downloading audio for ${ytid}...`);
  runYtDlp(
    [
      '-f',
      'bestaudio[ext=m4a]/bestaudio',
      '-x',
      '--audio-format',
      'm4a',
      '-o',
      target,
      `https://www.youtube.com/watch?v=${ytid}`,
    ],
    { stdio: 'inherit', auth },
  );
  return target;
}

/**
 * Download Japanese subtitles (prefer manual ja, fallback to auto-generated ja) in json3 format.
 */
export function downloadSubtitlesJson3(
  ytid: string,
  outDir: string,
  auth?: YtDlpAuthOptions,
): string | null {
  fs.mkdirSync(outDir, { recursive: true });
  const existing = fs
    .readdirSync(outDir)
    .find((f) => f.startsWith(`${ytid}.`) && f.endsWith('.json3'));
  if (existing) return path.join(outDir, existing);

  console.log(`[yt-dlp] Fetching Japanese subtitles (json3) for ${ytid}...`);
  try {
    runYtDlp(
      [
        '--skip-download',
        '--write-subs',
        '--write-auto-subs',
        '--sub-langs',
        'ja,ja-orig',
        '--sub-format',
        'json3',
        '-o',
        path.join(outDir, '%(id)s.%(ext)s'),
        `https://www.youtube.com/watch?v=${ytid}`,
      ],
      { stdio: 'inherit', auth },
    );
  } catch (err) {
    console.warn(
      `[yt-dlp] Subtitle fetch failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }

  const found = fs
    .readdirSync(outDir)
    .filter((f) => f.startsWith(`${ytid}.`) && f.endsWith('.json3'))
    .sort();
  return found.length > 0 ? path.join(outDir, found[0]!) : null;
}

/**
 * Download YouTube live chat replay JSONL if available (useful for detecting laugh/reaction spikes).
 */
export function downloadLiveChatJson(
  ytid: string,
  outDir: string,
  auth?: YtDlpAuthOptions,
): string | null {
  fs.mkdirSync(outDir, { recursive: true });
  const existing = fs
    .readdirSync(outDir)
    .find((f) => f.startsWith(`${ytid}.`) && f.includes('live_chat'));
  if (existing) return path.join(outDir, existing);

  console.log(`[yt-dlp] Fetching live chat replay for ${ytid}...`);
  try {
    runYtDlp(
      [
        '--skip-download',
        '--write-subs',
        '--sub-langs',
        'live_chat',
        '-o',
        path.join(outDir, '%(id)s.%(ext)s'),
        `https://www.youtube.com/watch?v=${ytid}`,
      ],
      { stdio: 'inherit', auth },
    );
  } catch {
    return null;
  }

  const found = fs
    .readdirSync(outDir)
    .find((f) => f.startsWith(`${ytid}.`) && f.includes('live_chat'));
  return found ? path.join(outDir, found) : null;
}
