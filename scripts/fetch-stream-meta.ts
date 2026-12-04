/**
 * Helper CLI to fetch YouTube stream metadata (title + publishedAt) and scaffold
 * or backfill `src/data/streams/<streamId>.yaml`.
 *
 * Usage:
 *   npm run stream:meta -- <streamId> <ytid-or-url> [shortTitle]
 *   npm run stream:meta -- --backfill [--cookies-from-browser chrome]
 */

import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { serializeStreamYaml } from './voice-pipeline/parsers.ts';
import type { StreamYamlData } from './voice-pipeline/types.ts';
import { fetchYouTubeMeta, type YtDlpAuthOptions } from './voice-pipeline/ytdlp.ts';

const STREAMS_DIR = path.resolve('src/data/streams');

function parseArgs(argv: string[]) {
  let backfill = false;
  const auth: YtDlpAuthOptions = {};
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--backfill') backfill = true;
    else if (a === '--cookies' && argv[i + 1]) auth.cookies = path.resolve(argv[++i]!);
    else if (a === '--cookies-from-browser' && argv[i + 1]) auth.cookiesFromBrowser = argv[++i];
    else if (!a.startsWith('-')) positionals.push(a);
  }

  return {
    backfill,
    auth,
    streamId: positionals[0] ?? '',
    rawInput: positionals[1] ?? '',
    shortTitleArg: positionals[2],
  };
}

function getNextStreamOrder(): number {
  const files = fs.readdirSync(STREAMS_DIR).filter((f) => f.endsWith('.yaml'));
  let maxOrder = 0;
  for (const file of files) {
    const data = parse(fs.readFileSync(path.join(STREAMS_DIR, file), 'utf-8')) as StreamYamlData;
    if (typeof data.order === 'number' && data.order > maxOrder) maxOrder = data.order;
  }
  return maxOrder + 1;
}

async function backfillPublishedAt(auth: YtDlpAuthOptions) {
  const files = fs
    .readdirSync(STREAMS_DIR)
    .filter((f) => f.endsWith('.yaml'))
    .sort();

  let updated = 0;
  let skipped = 0;
  let failed = 0;

  for (const file of files) {
    const fullPath = path.join(STREAMS_DIR, file);
    const data = parse(fs.readFileSync(fullPath, 'utf-8')) as StreamYamlData;
    if (data.publishedAt) {
      skipped++;
      continue;
    }

    try {
      const meta = await fetchYouTubeMeta(data.ytid, auth);
      if (meta.publishedAt) {
        data.publishedAt = meta.publishedAt;
        fs.writeFileSync(fullPath, serializeStreamYaml(data), 'utf-8');
        console.log(`[backfill] ${file}: publishedAt=${meta.publishedAt}`);
        updated++;
      } else {
        console.log(`[backfill] ${file}: publishedAt not available (${data.ytid})`);
        failed++;
      }
    } catch (err) {
      console.warn(
        `[backfill] ${file}: failed (${err instanceof Error ? err.message : String(err)})`,
      );
      failed++;
    }
  }

  console.log(`Done. updated=${updated}, skipped=${skipped}, unavailable=${failed}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.backfill) {
    await backfillPublishedAt(opts.auth);
    return;
  }

  if (!opts.streamId || !opts.rawInput) {
    console.error('Usage: npm run stream:meta -- <streamId> <ytid-or-url> [shortTitle]');
    console.error('       npm run stream:meta -- --backfill [--cookies-from-browser chrome]');
    process.exit(1);
  }

  const meta = await fetchYouTubeMeta(opts.rawInput, opts.auth);
  const shortTitle = opts.shortTitleArg ?? opts.streamId;
  const today = new Date().toISOString().slice(0, 10);

  const outPath = path.join(STREAMS_DIR, `${opts.streamId}.yaml`);
  if (fs.existsSync(outPath)) {
    console.log(`Stream file already exists: ${outPath}`);
    console.log(`Fetched title: ${meta.title}`);
    if (meta.publishedAt) console.log(`Fetched publishedAt: ${meta.publishedAt}`);
    return;
  }

  const streamData: StreamYamlData = {
    id: opts.streamId,
    shortTitle,
    title: meta.title,
    ytid: meta.ytid,
    ...(meta.publishedAt ? { publishedAt: meta.publishedAt } : {}),
    order: getNextStreamOrder(),
    voices: [
      {
        id: '01',
        text: 'セリフ本文',
        ruby: 'せりふほんぶん',
        start: 0,
        duration: 2,
        tags: ['greeting'],
        createdAt: today,
      },
    ],
  };

  fs.writeFileSync(outPath, serializeStreamYaml(streamData), 'utf-8');
  console.log(`Created ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
