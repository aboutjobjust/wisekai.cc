/**
 * Local waveform review & micro-trimming UI for wisekai.cc voice candidates.
 *
 * Usage:
 *   npm run voice:review -- <streamId> [--port 4329] [--audio <path>]
 *
 * Also supports reviewing & trimming an existing `src/data/streams/<streamId>.yaml`
 * directly when a workspace draft does not yet exist.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { refineCandidateAcoustically } from './voice-pipeline/acoustic.ts';
import { roundSec, serializeStreamYaml } from './voice-pipeline/parsers.ts';
import { buildReviewHtml } from './voice-pipeline/review-ui.ts';
import type {
  CandidateAligned,
  StreamMeta,
  StreamYamlData,
  TagDefinition,
  TranscriptSegment,
  VoiceYamlEntry,
  WorkspaceState,
} from './voice-pipeline/types.ts';

const STREAMS_DIR = path.resolve('src/data/streams');
const TAGS_PATH = path.resolve('src/data/tags.yaml');
const WORK_DIR = path.resolve('.tmp_audio');
const SOURCES_DIR = path.join(WORK_DIR, 'sources');
const WORKSPACES_DIR = path.join(WORK_DIR, 'workspace');

export interface ReviewServerOptions {
  streamId: string;
  port?: number;
  host?: string;
  audioPath?: string;
}

function getLanIpv4Addresses(): string[] {
  const nets = os.networkInterfaces();
  const addrs: string[] = [];
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        addrs.push(net.address);
      }
    }
  }
  return addrs;
}

function cleanRuby(raw: string): string {
  return raw.trim().replace(/[\s、。！？!?,."「」『』()（）…・]/g, '');
}

function normalizeCompareKey(raw: string): string {
  return raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/ー+/g, 'ー')
    .replace(/[\s、。！？!?,."「」『』()（）…・~〜―\-]/g, '');
}

function voicesEqual(a: VoiceYamlEntry, b: VoiceYamlEntry): boolean {
  return (
    a.text === b.text &&
    a.ruby === b.ruby &&
    a.start === b.start &&
    a.duration === b.duration &&
    (a.gain ?? 0) === (b.gain ?? 0) &&
    JSON.stringify(a.tags) === JSON.stringify(b.tags)
  );
}

export interface MergeExportResult {
  voices: VoiceYamlEntry[];
  addedCount: number;
  updatedCount: number;
  unchangedCount: number;
}

/**
 * Idempotently merge or replace selected review candidates into stream YAML voices.
 * Repeatedly clicking "merge" updates matching existing entries instead of duplicating them.
 */
export function mergeExportVoices(params: {
  baseVoices: readonly VoiceYamlEntry[];
  selected: CandidateAligned[];
  mode: 'merge' | 'replace';
  today: string;
}): MergeExportResult {
  const { baseVoices, selected, mode, today } = params;

  if (mode === 'replace') {
    const voices: VoiceYamlEntry[] = selected.map((c, i) => {
      const id = String(i + 1).padStart(2, '0');
      c.exportedVoiceId = id;
      return {
        id,
        text: c.text.trim(),
        ruby: cleanRuby(c.ruby) || c.text.trim(),
        start: roundSec(c.start, 2),
        duration: roundSec(Math.max(0.2, c.duration), 2),
        ...(c.gain && c.gain !== 0 ? { gain: Math.round(c.gain) } : {}),
        tags: c.tags ?? [],
        createdAt: today,
      };
    });
    return { voices, addedCount: voices.length, updatedCount: 0, unchangedCount: 0 };
  }

  const result: VoiceYamlEntry[] = baseVoices.map((v) => ({ ...v, tags: [...(v.tags ?? [])] }));
  let nextSeq = 1;
  for (const v of result) {
    const n = Number(v.id);
    if (Number.isInteger(n) && n >= nextSeq) nextSeq = n + 1;
  }
  const usedIds = new Set(result.map((v) => v.id));

  let addedCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;

  for (const c of selected) {
    const candText = c.text.trim();
    const candRuby = cleanRuby(c.ruby) || candText;
    const candStart = roundSec(c.start, 2);
    const candDur = roundSec(Math.max(0.2, c.duration), 2);
    const candGain = c.gain && c.gain !== 0 ? Math.round(c.gain) : undefined;
    const candTags = [...(c.tags ?? [])];

    const candTextKey = normalizeCompareKey(candText);
    const candRubyKey = normalizeCompareKey(candRuby);

    let matchIdx = -1;
    if (c.exportedVoiceId) {
      matchIdx = result.findIndex((v) => v.id === c.exportedVoiceId);
    }
    if (matchIdx < 0) {
      matchIdx = result.findIndex((v) => {
        if (Math.abs(v.start - candStart) > 2.5) return false;
        if (v.text.trim() === candText) return true;
        const vRubyKey = normalizeCompareKey(v.ruby);
        const vTextKey = normalizeCompareKey(v.text);
        return (
          (candRubyKey.length > 0 && vRubyKey === candRubyKey) ||
          (candTextKey.length > 0 && vTextKey === candTextKey)
        );
      });
    }

    if (matchIdx >= 0) {
      const existing = result[matchIdx]!;
      const updated: VoiceYamlEntry = {
        id: existing.id,
        text: candText,
        ruby: candRuby,
        start: candStart,
        duration: candDur,
        ...(candGain !== undefined ? { gain: candGain } : {}),
        tags: candTags,
        createdAt: existing.createdAt,
        ...(existing.updatedAt ? { updatedAt: existing.updatedAt } : {}),
      };
      c.exportedVoiceId = existing.id;
      if (voicesEqual(existing, updated)) {
        unchangedCount++;
      } else {
        updated.updatedAt = today;
        result[matchIdx] = updated;
        updatedCount++;
      }
      continue;
    }

    // Always append with a strictly increasing sequential ID (never fill gaps in existing IDs)
    while (usedIds.has(String(nextSeq).padStart(2, '0'))) nextSeq++;
    const newId = String(nextSeq).padStart(2, '0');
    nextSeq++;
    usedIds.add(newId);
    c.exportedVoiceId = newId;

    result.push({
      id: newId,
      text: candText,
      ruby: candRuby,
      start: candStart,
      duration: candDur,
      ...(candGain !== undefined ? { gain: candGain } : {}),
      tags: candTags,
      createdAt: today,
    });
    addedCount++;
  }

  return { voices: result, addedCount, updatedCount, unchangedCount };
}

function loadTags(): TagDefinition[] {
  const raw = fs.readFileSync(TAGS_PATH, 'utf-8');
  const parsed = parse(raw) as TagDefinition[];
  return [...parsed].sort((a, b) => a.order - b.order);
}

function loadExistingYaml(streamId: string): StreamYamlData | null {
  const yamlPath = path.join(STREAMS_DIR, `${streamId}.yaml`);
  if (!fs.existsSync(yamlPath)) return null;
  return parse(fs.readFileSync(yamlPath, 'utf-8')) as StreamYamlData;
}

function loadWorkspaceState(
  streamId: string,
  explicitAudioPath?: string,
): {
  state: WorkspaceState;
  statePath: string;
  transcript: TranscriptSegment[];
  audioPath: string | null;
} {
  const wsDir = path.join(WORKSPACES_DIR, streamId);
  fs.mkdirSync(wsDir, { recursive: true });
  const statePath = path.join(wsDir, 'candidates.aligned.json');
  const metaPath = path.join(wsDir, 'meta.json');
  const transcriptPath = path.join(wsDir, 'transcript.json');

  const transcript: TranscriptSegment[] = fs.existsSync(transcriptPath)
    ? (JSON.parse(fs.readFileSync(transcriptPath, 'utf-8')) as TranscriptSegment[])
    : [];

  let state: WorkspaceState;
  if (fs.existsSync(statePath)) {
    state = JSON.parse(fs.readFileSync(statePath, 'utf-8')) as WorkspaceState;
  } else {
    const existingYaml = loadExistingYaml(streamId);
    const meta: StreamMeta = fs.existsSync(metaPath)
      ? (JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as StreamMeta)
      : existingYaml
        ? {
            id: existingYaml.id,
            shortTitle: existingYaml.shortTitle,
            title: existingYaml.title,
            ytid: existingYaml.ytid,
            publishedAt: existingYaml.publishedAt,
            order: existingYaml.order,
          }
        : {
            id: streamId,
            shortTitle: streamId,
            title: streamId,
            ytid: '',
            order: 99,
          };

    const candidates: CandidateAligned[] = existingYaml
      ? existingYaml.voices.map((v) => ({
          id: v.id,
          text: v.text,
          ruby: v.ruby,
          start: v.start,
          duration: v.duration,
          gain: v.gain ?? 0,
          tags: v.tags ?? [],
          status: 'approved',
          alignment: {
            backend: 'none',
            coarseStart: v.start,
            coarseEnd: roundSec(v.start + v.duration, 2),
            shiftStartMs: 0,
            shiftEndMs: 0,
            confidence: 1,
            warnings: [],
          },
        }))
      : [];

    state = {
      meta,
      candidates,
      updatedAt: new Date().toISOString(),
    };
  }

  let audioPath: string | null = explicitAudioPath ?? state.meta.audioPath ?? null;
  if (audioPath && !fs.existsSync(audioPath)) {
    audioPath = null;
  }
  if (!audioPath && state.meta.ytid) {
    const sharedSource = path.join(SOURCES_DIR, `${state.meta.ytid}.m4a`);
    if (fs.existsSync(sharedSource)) {
      audioPath = sharedSource;
    }
  }

  return { state, statePath, transcript, audioPath };
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf-8');
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

interface WorkspaceSummary {
  id: string;
  shortTitle: string;
  title: string;
  order: number;
  totalCount: number;
  approvedCount: number;
  exportedCount: number;
}

function isSafeStreamId(id: string): boolean {
  return /^[a-zA-Z0-9_-]+$/.test(id);
}

function listAvailableWorkspaces(initialStreamId: string): WorkspaceSummary[] {
  const map = new Map<string, WorkspaceSummary>();
  if (fs.existsSync(WORKSPACES_DIR)) {
    for (const entry of fs.readdirSync(WORKSPACES_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory() || !isSafeStreamId(entry.name)) continue;
      if (entry.name.startsWith('__test_')) continue;
      const wsDir = path.join(WORKSPACES_DIR, entry.name);
      const alignedPath = path.join(wsDir, 'candidates.aligned.json');
      if (!fs.existsSync(alignedPath) && entry.name !== initialStreamId) continue;
      try {
        const ws = fs.existsSync(alignedPath)
          ? (JSON.parse(fs.readFileSync(alignedPath, 'utf-8')) as WorkspaceState)
          : null;
        const existingYaml = loadExistingYaml(entry.name);
        map.set(entry.name, {
          id: entry.name,
          shortTitle: ws?.meta.shortTitle ?? existingYaml?.shortTitle ?? entry.name,
          title: ws?.meta.title ?? existingYaml?.title ?? entry.name,
          order: ws?.meta.order ?? existingYaml?.order ?? 999,
          totalCount: ws?.candidates.length ?? existingYaml?.voices.length ?? 0,
          approvedCount: ws ? ws.candidates.filter((c) => c.status === 'approved').length : 0,
          exportedCount: existingYaml?.voices.length ?? 0,
        });
      } catch {
        // skip unreadable workspace
      }
    }
  }
  if (initialStreamId && isSafeStreamId(initialStreamId) && !map.has(initialStreamId)) {
    const existingYaml = loadExistingYaml(initialStreamId);
    map.set(initialStreamId, {
      id: initialStreamId,
      shortTitle: existingYaml?.shortTitle ?? initialStreamId,
      title: existingYaml?.title ?? initialStreamId,
      order: existingYaml?.order ?? 999,
      totalCount: existingYaml?.voices.length ?? 0,
      approvedCount: existingYaml?.voices.length ?? 0,
      exportedCount: existingYaml?.voices.length ?? 0,
    });
  }
  return Array.from(map.values()).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function startReviewServer(options: ReviewServerOptions): Promise<{
  server: http.Server;
  url: string;
  lanUrls: string[];
}> {
  const { streamId: defaultStreamId, port = 4329, host = '127.0.0.1', audioPath: explicitAudioPath } =
    options;
  const tags = loadTags();
  const html = buildReviewHtml(defaultStreamId);

  const workspaceCache = new Map<string, ReturnType<typeof loadWorkspaceState>>();
  const getWorkspace = (reqStreamId: string) => {
    const targetId = reqStreamId && isSafeStreamId(reqStreamId) ? reqStreamId : defaultStreamId;
    const cached = workspaceCache.get(targetId);
    if (cached) return { id: targetId, ...cached };
    const loaded = loadWorkspaceState(
      targetId,
      targetId === defaultStreamId ? explicitAudioPath : undefined,
    );
    workspaceCache.set(targetId, loaded);
    return { id: targetId, ...loaded };
  };

  // Preload default workspace
  const initialLoaded = getWorkspace(defaultStreamId);

  // Small in-memory LRU cache for ffmpeg WAV slices so re-selecting candidates is instant
  const wavCache = new Map<string, Buffer>();
  const MAX_CACHE_ITEMS = 60;

  const getWavSlice = (
    ws: ReturnType<typeof getWorkspace>,
    start: number,
    duration: number,
  ): Buffer => {
    if (!ws.audioPath) {
      throw new Error('音声ファイルが見つかりません');
    }
    const safeStart = roundSec(Math.max(0, start), 2);
    const safeDur = roundSec(Math.min(30, Math.max(0.4, duration)), 2);
    const key = `${ws.id}:${safeStart}:${safeDur}`;
    const cached = wavCache.get(key);
    if (cached) return cached;

    const wavBuf = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-ss',
        String(safeStart),
        '-t',
        String(safeDur),
        '-i',
        ws.audioPath,
        '-ac',
        '1',
        '-ar',
        '24000',
        '-c:a',
        'pcm_s16le',
        '-f',
        'wav',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 15 * 1024 * 1024 },
    );

    if (wavCache.size >= MAX_CACHE_ITEMS) {
      const oldestKey = wavCache.keys().next().value;
      if (oldestKey) wavCache.delete(oldestKey);
    }
    wavCache.set(key, wavBuf);
    return wavBuf;
  };

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      const pathname = urlObj.pathname;
      const reqStreamId = urlObj.searchParams.get('stream') ?? defaultStreamId;

      if (req.method === 'GET' && pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/workspaces') {
        sendJson(res, 200, {
          current: defaultStreamId,
          workspaces: listAvailableWorkspaces(defaultStreamId),
        });
        return;
      }

      const loaded = getWorkspace(reqStreamId);
      const yamlPath = path.join(STREAMS_DIR, `${loaded.id}.yaml`);

      if (req.method === 'GET' && pathname === '/api/state') {
        const existingYaml = loadExistingYaml(loaded.id);
        sendJson(res, 200, {
          streamId: loaded.id,
          meta: loaded.state.meta,
          candidates: loaded.state.candidates,
          tags,
          transcriptCount: loaded.transcript.length,
          existingVoicesCount: existingYaml?.voices.length ?? 0,
          yamlPath: path.relative(process.cwd(), yamlPath),
          hasAudio: Boolean(loaded.audioPath),
          workspaces: listAvailableWorkspaces(defaultStreamId),
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/transcript') {
        const q = (urlObj.searchParams.get('q') ?? '').trim().toLowerCase();
        const filtered = q
          ? loaded.transcript.filter((s) => s.text.toLowerCase().includes(q)).slice(0, 80)
          : loaded.transcript.slice(0, 60);
        sendJson(res, 200, { segments: filtered });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/audio') {
        const start = Number(urlObj.searchParams.get('start') ?? '0');
        const duration = Number(urlObj.searchParams.get('duration') ?? '6');
        const wavBuf = getWavSlice(loaded, start, duration);
        res.writeHead(200, {
          'Content-Type': 'audio/wav',
          'Content-Length': String(wavBuf.byteLength),
          'Cache-Control': 'private, max-age=60',
        });
        res.end(wavBuf);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/snap') {
        if (!loaded.audioPath) {
          sendJson(res, 400, { error: '音声ファイルが利用できません' });
          return;
        }
        const body = (await readJsonBody(req)) as { start?: number; duration?: number };
        const start = Number(body.start ?? 0);
        const duration = Math.max(0.3, Number(body.duration ?? 1.5));
        const refined = refineCandidateAcoustically(loaded.audioPath, start, start + duration);
        sendJson(res, 200, refined);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/save') {
        const body = (await readJsonBody(req)) as { candidates?: CandidateAligned[] };
        if (Array.isArray(body.candidates)) {
          loaded.state.candidates = body.candidates;
          loaded.state.updatedAt = new Date().toISOString();
          fs.writeFileSync(loaded.statePath, JSON.stringify(loaded.state, null, 2), 'utf-8');
        }
        sendJson(res, 200, { ok: true, count: loaded.state.candidates.length });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/export') {
        const body = (await readJsonBody(req)) as {
          mode?: 'merge' | 'replace';
          includePending?: boolean;
        };
        const mode = body.mode === 'replace' ? 'replace' : 'merge';
        const includePending = Boolean(body.includePending);

        const selected = loaded.state.candidates.filter(
          (c) => c.status === 'approved' || (includePending && c.status === 'pending'),
        );
        if (selected.length === 0) {
          sendJson(res, 400, { error: '書き出す対象（採用済み候補）が 0 件です。' });
          return;
        }

        const today = new Date().toISOString().slice(0, 10);
        const existingYaml = loadExistingYaml(loaded.id);
        const baseVoices: VoiceYamlEntry[] = existingYaml ? [...existingYaml.voices] : [];

        const merged = mergeExportVoices({
          baseVoices,
          selected,
          mode,
          today,
        });

        const outStream: StreamYamlData = {
          id: existingYaml?.id ?? loaded.state.meta.id,
          shortTitle: existingYaml?.shortTitle ?? loaded.state.meta.shortTitle,
          title: existingYaml?.title ?? loaded.state.meta.title,
          ytid: existingYaml?.ytid ?? loaded.state.meta.ytid,
          publishedAt: existingYaml?.publishedAt ?? loaded.state.meta.publishedAt,
          order: existingYaml?.order ?? loaded.state.meta.order,
          voices: merged.voices,
        };

        fs.mkdirSync(STREAMS_DIR, { recursive: true });
        fs.writeFileSync(yamlPath, serializeStreamYaml(outStream), 'utf-8');

        // Persist review state (including exportedVoiceId mappings)
        loaded.state.updatedAt = new Date().toISOString();
        fs.writeFileSync(loaded.statePath, JSON.stringify(loaded.state, null, 2), 'utf-8');

        sendJson(res, 200, {
          ok: true,
          yamlPath: path.relative(process.cwd(), yamlPath),
          exportedCount: merged.addedCount + merged.updatedCount,
          addedCount: merged.addedCount,
          updatedCount: merged.updatedCount,
          unchangedCount: merged.unchangedCount,
          totalVoices: merged.voices.length,
          candidates: loaded.state.candidates,
          nextCommand: `npm run voice:sync -- --stream ${loaded.id} --loudnorm --upload`,
        });
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      const localHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
      const url = `http://${localHost}:${actualPort}`;
      const lanUrls =
        host === '0.0.0.0' || host === '::'
          ? getLanIpv4Addresses().map((ip) => `http://${ip}:${actualPort}`)
          : [];

      console.log(`[voice:review] Ready`);
      console.log(`  Local:  ${url}`);
      for (const lanUrl of lanUrls) {
        console.log(`  LAN:    ${lanUrl}`);
      }
      console.log(
        `  stream: ${defaultStreamId} (${initialLoaded.state.candidates.length} candidates)`,
      );
      console.log(`  audio:  ${initialLoaded.audioPath ?? '(none)'}`);
      console.log(`  Press Ctrl+C to stop.`);
      resolve({ server, url, lanUrls });
    });
  });
}

function parseCliArgs(argv: string[]) {
  let streamId = '';
  let port = 4329;
  let host = '127.0.0.1';
  let audioPath: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--port' && argv[i + 1]) {
      port = Number(argv[++i]) || 4329;
    } else if (a === '--host' && argv[i + 1]) {
      host = argv[++i]!;
    } else if (a === '--lan') {
      host = '0.0.0.0';
    } else if (a === '--audio' && argv[i + 1]) {
      audioPath = path.resolve(argv[++i]!);
    } else if (!a.startsWith('-') && !streamId) {
      streamId = a;
    }
  }
  return { streamId, port, host, audioPath };
}

const isDirectEntry =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.streamId) {
    const avail = listAvailableWorkspaces('');
    if (avail.length > 0) {
      opts.streamId = avail[0]!.id;
    } else {
      console.error(
        'Usage: npm run voice:review -- [streamId] [--port 4329] [--lan | --host 0.0.0.0] [--audio <path>]',
      );
      process.exit(1);
    }
  }
  startReviewServer(opts).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
