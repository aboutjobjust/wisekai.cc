import fs from 'node:fs';
import path from 'node:path';
import type {
  CandidateRaw,
  ChatSpike,
  StreamMeta,
  StreamYamlData,
  TagDefinition,
  TranscriptSegment,
  TranscriptWord,
  VoiceYamlEntry,
} from './types.ts';

export function formatSecToHms(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const sStr = s.toFixed(1).padStart(4, '0');
  return h > 0 ? `${h}:${pad2(m)}:${sStr}` : `${pad2(m)}:${sStr}`;
}

export function roundSec(sec: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(Math.max(0, sec) * factor) / factor;
}

function cleanCaptionText(text: string): string {
  return text
    .replace(/<\d{2}:\d{2}:\d{2}\.\d{3}>/g, '')
    .replace(/<\/?c(?:\.[^>]*)?>/g, '')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseHmsTimestamp(raw: string): number {
  const normalized = raw.trim().replace(',', '.');
  const parts = normalized.split(':').map(Number);
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  }
  if (parts.length === 2 && parts.every((n) => Number.isFinite(n))) {
    return parts[0]! * 60 + parts[1]!;
  }
  return 0;
}

/**
 * Parse YouTube json3 subtitle format, preserving word/morpheme-level tOffsetMs timing.
 */
export function parseJson3(raw: string): TranscriptSegment[] {
  const data = JSON.parse(raw) as {
    events?: Array<{
      tStartMs?: number;
      dDurationMs?: number;
      segs?: Array<{ utf8?: string; tOffsetMs?: number }>;
    }>;
  };

  const events = data.events ?? [];
  const rawSegments: TranscriptSegment[] = [];

  for (const ev of events) {
    if (typeof ev.tStartMs !== 'number' || !Array.isArray(ev.segs)) continue;
    const baseStart = ev.tStartMs / 1000;
    const rawDuration = typeof ev.dDurationMs === 'number' ? ev.dDurationMs / 1000 : 2.0;

    const words: TranscriptWord[] = [];
    const pieces: string[] = [];

    for (let i = 0; i < ev.segs.length; i++) {
      const seg = ev.segs[i]!;
      const txt = (seg.utf8 ?? '').replace(/\r?\n/g, ' ').trim();
      if (!txt || txt === '[音楽]' || txt === '[拍手]') continue;
      const offsetSec = typeof seg.tOffsetMs === 'number' ? seg.tOffsetMs / 1000 : 0;
      const wStart = baseStart + offsetSec;
      const nextSeg = ev.segs[i + 1];
      const nextOffset =
        nextSeg && typeof nextSeg.tOffsetMs === 'number'
          ? nextSeg.tOffsetMs / 1000
          : Math.min(rawDuration, offsetSec + 0.6);
      const wEnd = Math.max(wStart + 0.05, baseStart + nextOffset);
      words.push({ text: txt, start: roundSec(wStart, 3), end: roundSec(wEnd, 3) });
      pieces.push(txt);
    }

    const text = pieces.join('').replace(/\s+/g, ' ').trim();
    if (!text) continue;

    const segStart = words[0]?.start ?? roundSec(baseStart, 3);
    const lastWordEnd = words[words.length - 1]?.end ?? roundSec(baseStart + rawDuration, 3);
    const segEnd = Math.max(segStart + 0.1, Math.min(baseStart + rawDuration, lastWordEnd + 0.4));

    rawSegments.push({
      start: roundSec(segStart, 3),
      end: roundSec(segEnd, 3),
      text,
      words,
    });
  }

  // Clamp overlapping ends caused by YouTube scrolling caption windows
  for (let i = 0; i < rawSegments.length - 1; i++) {
    const curr = rawSegments[i]!;
    const next = rawSegments[i + 1]!;
    if (curr.end > next.start && next.start > curr.start + 0.1) {
      curr.end = roundSec(next.start, 3);
    }
  }

  return rawSegments;
}

export function parseSrt(raw: string): TranscriptSegment[] {
  const blocks = raw.replace(/^\uFEFF/, '').split(/\r?\n\r?\n+/);
  const segments: TranscriptSegment[] = [];

  for (const block of blocks) {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;

    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx < 0) continue;

    const [startRaw, endRaw] = lines[timeLineIdx]!.split('-->').map(
      (s) => s.trim().split(/\s+/)[0] ?? '',
    );
    const start = parseHmsTimestamp(startRaw ?? '');
    const end = parseHmsTimestamp(endRaw ?? '');
    const text = cleanCaptionText(lines.slice(timeLineIdx + 1).join(' '));
    if (!text || end <= start) continue;

    segments.push({ start: roundSec(start, 3), end: roundSec(end, 3), text });
  }

  return segments;
}

export function parseVtt(raw: string): TranscriptSegment[] {
  const cleaned = raw.replace(/^\uFEFF/, '').replace(/^WEBVTT[^\n]*\n+/, '');
  const segments = parseSrt(cleaned);
  // Deduplicate rolling YouTube VTT lines that repeat immediately
  const deduped: TranscriptSegment[] = [];
  for (const seg of segments) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.text === seg.text && Math.abs(prev.end - seg.start) < 0.25) {
      prev.end = seg.end;
      continue;
    }
    deduped.push(seg);
  }
  return deduped;
}

export function parseWhisperJson(raw: string): TranscriptSegment[] {
  const data = JSON.parse(raw) as {
    segments?: Array<{
      start?: number;
      end?: number;
      text?: string;
      words?: Array<{ word?: string; text?: string; start?: number; end?: number }>;
    }>;
    transcription?: Array<{
      offsets?: { from?: number; to?: number };
      text?: string;
    }>;
  };

  if (Array.isArray(data.segments)) {
    const result: TranscriptSegment[] = [];
    for (const seg of data.segments) {
      const text = cleanCaptionText(seg.text ?? '');
      if (!text || typeof seg.start !== 'number' || typeof seg.end !== 'number') continue;
      const words: TranscriptWord[] | undefined = Array.isArray(seg.words)
        ? seg.words
            .filter((w) => typeof w.start === 'number' && typeof w.end === 'number')
            .map((w) => ({
              text: cleanCaptionText(w.word ?? w.text ?? ''),
              start: roundSec(w.start!, 3),
              end: roundSec(w.end!, 3),
            }))
            .filter((w) => w.text.length > 0)
        : undefined;

      result.push({
        start: roundSec(seg.start, 3),
        end: roundSec(seg.end, 3),
        text,
        ...(words && words.length > 0 ? { words } : {}),
      });
    }
    return result;
  }

  // whisper.cpp JSON format (`transcription: [{ offsets: { from, to }, text }]`)
  if (Array.isArray(data.transcription)) {
    const result: TranscriptSegment[] = [];
    for (const item of data.transcription) {
      const text = cleanCaptionText(item.text ?? '');
      const fromMs = item.offsets?.from;
      const toMs = item.offsets?.to;
      if (!text || typeof fromMs !== 'number' || typeof toMs !== 'number') continue;
      result.push({
        start: roundSec(fromMs / 1000, 3),
        end: roundSec(toMs / 1000, 3),
        text,
      });
    }
    return result;
  }

  // Already normalized TranscriptSegment[]
  if (Array.isArray(data)) {
    return (data as TranscriptSegment[]).filter(
      (s) =>
        typeof s?.start === 'number' && typeof s?.end === 'number' && typeof s?.text === 'string',
    );
  }

  throw new Error('サポートされていない文字起こし JSON フォーマットです。');
}

export function parseTranscriptFile(filePath: string): TranscriptSegment[] {
  const raw = fs.readFileSync(filePath, 'utf-8');
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.json3') return parseJson3(raw);
  if (ext === '.srt') return parseSrt(raw);
  if (ext === '.vtt') return parseVtt(raw);
  if (ext === '.json') {
    const trimmed = raw.trim();
    if (trimmed.includes('"events"') && trimmed.includes('"segs"')) {
      return parseJson3(raw);
    }
    return parseWhisperJson(raw);
  }
  // Fallback auto-detect
  if (raw.trimStart().startsWith('WEBVTT')) return parseVtt(raw);
  if (raw.trimStart().startsWith('{') || raw.trimStart().startsWith('[')) {
    return raw.includes('"events"') && raw.includes('"segs"')
      ? parseJson3(raw)
      : parseWhisperJson(raw);
  }
  return parseSrt(raw);
}

/**
 * Parse yt-dlp live_chat.json (JSONL) and detect comment density spikes.
 */
export function parseLiveChatSpikes(jsonlPath: string, bucketSec = 10, topN = 25): ChatSpike[] {
  const raw = fs.readFileSync(jsonlPath, 'utf-8');
  const buckets = new Map<number, string[]>();

  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line) as {
        replayChatItemAction?: {
          videoOffsetTimeMsec?: string;
          actions?: Array<{
            addChatItemAction?: {
              item?: {
                liveChatTextMessageRenderer?: {
                  message?: { runs?: Array<{ text?: string }> };
                };
              };
            };
          }>;
        };
      };
      const offsetMs = Number(obj.replayChatItemAction?.videoOffsetTimeMsec);
      if (!Number.isFinite(offsetMs) || offsetMs < 0) continue;
      const runs =
        obj.replayChatItemAction?.actions?.[0]?.addChatItemAction?.item?.liveChatTextMessageRenderer
          ?.message?.runs;
      const msg = (runs ?? [])
        .map((r) => r.text ?? '')
        .join('')
        .trim();
      if (!msg) continue;

      const bucketIdx = Math.floor(offsetMs / 1000 / bucketSec);
      const list = buckets.get(bucketIdx) ?? [];
      list.push(msg);
      buckets.set(bucketIdx, list);
    } catch {
      // ignore malformed chat line
    }
  }

  if (buckets.size === 0) return [];

  const counts = Array.from(buckets.values()).map((arr) => arr.length);
  const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
  const threshold = Math.max(4, mean * 1.8);

  const spikes: ChatSpike[] = [];
  for (const [idx, msgs] of buckets.entries()) {
    if (msgs.length < threshold) continue;
    spikes.push({
      start: idx * bucketSec,
      end: (idx + 1) * bucketSec,
      count: msgs.length,
      sampleMessages: msgs.slice(0, 5),
    });
  }

  return spikes
    .sort((a, b) => b.count - a.count)
    .slice(0, topN)
    .sort((a, b) => a.start - b.start);
}

/**
 * Collect surrounding transcript text around [startSec, endSec] to provide context for forced alignment.
 */
export function extractContextWindow(
  segments: readonly TranscriptSegment[],
  windowStart: number,
  windowEnd: number,
): string {
  const overlapping = segments.filter((s) => s.end >= windowStart && s.start <= windowEnd);
  return overlapping
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join(' ');
}

export interface TranscriptChunk {
  index: number;
  startSec: number;
  endSec: number;
  segments: TranscriptSegment[];
}

export function chunkTranscriptSegments(
  segments: readonly TranscriptSegment[],
  chunkDurationSec = 900,
  overlapSec = 30,
): TranscriptChunk[] {
  if (segments.length === 0) return [];
  const lastEnd = segments[segments.length - 1]!.end;
  if (lastEnd <= chunkDurationSec + 60) {
    return [{ index: 0, startSec: segments[0]!.start, endSec: lastEnd, segments: [...segments] }];
  }

  const chunks: TranscriptChunk[] = [];
  let cursor = 0;
  let index = 0;
  while (cursor < lastEnd) {
    const end = cursor + chunkDurationSec;
    const slice = segments.filter((s) => s.end >= cursor && s.start <= end);
    if (slice.length > 0) {
      chunks.push({ index, startSec: cursor, endSec: Math.min(end, lastEnd), segments: slice });
      index++;
    }
    if (end >= lastEnd) break;
    cursor = end - overlapSec;
  }
  return chunks;
}

export function formatTranscriptForPrompt(segments: readonly TranscriptSegment[]): string {
  return segments
    .map(
      (s) =>
        `[${s.start.toFixed(1)}s - ${s.end.toFixed(1)}s | ${formatSecToHms(s.start)}] ${s.text}`,
    )
    .join('\n');
}

export function buildExtractionPrompt(params: {
  meta: StreamMeta;
  segments: readonly TranscriptSegment[];
  tags: readonly TagDefinition[];
  examples: readonly Pick<VoiceYamlEntry, 'text' | 'ruby' | 'duration' | 'tags'>[];
  chatSpikes?: readonly ChatSpike[];
  targetCount?: number;
}): string {
  const { meta, segments, tags, examples, chatSpikes = [], targetCount = 20 } = params;
  const tagLines = tags.map((t) => `- \`${t.id}\`: ${t.title}`).join('\n');
  const exampleLines = examples
    .slice(0, 12)
    .map(
      (ex) =>
        `  - text: "${ex.text}" / ruby: "${ex.ruby}" / duration: ${ex.duration}s / tags: [${ex.tags.join(', ')}]`,
    )
    .join('\n');

  const spikeSection =
    chatSpikes.length > 0
      ? `\n## ライブチャット盛り上がり区間（参考シグナル）\n${chatSpikes
          .map(
            (sp) =>
              `- ${sp.start}s〜${sp.end}s (${formatSecToHms(sp.start)}, ${sp.count}件): ${sp.sampleMessages.join(' / ')}`,
          )
          .join('\n')}\n`
      : '';

  return `# ヰ世界情緒ボタン セリフ候補抽出タスク

あなたは「ヰ世界情緒ボタン (wisekai.cc)」の編集者です。
以下の配信文字起こしから、**音声ボタンとして連打・再生したくなる短いセリフ候補**を ${Math.max(8, targetCount - 5)}〜${targetCount + 10} 件ほど抽出してください。

## 配信情報
- streamId: \`${meta.id}\`
- shortTitle: ${meta.shortTitle}
- title: ${meta.title}
- ytid: \`${meta.ytid}\`

## 使用可能なタグ一覧（必ずこの ID から 1〜2 個選ぶ）
${tagLines}

## 既存ボタンの雰囲気・スタイル例
${exampleLines}

## 抽出ルール
1. **短くパンチがある切り出し（目安 0.6秒〜4.5秒）** を優先する（長い説明文は避ける）。
2. あいさつ・返事・感情爆発・リスナーへの問いかけ・食べ物トーク・神椿関連・謎発言・特徴的な鳴き声/言い間違い等をバランスよく拾う。
3. **\`ruby\` は必ず「ひらがな＋長音記号（ー）」のみ**（句読点・記号・スペースなし）。この \`ruby\` は後段の強制アラインメント（音声との精密時刻合わせ）にも使用するため、実際に発音されている通りに書くこと。
4. \`start\` / \`end\` は文字起こしの秒数（数値・秒単位）をベースに**±2〜3秒以内の大まかな位置**で構わない（後段の局所 Forced Aligner ＋音響エッジ補正で精密化します）。
5. \`contextText\` には、該当セリフの前後数秒を含む文字起こし文をそのまま入れておくと後段のアラインメント精度が上がります。
6. 出力は以下の **JSON 配列のみ**（Markdown の \`\`\`json ... \`\`\` ブロック可）にしてください。

\`\`\`json
[
  {
    "text": "ボタンに表示するセリフ本文",
    "ruby": "ぼたんにひょうじするせりふほんぶん",
    "start": 1234.5,
    "end": 1236.8,
    "tags": ["emotion"],
    "reason": "選定理由を一言",
    "contextText": "直前の文 ボタンに表示するセリフ本文 直後の文"
  }
]
\`\`\`
${spikeSection}
## 文字起こし（タイムスタンプ付き）
${formatTranscriptForPrompt(segments)}
`;
}

/**
 * Robustly extract a CandidateRaw[] array from LLM output (raw JSON or fenced code block).
 */
export function parseLlmCandidatesResponse(raw: string): CandidateRaw[] {
  let jsonText = raw.trim();
  const fenced = jsonText.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    jsonText = fenced[1].trim();
  } else {
    const arrStart = jsonText.indexOf('[');
    const arrEnd = jsonText.lastIndexOf(']');
    if (arrStart >= 0 && arrEnd > arrStart) {
      jsonText = jsonText.slice(arrStart, arrEnd + 1);
    }
  }

  const parsed = JSON.parse(jsonText) as unknown;
  const items = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { candidates?: unknown }).candidates)
      ? (parsed as { candidates: unknown[] }).candidates
      : null;

  if (!items) {
    throw new Error('LLM 出力から候補配列 (JSON Array) を解析できませんでした。');
  }

  const normalized: CandidateRaw[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const text = typeof obj.text === 'string' ? obj.text.trim() : '';
    const rubyRaw = typeof obj.ruby === 'string' ? obj.ruby.trim() : '';
    const start = Number(obj.start);
    if (!text || !Number.isFinite(start) || start < 0) continue;

    let end = typeof obj.end === 'number' ? obj.end : Number(obj.end);
    let duration = typeof obj.duration === 'number' ? obj.duration : Number(obj.duration);
    if (!Number.isFinite(end) || end <= start) {
      duration = Number.isFinite(duration) && duration > 0.2 ? duration : 2.0;
      end = start + duration;
    } else {
      duration = end - start;
    }

    const tags = Array.isArray(obj.tags)
      ? obj.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      : [];

    const ruby = rubyRaw.replace(/[\s、。！？!?,."「」『』()（）…・]/g, '');

    normalized.push({
      ...(typeof obj.id === 'string' && obj.id.trim() ? { id: obj.id.trim() } : {}),
      text,
      ruby: ruby || text,
      start: roundSec(start, 2),
      end: roundSec(end, 2),
      duration: roundSec(Math.max(0.3, duration), 2),
      tags,
      ...(typeof obj.reason === 'string' && obj.reason.trim() ? { reason: obj.reason.trim() } : {}),
      ...(typeof obj.contextText === 'string' && obj.contextText.trim()
        ? { contextText: obj.contextText.trim() }
        : {}),
    });
  }

  // Sort chronologically and deduplicate near-identical timestamps + text
  normalized.sort((a, b) => a.start - b.start);
  const deduped: CandidateRaw[] = [];
  for (const cand of normalized) {
    const dup = deduped.find(
      (prev) =>
        Math.abs(prev.start - cand.start) < 1.5 &&
        (prev.text === cand.text || prev.ruby === cand.ruby),
    );
    if (!dup) deduped.push(cand);
  }
  return deduped;
}

/**
 * Serialize StreamYamlData in the exact clean format used by src/data/streams/*.yaml.
 */
export function serializeStreamYaml(stream: StreamYamlData): string {
  const lines: string[] = [
    `id: ${stream.id}`,
    `shortTitle: ${JSON.stringify(stream.shortTitle)}`,
    `title: ${JSON.stringify(stream.title)}`,
    `ytid: ${JSON.stringify(stream.ytid)}`,
  ];
  if (stream.publishedAt) {
    lines.push(`publishedAt: ${JSON.stringify(stream.publishedAt)}`);
  }
  lines.push(`order: ${stream.order}`);
  lines.push(`voices:`);

  for (const v of stream.voices) {
    lines.push(`  - id: ${JSON.stringify(v.id)}`);
    lines.push(`    text: ${JSON.stringify(v.text)}`);
    lines.push(`    ruby: ${JSON.stringify(v.ruby)}`);
    lines.push(`    start: ${roundSec(v.start, 2)}`);
    lines.push(`    duration: ${roundSec(Math.max(0.2, v.duration), 2)}`);
    if (typeof v.gain === 'number' && v.gain !== 0) {
      lines.push(`    gain: ${Math.round(v.gain)}`);
    }
    if (v.tags.length > 0) {
      lines.push(`    tags:`);
      for (const tag of v.tags) {
        lines.push(`      - ${tag}`);
      }
    } else {
      lines.push(`    tags: []`);
    }
    lines.push(`    createdAt: ${JSON.stringify(v.createdAt)}`);
    if (v.updatedAt) {
      lines.push(`    updatedAt: ${JSON.stringify(v.updatedAt)}`);
    }
  }

  return `${lines.join('\n')}\n`;
}
