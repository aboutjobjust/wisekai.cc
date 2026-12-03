/**
 * Helper CLI to fetch YouTube stream title via oEmbed and scaffold a stream YAML file.
 *
 * Usage:
 *   npm run stream:meta -- <streamId> <ytid-or-url> [shortTitle]
 *   Example: npm run stream:meta -- vol23 dQw4w9WgXcQ "vol.23"
 */

import fs from 'node:fs';
import path from 'node:path';

const [, , streamId, rawInput, shortTitleArg] = process.argv;

if (!streamId || !rawInput) {
  console.error('Usage: npm run stream:meta -- <streamId> <ytid-or-url> [shortTitle]');
  process.exit(1);
}

function extractVideoId(input: string): string {
  try {
    const u = new URL(input);
    if (u.hostname.includes('youtu.be')) return u.pathname.slice(1);
    const v = u.searchParams.get('v');
    if (v) return v;
  } catch {
    // Plain video id
  }
  return input.trim();
}

async function main() {
  const ytid = extractVideoId(rawInput);
  const res = await fetch(
    `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(ytid)}&format=json`,
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch YouTube oEmbed (${res.status}) for ${ytid}`);
  }
  const data = (await res.json()) as { title: string };
  const shortTitle = shortTitleArg ?? streamId;
  const today = new Date().toISOString().slice(0, 10);

  const outPath = path.resolve(`src/data/streams/${streamId}.yaml`);
  if (fs.existsSync(outPath)) {
    console.log(`Stream file already exists: ${outPath}`);
    console.log(`Fetched title: ${data.title}`);
    return;
  }

  const content = [
    `id: ${streamId}`,
    `shortTitle: ${JSON.stringify(shortTitle)}`,
    `title: ${JSON.stringify(data.title)}`,
    `ytid: ${JSON.stringify(ytid)}`,
    `order: 99`,
    `voices:`,
    `  - id: "01"`,
    `    text: "セリフ本文"`,
    `    ruby: "せりふほんぶん"`,
    `    start: 0`,
    `    duration: 2`,
    `    tags:`,
    `      - greeting`,
    `    createdAt: ${JSON.stringify(today)}`,
    ``,
  ].join('\n');

  fs.writeFileSync(outPath, content, 'utf-8');
  console.log(`Created ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
