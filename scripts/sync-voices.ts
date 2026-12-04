/**
 * Standalone CLI to cut voice clips from YouTube streams and sync them to Cloudflare R2.
 * Completely decoupled from `astro build`.
 *
 * Prerequisites:
 *   - yt-dlp (in PATH)
 *   - ffmpeg (in PATH)
 *   - wrangler (authenticated via `npx wrangler login` or CLOUDFLARE_API_TOKEN)
 *
 * Usage:
 *   npm run voice:sync -- --dry-run
 *   npm run voice:sync -- --stream vol22
 *   npm run voice:sync -- --stream vol22 --upload
 *   npm run voice:sync -- --upload --loudnorm
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { ensureSourceAudio, type YtDlpAuthOptions } from './voice-pipeline/ytdlp.ts';

for (const envFile of ['.env', '.env.local']) {
  const full = path.resolve(envFile);
  if (fs.existsSync(full)) {
    process.loadEnvFile(full);
  }
}

interface VoiceYaml {
  id: string;
  text: string;
  ruby: string;
  start: number;
  duration: number;
  gain?: number;
}

interface StreamYaml {
  id: string;
  shortTitle: string;
  title: string;
  ytid: string;
  order: number;
  voices: VoiceYaml[];
}

const STREAMS_DIR = path.resolve('src/data/streams');
const WORK_DIR = path.resolve('.tmp_audio');
const SOURCES_DIR = path.join(WORK_DIR, 'sources');
const CLIPS_DIR = path.join(WORK_DIR, 'clips');
const MANIFEST_PATH = path.join(WORK_DIR, 'manifest.json');
const R2_BUCKET = process.env.R2_BUCKET ?? 'jochovoice';

function parseArgs(argv: string[]) {
  const args = {
    stream: '' as string,
    upload: false,
    dryRun: false,
    force: false,
    loudnorm: false,
    auth: {} as YtDlpAuthOptions,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--upload') args.upload = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--force') args.force = true;
    else if (a === '--loudnorm') args.loudnorm = true;
    else if (a === '--stream' && argv[i + 1]) {
      args.stream = argv[++i]!;
    } else if (a === '--cookies' && argv[i + 1]) {
      args.auth.cookies = path.resolve(argv[++i]!);
    } else if (a === '--cookies-from-browser' && argv[i + 1]) {
      args.auth.cookiesFromBrowser = argv[++i]!;
    }
  }
  return args;
}

function loadManifest(): Record<string, string> {
  if (!fs.existsSync(MANIFEST_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8'));
  } catch {
    return {};
  }
}

function saveManifest(manifest: Record<string, string>) {
  fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
}

function computeClipHash(ytid: string, v: VoiceYaml, loudnorm: boolean): string {
  return createHash('sha256')
    .update(
      JSON.stringify({ ytid, start: v.start, duration: v.duration, gain: v.gain ?? 0, loudnorm }),
    )
    .digest('hex')
    .slice(0, 16);
}

function cutClip(sourcePath: string, outPath: string, voice: VoiceYaml, loudnorm: boolean) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const filters: string[] = [];
  if (loudnorm) {
    filters.push('loudnorm=I=-16:TP=-1.5:LRA=11');
  }
  if (voice.gain && voice.gain !== 0) {
    filters.push(`volume=${voice.gain}dB`);
  }

  const ffArgs = [
    '-y',
    '-ss',
    String(voice.start),
    '-i',
    sourcePath,
    '-t',
    String(voice.duration),
    ...(filters.length > 0 ? ['-af', filters.join(',')] : []),
    '-c:a',
    'libmp3lame',
    '-b:a',
    '128k',
    '-ar',
    '44100',
    outPath,
  ];
  execFileSync('ffmpeg', ffArgs, { stdio: 'pipe' });
}

function uploadToR2(localPath: string, key: string) {
  console.log(`[r2] Uploading ${key} -> ${R2_BUCKET}...`);
  execFileSync(
    'npx',
    [
      'wrangler',
      'r2',
      'object',
      'put',
      `${R2_BUCKET}/${key}`,
      `--file=${localPath}`,
      '--content-type=audio/mpeg',
      '--cache-control=public, max-age=31536000, immutable',
      '--remote',
    ],
    { stdio: 'inherit' },
  );
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const manifest = loadManifest();

  const files = fs
    .readdirSync(STREAMS_DIR)
    .filter((f) => f.endsWith('.yaml'))
    .sort();

  let generated = 0;
  let uploaded = 0;
  let skipped = 0;

  for (const file of files) {
    const stream = parse(fs.readFileSync(path.join(STREAMS_DIR, file), 'utf-8')) as StreamYaml;
    if (opts.stream && stream.id !== opts.stream) continue;

    for (const voice of stream.voices) {
      const slug = `${stream.id}/${voice.id}`;
      const key = `${slug}.mp3`;
      const clipPath = path.join(CLIPS_DIR, key);
      const hash = computeClipHash(stream.ytid, voice, opts.loudnorm);
      const uploadedKey = `${slug}:uploaded`;
      const needsCut = opts.force || manifest[slug] !== hash || !fs.existsSync(clipPath);
      const needsUpload = opts.upload && (opts.force || manifest[uploadedKey] !== hash);

      if (!needsCut && !needsUpload) {
        skipped++;
        continue;
      }

      if (opts.dryRun) {
        const action = needsCut
          ? needsUpload
            ? 'generate & upload'
            : 'generate'
          : 'upload';
        console.log(`[dry-run] Would ${action}: ${key} (${voice.text})`);
        if (needsCut) generated++;
        if (needsUpload) uploaded++;
        continue;
      }

      if (needsCut) {
        const sourcePath = ensureSourceAudio(stream.ytid, SOURCES_DIR, opts.auth);
        console.log(`[ffmpeg] Cutting ${key} (${voice.start}s +${voice.duration}s)`);
        cutClip(sourcePath, clipPath, voice, opts.loudnorm);
        generated++;
        manifest[slug] = hash;
        saveManifest(manifest);
      }

      if (needsUpload) {
        uploadToR2(clipPath, key);
        uploaded++;
        manifest[uploadedKey] = hash;
        saveManifest(manifest);
      }
    }
  }

  console.log(
    `Done. generated=${generated}, uploaded=${uploaded}, skipped=${skipped}${opts.dryRun ? ' (dry-run)' : ''}`,
  );
}

main();
