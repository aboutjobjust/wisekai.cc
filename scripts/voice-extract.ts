/**
 * AI voice-candidate extraction & local precision alignment CLI for wisekai.cc.
 *
 * Pipeline stages:
 *   1. Fetch metadata, audio, and coarse transcript (YouTube json3 / SRT / VTT / Whisper JSON / optional live chat).
 *   2. Extract voice button candidates via LLM API (--llm gemini|openai|anthropic) OR emit ready-to-use prompts
 *      for local AI agents (Claude Code / T3 Code / etc.) when --llm none (default).
 *   3. Local precision timestamp alignment ONLY on short ±pad windows around each candidate:
 *      - wav2vec2: reazon-research/japanese-wav2vec2-base-rs35kh + Star-token Subsequence CTC on `ruby`
 *      - qwen3:    Qwen/Qwen3-ForcedAligner-0.6B with surrounding context transcript
 *      - acoustic: BGM-adaptive bandpass RMS energy onset/offset snapping + gain estimation (always layered on top)
 *   4. Launch local waveform review UI (`--review`) or write a draft YAML (`--write-draft`).
 *
 * Examples:
 *   # Step 1 (no API key required): fetch assets & generate prompt for your AI agent
 *   npm run voice:extract -- vol10 <ytid-or-url> --short-title "vol.10"
 *
 *   # Step 2 (after saving candidates.raw.json): run precision alignment + launch review UI
 *   npm run voice:extract -- vol10 --from-candidates --align wav2vec2 --review
 *
 *   # One-shot with Gemini API + Qwen3-ForcedAligner + review UI
 *   GEMINI_API_KEY=... npm run voice:extract -- vol10 <ytid-or-url> --llm gemini --align qwen3 --review
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { refineCandidateAcoustically } from './voice-pipeline/acoustic.ts';
import { runLlmExtraction, type LlmProvider } from './voice-pipeline/llm.ts';
import {
  buildExtractionPrompt,
  chunkTranscriptSegments,
  extractContextWindow,
  parseLiveChatSpikes,
  parseTranscriptFile,
  roundSec,
  serializeStreamYaml,
} from './voice-pipeline/parsers.ts';
import type {
  AlignmentInfo,
  CandidateAligned,
  CandidateRaw,
  ChatSpike,
  StreamMeta,
  StreamYamlData,
  TagDefinition,
  TranscriptSegment,
  VoiceYamlEntry,
  WorkspaceState,
} from './voice-pipeline/types.ts';
import {
  downloadLiveChatJson,
  downloadSubtitlesJson3,
  ensureSourceAudio,
  extractVideoId,
  fetchYouTubeMeta,
  type YtDlpAuthOptions,
} from './voice-pipeline/ytdlp.ts';
import { startReviewServer } from './voice-review.ts';

type AlignBackend = 'auto' | 'wav2vec2' | 'qwen3' | 'acoustic' | 'none';

interface CliOptions {
  streamId: string;
  ytInput?: string;
  shortTitle?: string;
  order?: number;
  audioPath?: string;
  transcriptPath?: string;
  fromCandidates?: string;
  llm: LlmProvider;
  model?: string;
  align: AlignBackend;
  alignModel?: string;
  windowPadSec: number;
  withChat: boolean;
  skipAudioDownload: boolean;
  review: boolean;
  port: number;
  host: string;
  writeDraft: boolean;
  targetCount: number;
  auth: YtDlpAuthOptions;
  help: boolean;
}

interface PythonAlignRow {
  index: number;
  ok: boolean;
  backend: 'wav2vec2' | 'qwen3';
  alignedStart?: number;
  alignedEnd?: number;
  confidence: number;
  warnings: string[];
}

const STREAMS_DIR = path.resolve('src/data/streams');
const TAGS_PATH = path.resolve('src/data/tags.yaml');
const WORK_DIR = path.resolve('.tmp_audio');
const SOURCES_DIR = path.join(WORK_DIR, 'sources');
const WORKSPACES_DIR = path.join(WORK_DIR, 'workspace');
const PYTHON_ALIGNER = path.resolve('scripts/align-candidates.py');

function printHelp() {
  console.log(`Usage:
  npm run voice:extract -- <streamId> [ytid-or-url] [options]

Options:
  --short-title <label>           短縮タイトル (例: "vol.10")
  --order <number>                配信順ソート番号 (デフォルト: 既存最大 + 1)
  --audio <path>                  手元の音声ファイルを直接指定 (yt-dlp スキップ)
  --transcript <path>             手元の字幕/文字起こし (.json3/.srt/.vtt/.json) を指定
  --cookies <file>                メンバー限定配信用 cookies.txt
  --cookies-from-browser <name>   ブラウザ Cookie を使用 (例: chrome, firefox)
  --with-chat                     ライブチャットリプレイから盛り上がり区間を抽出
  --skip-audio                    音声ダウンロードをスキップ (プロンプト生成のみ等)

  --llm <none|gemini|openai|anthropic>
                                  候補抽出方法 (デフォルト: none = プロンプト出力)
  --model <name>                  LLM モデル名の上書き
  --target-count <n>              目標抽出件数 (デフォルト: 24)
  --from-candidates [path]        既存の candidates.raw.json からアラインメント以降を実行

  --align <auto|qwen3|wav2vec2|acoustic|none>
                                  局所タイムスタンプ精密化バックエンド (デフォルト: auto=qwen3)
  --align-model <hf-id>           Forced Aligner の Hugging Face モデル ID 上書き
  --window-pad <sec>              候補前後ウィンドウ幅秒数 (デフォルト: 3.0)

  --write-draft                   src/data/streams/<streamId>.yaml にドラフト出力
  --review                        完了後に波形レビューUIを起動
  --port <number>                 レビューUIポート番号 (デフォルト: 4329)
  --lan                           レビューUIを LAN 内 (0.0.0.0) に公開してスマホ等から確認可能にする
  --host <addr>                   レビューUIのバインドアドレス (デフォルト: 127.0.0.1)
  -h, --help                      このヘルプを表示`);
}

function parseCliArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    streamId: '',
    llm: 'none',
    align: 'auto',
    windowPadSec: 3.0,
    withChat: false,
    skipAudioDownload: false,
    review: false,
    port: 4329,
    host: '127.0.0.1',
    writeDraft: false,
    targetCount: 24,
    auth: {},
    help: false,
  };

  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--short-title' && argv[i + 1]) opts.shortTitle = argv[++i];
    else if (a === '--order' && argv[i + 1]) opts.order = Number(argv[++i]);
    else if (a === '--audio' && argv[i + 1]) opts.audioPath = path.resolve(argv[++i]!);
    else if (a === '--transcript' && argv[i + 1]) opts.transcriptPath = path.resolve(argv[++i]!);
    else if (a === '--cookies' && argv[i + 1]) opts.auth.cookies = path.resolve(argv[++i]!);
    else if (a === '--cookies-from-browser' && argv[i + 1])
      opts.auth.cookiesFromBrowser = argv[++i];
    else if (a === '--with-chat') opts.withChat = true;
    else if (a === '--skip-audio') opts.skipAudioDownload = true;
    else if (a === '--llm' && argv[i + 1]) opts.llm = argv[++i] as LlmProvider;
    else if (a === '--model' && argv[i + 1]) opts.model = argv[++i];
    else if (a === '--target-count' && argv[i + 1]) opts.targetCount = Number(argv[++i]) || 24;
    else if (a === '--from-candidates') {
      const next = argv[i + 1];
      if (next && !next.startsWith('-')) {
        opts.fromCandidates = path.resolve(argv[++i]!);
      } else {
        opts.fromCandidates = '__DEFAULT__';
      }
    } else if (a === '--align' && argv[i + 1]) opts.align = argv[++i] as AlignBackend;
    else if (a === '--align-model' && argv[i + 1]) opts.alignModel = argv[++i];
    else if (a === '--window-pad' && argv[i + 1]) opts.windowPadSec = Number(argv[++i]) || 4.5;
    else if (a === '--write-draft') opts.writeDraft = true;
    else if (a === '--review') opts.review = true;
    else if (a === '--port' && argv[i + 1]) opts.port = Number(argv[++i]) || 4329;
    else if (a === '--host' && argv[i + 1]) opts.host = argv[++i]!;
    else if (a === '--lan') opts.host = '0.0.0.0';
    else if (a === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    } else if (!a.startsWith('--')) positionals.push(a);
  }

  opts.streamId = positionals[0] ?? '';
  opts.ytInput = positionals[1];
  return opts;
}

function loadTags(): TagDefinition[] {
  return (parse(fs.readFileSync(TAGS_PATH, 'utf-8')) as TagDefinition[]).sort(
    (a, b) => a.order - b.order,
  );
}

function loadExampleVoices(): { examples: VoiceYamlEntry[]; nextOrder: number } {
  const files = fs
    .readdirSync(STREAMS_DIR)
    .filter((f) => f.endsWith('.yaml'))
    .sort();
  const examples: VoiceYamlEntry[] = [];
  let maxOrder = 0;

  for (const file of files) {
    const data = parse(fs.readFileSync(path.join(STREAMS_DIR, file), 'utf-8')) as StreamYamlData;
    if (typeof data.order === 'number' && data.order > maxOrder) maxOrder = data.order;
    for (const v of data.voices.slice(0, 2)) {
      examples.push(v);
    }
  }
  return { examples, nextOrder: maxOrder + 1 };
}

function hasUvCommand(): boolean {
  const res = spawnSync('uv', ['--version'], { stdio: 'ignore' });
  return res.status === 0;
}

function hasNvidiaGpu(): boolean {
  const res = spawnSync('nvidia-smi', ['-L'], { stdio: 'ignore' });
  return res.status === 0;
}

function runPythonForcedAligner(params: {
  backend: 'wav2vec2' | 'qwen3';
  audioPath: string;
  candidates: CandidateRaw[];
  wsDir: string;
  windowPadSec: number;
  alignModel?: string;
}): PythonAlignRow[] {
  const { backend, audioPath, candidates, wsDir, windowPadSec, alignModel } = params;
  const inPath = path.join(wsDir, 'align_input.tmp.json');
  const outPath = path.join(wsDir, 'align_output.tmp.json');
  fs.writeFileSync(inPath, JSON.stringify(candidates, null, 2), 'utf-8');

  const uvArgs = ['run'];
  if (!hasNvidiaGpu()) {
    // Avoid downloading ~3GB of CUDA wheels on CPU-only machines
    uvArgs.push('--index', 'https://download.pytorch.org/whl/cpu');
  }
  if (backend === 'qwen3') {
    uvArgs.push('--with', 'qwen-asr');
  }
  uvArgs.push(
    PYTHON_ALIGNER,
    '--audio',
    audioPath,
    '--input',
    inPath,
    '--output',
    outPath,
    '--backend',
    backend,
    '--window-pad',
    String(windowPadSec),
  );
  if (alignModel) {
    uvArgs.push('--model', alignModel);
  }

  console.log(
    `[align:${backend}] Running local forced alignment for ${candidates.length} candidates...`,
  );
  execFileSync('uv', uvArgs, { stdio: 'inherit' });

  const result = JSON.parse(fs.readFileSync(outPath, 'utf-8')) as PythonAlignRow[];
  try {
    fs.unlinkSync(inPath);
    fs.unlinkSync(outPath);
  } catch {
    // ignore cleanup error
  }
  return result;
}

function alignAllCandidates(params: {
  rawCandidates: CandidateRaw[];
  transcript: TranscriptSegment[];
  audioPath?: string;
  alignBackend: AlignBackend;
  alignModel?: string;
  windowPadSec: number;
  wsDir: string;
}): CandidateAligned[] {
  const { rawCandidates, transcript, audioPath, alignBackend, alignModel, windowPadSec, wsDir } =
    params;

  // Enrich each candidate with exact transcript-aligned window boundaries [windowStart, windowEnd]
  // and full windowText so Forced Aligner receives a 1:1 audio-to-text window without edge drift.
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

  // Resolve effective backend
  let effectiveBackend: 'wav2vec2' | 'qwen3' | 'acoustic' | 'none' = 'none';
  if (!audioPath || alignBackend === 'none') {
    effectiveBackend = 'none';
  } else if (alignBackend === 'acoustic') {
    effectiveBackend = 'acoustic';
  } else if (alignBackend === 'qwen3' || alignBackend === 'wav2vec2') {
    effectiveBackend = alignBackend;
  } else {
    // auto: prefer Qwen3-ForcedAligner-0.6B when uv is present (highest JP accuracy), else acoustic
    effectiveBackend = hasUvCommand() ? 'qwen3' : 'acoustic';
  }

  let pyRows: PythonAlignRow[] | null = null;
  if (audioPath && (effectiveBackend === 'wav2vec2' || effectiveBackend === 'qwen3')) {
    try {
      pyRows = runPythonForcedAligner({
        backend: effectiveBackend,
        audioPath,
        candidates: enriched,
        wsDir,
        windowPadSec,
        alignModel,
      });
    } catch (err) {
      console.warn(
        `[align:${effectiveBackend}] Failed (${err instanceof Error ? err.message : String(err)}). Falling back to acoustic edge refinement.`,
      );
      effectiveBackend = 'acoustic';
      pyRows = null;
    }
  }

  const alignedList: CandidateAligned[] = [];
  for (let i = 0; i < enriched.length; i++) {
    const c = enriched[i]!;
    const coarseStart = c.start;
    const coarseEnd = c.end ?? roundSec(coarseStart + (c.duration ?? 2.0), 2);
    const py = pyRows?.[i];
    const warnings: string[] = [...(py?.warnings ?? [])];

    let baseStart = coarseStart;
    let baseEnd = coarseEnd;
    let confidence = 0.5;
    let usedBackend: AlignmentInfo['backend'] = effectiveBackend;

    if (py?.ok && typeof py.alignedStart === 'number' && typeof py.alignedEnd === 'number') {
      baseStart = py.alignedStart;
      baseEnd = py.alignedEnd;
      confidence = py.confidence;
    } else if (py && !py.ok) {
      usedBackend = audioPath ? 'acoustic' : 'none';
      confidence = 0.35;
    }

    let finalStart = baseStart;
    let finalEnd = baseEnd;
    let acousticStart: number | undefined;
    let acousticEnd: number | undefined;
    let noiseFloorDb: number | undefined;
    let speechRmsDb: number | undefined;
    let recommendedGainDb: number | undefined;

    if (audioPath && effectiveBackend !== 'none') {
      // Layer BGM-adaptive acoustic onset/offset snapping on top of forced alignment:
      // tighter search window when neural aligner succeeded, wider when acoustic-only.
      const narrow = Boolean(py?.ok);
      try {
        const ac = refineCandidateAcoustically(audioPath, baseStart, baseEnd, {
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

  return alignedList;
}

function writePromptsToWorkspace(params: {
  wsDir: string;
  meta: StreamMeta;
  segments: TranscriptSegment[];
  tags: TagDefinition[];
  examples: VoiceYamlEntry[];
  chatSpikes: ChatSpike[];
  targetCount: number;
}): string[] {
  const { wsDir, meta, segments, tags, examples, chatSpikes, targetCount } = params;
  const chunks = chunkTranscriptSegments(segments, 900, 30);
  const perChunk = Math.max(8, Math.ceil(targetCount / Math.max(1, chunks.length)));
  const written: string[] = [];

  if (chunks.length <= 1) {
    const promptPath = path.join(wsDir, 'llm_prompt.md');
    const prompt = buildExtractionPrompt({
      meta,
      segments,
      tags,
      examples,
      chatSpikes,
      targetCount,
    });
    fs.writeFileSync(promptPath, prompt, 'utf-8');
    written.push(promptPath);
  } else {
    // Also write combined full prompt and per-chunk prompts
    for (const chunk of chunks) {
      const p = path.join(wsDir, `llm_prompt_part${chunk.index + 1}.md`);
      const chunkSpikes = chatSpikes.filter(
        (s) => s.end >= chunk.startSec && s.start <= chunk.endSec,
      );
      const prompt = buildExtractionPrompt({
        meta,
        segments: chunk.segments,
        tags,
        examples,
        chatSpikes: chunkSpikes,
        targetCount: perChunk,
      });
      fs.writeFileSync(p, prompt, 'utf-8');
      written.push(p);
    }
    const fullPath = path.join(wsDir, 'llm_prompt.md');
    fs.writeFileSync(
      fullPath,
      buildExtractionPrompt({ meta, segments, tags, examples, chatSpikes, targetCount }),
      'utf-8',
    );
    written.unshift(fullPath);
  }
  return written;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help || !opts.streamId) {
    printHelp();
    process.exit(opts.help ? 0 : 1);
  }

  const wsDir = path.join(WORKSPACES_DIR, opts.streamId);
  fs.mkdirSync(wsDir, { recursive: true });
  const metaPath = path.join(wsDir, 'meta.json');
  const transcriptJsonPath = path.join(wsDir, 'transcript.json');
  const chatSpikesPath = path.join(wsDir, 'chat_spikes.json');
  const rawCandidatesPath = path.join(wsDir, 'candidates.raw.json');
  const alignedStatePath = path.join(wsDir, 'candidates.aligned.json');

  const tags = loadTags();
  const { examples, nextOrder } = loadExampleVoices();

  // --- Stage 1: Metadata, Audio & Coarse Transcript ---
  let meta: StreamMeta;
  if (fs.existsSync(metaPath)) {
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as StreamMeta;
  } else {
    meta = {
      id: opts.streamId,
      shortTitle: opts.shortTitle ?? opts.streamId,
      title: opts.shortTitle ?? opts.streamId,
      ytid: '',
      order: opts.order ?? nextOrder,
    };
  }

  if (opts.shortTitle) meta.shortTitle = opts.shortTitle;
  if (opts.order !== undefined) meta.order = opts.order;

  if (opts.ytInput) {
    const ytid = extractVideoId(opts.ytInput);
    console.log(`[meta] Fetching YouTube metadata for ${ytid}...`);
    try {
      const ytMeta = await fetchYouTubeMeta(ytid, opts.auth);
      meta.ytid = ytMeta.ytid;
      meta.title = ytMeta.title;
      if (ytMeta.publishedAt) meta.publishedAt = ytMeta.publishedAt;
      if (ytMeta.durationSec) meta.durationSec = ytMeta.durationSec;
      console.log(`  title: ${meta.title}`);
      if (meta.publishedAt) console.log(`  publishedAt: ${meta.publishedAt}`);
    } catch (err) {
      console.warn(`[meta] Warning: ${err instanceof Error ? err.message : String(err)}`);
      meta.ytid = ytid;
    }
  }

  if (opts.audioPath) {
    if (!fs.existsSync(opts.audioPath)) {
      throw new Error(`指定された音声ファイルが存在しません: ${opts.audioPath}`);
    }
    meta.audioPath = opts.audioPath;
  } else if (!opts.skipAudioDownload && meta.ytid) {
    const existingLocal = meta.audioPath && fs.existsSync(meta.audioPath) ? meta.audioPath : null;
    if (!existingLocal) {
      meta.audioPath = ensureSourceAudio(meta.ytid, SOURCES_DIR, opts.auth);
    }
  }

  let transcript: TranscriptSegment[] = [];
  if (opts.transcriptPath) {
    console.log(`[transcript] Loading ${opts.transcriptPath}...`);
    transcript = parseTranscriptFile(opts.transcriptPath);
    meta.transcriptSource = opts.transcriptPath;
    fs.writeFileSync(transcriptJsonPath, JSON.stringify(transcript, null, 2), 'utf-8');
  } else if (fs.existsSync(transcriptJsonPath)) {
    transcript = JSON.parse(fs.readFileSync(transcriptJsonPath, 'utf-8')) as TranscriptSegment[];
  } else if (meta.ytid && !opts.fromCandidates) {
    const subFile = downloadSubtitlesJson3(meta.ytid, wsDir, opts.auth);
    if (subFile) {
      transcript = parseTranscriptFile(subFile);
      meta.transcriptSource = subFile;
      fs.writeFileSync(transcriptJsonPath, JSON.stringify(transcript, null, 2), 'utf-8');
      console.log(
        `[transcript] Parsed ${transcript.length} segments from ${path.basename(subFile)}`,
      );
    } else {
      console.warn(
        '[transcript] YouTube 字幕を取得できませんでした。手元の .srt/.vtt/Whisper JSON がある場合は --transcript <path> を指定してください。',
      );
    }
  }

  let chatSpikes: ChatSpike[] = [];
  if (fs.existsSync(chatSpikesPath)) {
    chatSpikes = JSON.parse(fs.readFileSync(chatSpikesPath, 'utf-8')) as ChatSpike[];
  } else if (opts.withChat && meta.ytid) {
    const chatFile = downloadLiveChatJson(meta.ytid, wsDir, opts.auth);
    if (chatFile) {
      chatSpikes = parseLiveChatSpikes(chatFile);
      fs.writeFileSync(chatSpikesPath, JSON.stringify(chatSpikes, null, 2), 'utf-8');
      console.log(`[chat] Detected ${chatSpikes.length} excitement spikes.`);
    }
  }

  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf-8');

  // --- Stage 2: Candidate Extraction (or load from --from-candidates) ---
  let rawCandidates: CandidateRaw[] = [];
  if (opts.fromCandidates) {
    const candFile =
      opts.fromCandidates === '__DEFAULT__' ? rawCandidatesPath : opts.fromCandidates;
    if (!fs.existsSync(candFile)) {
      throw new Error(`候補 JSON が見つかりません: ${candFile}`);
    }
    const raw = fs.readFileSync(candFile, 'utf-8');
    rawCandidates = JSON.parse(raw) as CandidateRaw[];
    console.log(`[candidates] Loaded ${rawCandidates.length} candidates from ${candFile}`);
  } else if (opts.llm !== 'none') {
    if (transcript.length === 0) {
      throw new Error(
        '文字起こしが空のため LLM 抽出を実行できません。--transcript で字幕/文字起こしを指定してください。',
      );
    }
    rawCandidates = await runLlmExtraction({
      meta,
      segments: transcript,
      tags,
      examples,
      chatSpikes,
      llm: { provider: opts.llm, model: opts.model },
      targetCount: opts.targetCount,
    });
    fs.writeFileSync(rawCandidatesPath, JSON.stringify(rawCandidates, null, 2), 'utf-8');
    console.log(
      `[candidates] Saved ${rawCandidates.length} raw candidates to ${rawCandidatesPath}`,
    );
  } else {
    if (transcript.length === 0) {
      console.log(`[done] Workspace initialized at ${path.relative(process.cwd(), wsDir)}`);
      console.log(
        `字幕ファイルが未取得です。--transcript <path> を渡して再実行するか、npm run voice:review -- ${opts.streamId} で手動追加できます。`,
      );
      if (opts.review) {
        await startReviewServer({
          streamId: opts.streamId,
          port: opts.port,
          host: opts.host,
          audioPath: meta.audioPath,
        });
      }
      return;
    }

    const promptPaths = writePromptsToWorkspace({
      wsDir,
      meta,
      segments: transcript,
      tags,
      examples,
      chatSpikes,
      targetCount: opts.targetCount,
    });
    console.log(`\n[prompt] セリフ抽出プロンプトを生成しました (${transcript.length} セグメント):`);
    for (const p of promptPaths) {
      console.log(`  - ${path.relative(process.cwd(), p)}`);
    }
    console.log(`\n次のステップ (APIキー不要フロー):`);
    console.log(
      `  1. 上記プロンプトを T3 Code / Claude Code / ChatGPT 等に渡し、出力 JSON を以下に保存:`,
    );
    console.log(`     ${path.relative(process.cwd(), rawCandidatesPath)}`);
    console.log(`  2. 局所精密アラインメント＋波形レビューUIを起動:`);
    console.log(`     npm run voice:extract -- ${opts.streamId} --from-candidates --review`);
    console.log(
      `\n(APIで自動抽出したい場合は GEMINI_API_KEY=... を設定して --llm gemini を付けて実行)`,
    );
    return;
  }

  // --- Stage 3: Local Precision Forced Alignment + Acoustic Edge Snapping ---
  const alignedCandidates = alignAllCandidates({
    rawCandidates,
    transcript,
    audioPath: meta.audioPath,
    alignBackend: opts.align,
    alignModel: opts.alignModel,
    windowPadSec: opts.windowPadSec,
    wsDir,
  });

  const wsState: WorkspaceState = {
    meta,
    candidates: alignedCandidates,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(alignedStatePath, JSON.stringify(wsState, null, 2), 'utf-8');
  console.log(
    `[aligned] Saved ${alignedCandidates.length} precision-aligned candidates -> ${path.relative(process.cwd(), alignedStatePath)}`,
  );

  // Summary table
  for (const c of alignedCandidates) {
    const warn = c.alignment.warnings.length > 0 ? ` ⚠ ${c.alignment.warnings.join(', ')}` : '';
    console.log(
      `  #${c.id} [${c.start.toFixed(2)}s +${c.duration.toFixed(2)}s | Δ${c.alignment.shiftStartMs >= 0 ? '+' : ''}${c.alignment.shiftStartMs}ms | conf=${Math.round(c.alignment.confidence * 100)}% | ${c.alignment.backend}] ${c.text}${warn}`,
    );
  }

  // Optional immediate draft YAML write
  if (opts.writeDraft) {
    const today = new Date().toISOString().slice(0, 10);
    const outPath = path.join(STREAMS_DIR, `${opts.streamId}.yaml`);
    const draftStream: StreamYamlData = {
      id: meta.id,
      shortTitle: meta.shortTitle,
      title: meta.title,
      ytid: meta.ytid,
      ...(meta.publishedAt ? { publishedAt: meta.publishedAt } : {}),
      order: meta.order,
      voices: alignedCandidates.map((c, idx) => ({
        id: String(idx + 1).padStart(2, '0'),
        text: c.text,
        ruby: c.ruby,
        start: c.start,
        duration: c.duration,
        ...(c.gain !== 0 ? { gain: c.gain } : {}),
        tags: c.tags,
        createdAt: today,
      })),
    };
    fs.writeFileSync(outPath, serializeStreamYaml(draftStream), 'utf-8');
    console.log(`[draft] Wrote draft YAML -> ${path.relative(process.cwd(), outPath)}`);
  }

  // --- Stage 4: Optional Interactive Waveform Review UI ---
  if (opts.review) {
    await startReviewServer({
      streamId: opts.streamId,
      port: opts.port,
      host: opts.host,
      audioPath: meta.audioPath,
    });
  } else {
    console.log(`\n次のステップ:`);
    console.log(`  npm run voice:review -- ${opts.streamId}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
