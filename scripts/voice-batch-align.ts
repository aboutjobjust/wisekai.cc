/**
 * Batch local forced alignment + BGM-adaptive acoustic edge snapping across multiple stream workspaces.
 * Loads Qwen3-ForcedAligner-0.6B (or wav2vec2) once per worker process instead of once per stream.
 *
 * Usage:
 *   node scripts/voice-batch-align.ts --streams vol10,vol11,vol12 [--backend qwen3] [--workers 2] [--force]
 *   node scripts/voice-batch-align.ts --all [--backend qwen3] [--workers 2]
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { refineCandidateAcoustically } from './voice-pipeline/acoustic.ts';
import { extractContextWindow, roundSec } from './voice-pipeline/parsers.ts';
import type {
  AlignmentInfo,
  CandidateAligned,
  CandidateRaw,
  StreamMeta,
  TranscriptSegment,
  WorkspaceState,
} from './voice-pipeline/types.ts';

interface PythonAlignRow {
  index: number;
  ok: boolean;
  backend: 'wav2vec2' | 'qwen3';
  alignedStart?: number;
  alignedEnd?: number;
  confidence: number;
  warnings: string[];
}

interface BatchJobSpec {
  streamId: string;
  wsDir: string;
  meta: StreamMeta;
  audioPath: string;
  enriched: Array<
    CandidateRaw & {
      end: number;
      duration: number;
      windowStart: number;
      windowEnd: number;
      windowText?: string;
    }
  >;
  inPath: string;
  outPath: string;
}

const WORKSPACES_DIR = path.resolve('.tmp_audio/workspace');
const PYTHON_ALIGNER = path.resolve('scripts/align-candidates.py');

function hasNvidiaGpu(): boolean {
  return spawnSync('nvidia-smi', ['-L'], { stdio: 'ignore' }).status === 0;
}

function parseArgs(argv: string[]) {
  let streams: string[] = [];
  let all = false;
  let backend: 'qwen3' | 'wav2vec2' = 'qwen3';
  let workers = 1;
  let windowPadSec = 3.0;
  let force = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--all') all = true;
    else if (a === '--force') force = true;
    else if (a === '--streams' && argv[i + 1]) {
      streams = argv[++i]!
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (a === '--backend' && argv[i + 1]) {
      backend = argv[++i] as 'qwen3' | 'wav2vec2';
    } else if (a === '--workers' && argv[i + 1]) {
      workers = Math.max(1, Math.min(4, Number(argv[++i]) || 2));
    } else if (a === '--window-pad' && argv[i + 1]) {
      windowPadSec = Number(argv[++i]) || 3.0;
    }
  }
  return { streams, all, backend, workers, windowPadSec, force };
}

function prepareJobs(
  streamIds: string[],
  windowPadSec: number,
  force: boolean,
): BatchJobSpec[] {
  const jobs: BatchJobSpec[] = [];

  for (const streamId of streamIds) {
    const wsDir = path.join(WORKSPACES_DIR, streamId);
    const metaPath = path.join(wsDir, 'meta.json');
    const rawPath = path.join(wsDir, 'candidates.raw.json');
    const alignedPath = path.join(wsDir, 'candidates.aligned.json');
    const transcriptPath = path.join(wsDir, 'transcript.json');

    if (!fs.existsSync(metaPath) || !fs.existsSync(rawPath)) {
      console.warn(`[skip] ${streamId}: missing meta.json or candidates.raw.json`);
      continue;
    }
    if (!force && fs.existsSync(alignedPath)) {
      console.log(`[skip] ${streamId}: candidates.aligned.json already exists (use --force to redo)`);
      continue;
    }

    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as StreamMeta;
    const audioPath = meta.audioPath;
    if (!audioPath || !fs.existsSync(audioPath)) {
      console.warn(`[skip] ${streamId}: audio file missing (${audioPath ?? 'none'})`);
      continue;
    }

    const rawCandidates = JSON.parse(fs.readFileSync(rawPath, 'utf-8')) as CandidateRaw[];
    const transcript: TranscriptSegment[] = fs.existsSync(transcriptPath)
      ? (JSON.parse(fs.readFileSync(transcriptPath, 'utf-8')) as TranscriptSegment[])
      : [];

    const enriched = rawCandidates.map((c) => {
      const coarseEnd = c.end ?? c.start + (c.duration ?? 2.0);
      const desiredStart = Math.max(0, c.start - windowPadSec);
      const desiredEnd = coarseEnd + windowPadSec;
      const overlapping = transcript.filter((s) => s.end >= desiredStart && s.start <= desiredEnd);
      const windowStart =
        overlapping.length > 0 ? Math.max(0, overlapping[0]!.start - 0.15) : desiredStart;
      const windowEnd =
        overlapping.length > 0 ? overlapping[overlapping.length - 1]!.end + 0.15 : desiredEnd;
      const windowText =
        overlapping.length > 0
          ? overlapping
              .map((s) => s.text.trim())
              .filter(Boolean)
              .join(' ')
          : c.contextText?.trim() || extractContextWindow(transcript, desiredStart, desiredEnd);

      return {
        ...c,
        end: roundSec(coarseEnd, 2),
        duration: roundSec(Math.max(0.3, coarseEnd - c.start), 2),
        windowStart: roundSec(windowStart, 3),
        windowEnd: roundSec(windowEnd, 3),
        ...(windowText ? { windowText, contextText: c.contextText?.trim() || windowText } : {}),
      };
    });

    const inPath = path.join(wsDir, 'batch_align_in.tmp.json');
    const outPath = path.join(wsDir, 'batch_align_out.tmp.json');
    fs.writeFileSync(inPath, JSON.stringify(enriched, null, 2), 'utf-8');

    jobs.push({ streamId, wsDir, meta, audioPath, enriched, inPath, outPath });
  }
  return jobs;
}

function finalizeJob(job: BatchJobSpec, backend: 'qwen3' | 'wav2vec2') {
  const pyRows = JSON.parse(fs.readFileSync(job.outPath, 'utf-8')) as PythonAlignRow[];
  const alignedList: CandidateAligned[] = [];

  for (let i = 0; i < job.enriched.length; i++) {
    const c = job.enriched[i]!;
    const coarseStart = c.start;
    const coarseEnd = c.end;
    const py = pyRows[i];
    const warnings: string[] = [...(py?.warnings ?? [])];

    let baseStart = coarseStart;
    let baseEnd = coarseEnd;
    let confidence = 0.5;
    let usedBackend: AlignmentInfo['backend'] = backend;

    if (py?.ok && typeof py.alignedStart === 'number' && typeof py.alignedEnd === 'number') {
      baseStart = py.alignedStart;
      baseEnd = py.alignedEnd;
      confidence = py.confidence;
    } else {
      usedBackend = 'acoustic';
      confidence = 0.35;
    }

    let finalStart = baseStart;
    let finalEnd = baseEnd;
    let acousticStart: number | undefined;
    let acousticEnd: number | undefined;
    let noiseFloorDb: number | undefined;
    let speechRmsDb: number | undefined;
    let recommendedGainDb: number | undefined;

    const narrow = Boolean(py?.ok);
    try {
      const ac = refineCandidateAcoustically(job.audioPath, baseStart, baseEnd, {
        searchBeforeStartSec: narrow ? 0.18 : 0.45,
        searchAfterStartSec: narrow ? 0.15 : 0.45,
        searchBeforeEndSec: narrow ? 0.15 : 0.35,
        searchAfterEndSec: narrow ? 0.25 : 0.55,
        preRollSec: 0.04,
        postRollSec: 0.08,
        contextPaddingSec: 2.0,
      });
      finalStart = ac.start;
      finalEnd = ac.end;
      acousticStart = ac.start;
      acousticEnd = ac.end;
      noiseFloorDb = ac.noiseFloorDb;
      speechRmsDb = ac.speechRmsDb;
      recommendedGainDb = ac.recommendedGainDb;
      if (!py?.ok) {
        confidence = ac.adjusted ? 0.62 : 0.4;
      }
    } catch (err) {
      warnings.push(`acoustic_error: ${err instanceof Error ? err.message : String(err)}`);
    }

    const duration = roundSec(Math.max(0.3, finalEnd - finalStart), 2);
    const shiftStartMs = Math.round((finalStart - coarseStart) * 1000);
    const shiftEndMs = Math.round((finalStart + duration - coarseEnd) * 1000);
    if (Math.abs(shiftStartMs) > 2500 || Math.abs(shiftEndMs) > 2500) {
      warnings.push(`large_shift (${shiftStartMs}ms / ${shiftEndMs}ms)`);
    }

    alignedList.push({
      id: c.id ?? String(i + 1).padStart(2, '0'),
      text: c.text,
      ruby: c.ruby,
      start: roundSec(finalStart, 2),
      duration,
      gain: recommendedGainDb ?? 0,
      tags: c.tags,
      ...(c.reason ? { reason: c.reason } : {}),
      ...(c.contextText ? { contextText: c.contextText } : {}),
      status: 'pending',
      alignment: {
        backend: usedBackend,
        coarseStart: roundSec(coarseStart, 2),
        coarseEnd: roundSec(coarseEnd, 2),
        ...(py?.ok ? { alignedStart: py.alignedStart, alignedEnd: py.alignedEnd } : {}),
        ...(acousticStart != null ? { acousticStart, acousticEnd } : {}),
        shiftStartMs,
        shiftEndMs,
        confidence: Number(confidence.toFixed(3)),
        ...(noiseFloorDb != null ? { noiseFloorDb } : {}),
        ...(speechRmsDb != null ? { speechRmsDb } : {}),
        ...(recommendedGainDb != null ? { recommendedGainDb } : {}),
        warnings,
      },
    });
  }

  const state: WorkspaceState = {
    meta: job.meta,
    candidates: alignedList,
    updatedAt: new Date().toISOString(),
  };
  const alignedPath = path.join(job.wsDir, 'candidates.aligned.json');
  fs.writeFileSync(alignedPath, JSON.stringify(state, null, 2), 'utf-8');

  try {
    fs.unlinkSync(job.inPath);
    fs.unlinkSync(job.outPath);
  } catch {
    // ignore cleanup
  }

  const avgConf = Math.round(
    (alignedList.reduce((sum, c) => sum + c.alignment.confidence, 0) /
      Math.max(1, alignedList.length)) *
      100,
  );
  console.log(
    `[finalized] ${job.streamId}: ${alignedList.length} candidates (avg conf=${avgConf}%)`,
  );
}

function runWorkerBatch(
  workerIdx: number,
  jobs: BatchJobSpec[],
  backend: 'qwen3' | 'wav2vec2',
  windowPadSec: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const manifestPath = path.resolve(`.tmp_audio/batch_worker_${workerIdx}.tmp.json`);
    fs.writeFileSync(
      manifestPath,
      JSON.stringify(
        jobs.map((j) => ({
          label: j.streamId,
          audio: j.audioPath,
          input: j.inPath,
          output: j.outPath,
        })),
        null,
        2,
      ),
      'utf-8',
    );

    const uvArgs = ['run'];
    if (!hasNvidiaGpu()) {
      uvArgs.push('--index', 'https://download.pytorch.org/whl/cpu');
    }
    if (backend === 'qwen3') {
      uvArgs.push('--with', 'qwen-asr');
    }
    uvArgs.push(
      PYTHON_ALIGNER,
      '--batch',
      manifestPath,
      '--backend',
      backend,
      '--window-pad',
      String(windowPadSec),
    );

    console.log(
      `[worker ${workerIdx}] Starting ${backend} for ${jobs.length} streams: ${jobs.map((j) => j.streamId).join(', ')}`,
    );
    const proc = spawn('uv', uvArgs, {
      stdio: 'inherit',
      env: {
        ...process.env,
        OMP_NUM_THREADS: '4',
        MALLOC_ARENA_MAX: '2',
      },
    });

    proc.on('close', (code) => {
      try {
        fs.unlinkSync(manifestPath);
      } catch {
        // ignore
      }
      if (code !== 0) {
        reject(new Error(`Worker ${workerIdx} exited with code ${code}`));
        return;
      }
      for (const job of jobs) {
        finalizeJob(job, backend);
      }
      resolve();
    });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let streamIds = opts.streams;
  if (opts.all) {
    streamIds = fs
      .readdirSync(WORKSPACES_DIR)
      .filter((d) => !d.startsWith('__test_') && fs.existsSync(path.join(WORKSPACES_DIR, d, 'candidates.raw.json')))
      .sort();
  }
  if (streamIds.length === 0) {
    console.error('Usage: node scripts/voice-batch-align.ts --streams vol10,vol11 | --all');
    process.exit(1);
  }

  const jobs = prepareJobs(streamIds, opts.windowPadSec, opts.force);
  if (jobs.length === 0) {
    console.log('No pending jobs to align.');
    return;
  }

  const workerCount = Math.min(opts.workers, jobs.length);
  const buckets: BatchJobSpec[][] = Array.from({ length: workerCount }, () => []);
  jobs.forEach((job, idx) => {
    buckets[idx % workerCount]!.push(job);
  });

  await Promise.all(
    buckets.map((bucket, idx) => runWorkerBatch(idx + 1, bucket, opts.backend, opts.windowPadSec)),
  );
  console.log(`=== BATCH ALIGN COMPLETE (${jobs.length} streams) ===`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
