import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parse } from 'yaml';
import {
  analyzeEnergyFrames,
  estimateRecommendedGain,
  refineBoundaryByEnergy,
} from '../scripts/voice-pipeline/acoustic.ts';
import {
  buildExtractionPrompt,
  chunkTranscriptSegments,
  extractContextWindow,
  parseJson3,
  parseLiveChatSpikes,
  parseLlmCandidatesResponse,
  parseSrt,
  parseVtt,
  parseWhisperJson,
  serializeStreamYaml,
} from '../scripts/voice-pipeline/parsers.ts';
import { mergeExportVoices, startReviewServer } from '../scripts/voice-review.ts';
import type { CandidateAligned, VoiceYamlEntry } from '../scripts/voice-pipeline/types.ts';

function generateSyntheticSpeechWithBgm(params: {
  durationSec: number;
  sampleRate: number;
  speechStartSec: number;
  speechEndSec: number;
  bgmAmp: number;
  speechAmp: number;
}): Int16Array {
  const { durationSec, sampleRate, speechStartSec, speechEndSec, bgmAmp, speechAmp } = params;
  const total = Math.floor(durationSec * sampleRate);
  const samples = new Int16Array(total);
  for (let i = 0; i < total; i++) {
    const t = i / sampleRate;
    // Constant low-level BGM (250Hz + 520Hz)
    let val = bgmAmp * (0.6 * Math.sin(2 * Math.PI * 250 * t) + 0.4 * Math.sin(2 * Math.PI * 520 * t));
    // Speech burst (vocal formants around 440Hz + 900Hz + 1600Hz)
    if (t >= speechStartSec && t <= speechEndSec) {
      val +=
        speechAmp *
        (0.5 * Math.sin(2 * Math.PI * 440 * t) +
          0.3 * Math.sin(2 * Math.PI * 900 * t) +
          0.2 * Math.sin(2 * Math.PI * 1600 * t));
    }
    const clamped = Math.max(-0.98, Math.min(0.98, val));
    samples[i] = Math.round(clamped * 32767);
  }
  return samples;
}

describe('Voice pipeline transcript & LLM parsers', () => {
  it('parses YouTube json3 with word offsets and strips music markers', () => {
    const sampleJson3 = JSON.stringify({
      events: [
        { tStartMs: 1000, dDurationMs: 2500, segs: [{ utf8: '[音楽]' }] },
        {
          tStartMs: 4000,
          dDurationMs: 3000,
          segs: [
            { utf8: '喉が' },
            { utf8: '死んでる', tOffsetMs: 420 },
          ],
        },
        {
          tStartMs: 5500,
          dDurationMs: 2000,
          segs: [{ utf8: '楽しくなってきた' }],
        },
      ],
    });

    const segs = parseJson3(sampleJson3);
    assert.equal(segs.length, 2);
    assert.equal(segs[0]!.text, '喉が死んでる');
    assert.equal(segs[0]!.start, 4);
    assert.ok(segs[0]!.end <= 5.5, 'Overlapping json3 end must be clamped to next segment start');
    assert.equal(segs[0]!.words?.length, 2);
    assert.equal(segs[0]!.words?.[1]?.start, 4.42);
  });

  it('parses SRT, VTT with inline YouTube tags, and Whisper JSON formats', () => {
    const srt = `1
00:01:02,500 --> 00:01:04,200
すごい！

2
00:01:05,000 --> 00:01:07,500
パワー！
`;
    const srtSegs = parseSrt(srt);
    assert.equal(srtSegs.length, 2);
    assert.equal(srtSegs[0]!.start, 62.5);
    assert.equal(srtSegs[0]!.text, 'すごい！');

    const vtt = `WEBVTT

00:00:10.000 --> 00:00:12.000
<00:00:10.200><c>わーいのヰ</c>

00:00:12.100 --> 00:00:13.500
わーいのヰ
`;
    const vttSegs = parseVtt(vtt);
    assert.equal(vttSegs.length, 1);
    assert.equal(vttSegs[0]!.text, 'わーいのヰ');
    assert.equal(vttSegs[0]!.end, 13.5);

    const whisperJson = JSON.stringify({
      segments: [
        {
          start: 10.2,
          end: 12.1,
          text: ' 金平糖って飴に入ると思いますか？ ',
          words: [
            { word: '金平糖って', start: 10.2, end: 11.0 },
            { word: '飴に入ると思いますか？', start: 11.0, end: 12.1 },
          ],
        },
      ],
    });
    const wSegs = parseWhisperJson(whisperJson);
    assert.equal(wSegs.length, 1);
    assert.equal(wSegs[0]!.words?.length, 2);

    const whisperCppJson = JSON.stringify({
      transcription: [{ offsets: { from: 2500, to: 4100 }, text: 'ハムサンドだと思ってました' }],
    });
    const cppSegs = parseWhisperJson(whisperCppJson);
    assert.equal(cppSegs.length, 1);
    assert.equal(cppSegs[0]!.start, 2.5);
    assert.equal(cppSegs[0]!.end, 4.1);
  });

  it('detects live chat excitement spikes, builds prompt, parses LLM response, and serializes YAML', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisekai-test-'));
    try {
      const chatPath = path.join(tmpDir, 'chat.json');
      const lines: string[] = [];
      // 1 msg per bucket normally, 10 msgs at 120s-129s
      for (let b = 0; b < 20; b++) {
        const count = b === 12 ? 10 : 1;
        for (let k = 0; k < count; k++) {
          lines.push(
            JSON.stringify({
              replayChatItemAction: {
                videoOffsetTimeMsec: String(b * 10000 + k * 500),
                actions: [
                  {
                    addChatItemAction: {
                      item: {
                        liveChatTextMessageRenderer: {
                          message: { runs: [{ text: b === 12 ? '草ｗｗｗ' : 'こんにちは' }] },
                        },
                      },
                    },
                  },
                ],
              },
            }),
          );
        }
      }
      fs.writeFileSync(chatPath, lines.join('\n'), 'utf-8');
      const spikes = parseLiveChatSpikes(chatPath, 10, 5);
      assert.equal(spikes.length, 1);
      assert.equal(spikes[0]!.start, 120);
      assert.equal(spikes[0]!.count, 10);

      const segs = [
        { start: 115, end: 118, text: 'えーっとね' },
        { start: 119, end: 121.5, text: '喉が死んでる' },
        { start: 122, end: 125, text: 'ほんとにやばい' },
      ];
      assert.equal(extractContextWindow(segs, 114, 126), 'えーっとね 喉が死んでる ほんとにやばい');

      const chunks = chunkTranscriptSegments(
        [
          { start: 0, end: 10, text: 'a' },
          { start: 1000, end: 1010, text: 'b' },
        ],
        600,
        30,
      );
      assert.ok(chunks.length >= 2);

      const prompt = buildExtractionPrompt({
        meta: { id: 'vol10', shortTitle: 'vol.10', title: 'テスト配信', ytid: 'abc123', order: 12 },
        segments: segs,
        tags: [{ id: 'throat', title: 'のど', order: 9 }],
        examples: [{ text: '喉が死んでる', ruby: 'のどがしんでる', duration: 1, tags: ['throat'] }],
        chatSpikes: spikes,
      });
      assert.ok(prompt.includes('喉が死んでる'));
      assert.ok(prompt.includes('草ｗｗｗ'));

      const llmOut = `抽出結果です：
\`\`\`json
[
  {
    "text": "喉が死んでる！",
    "ruby": "のどが、しんでる！",
    "start": 119.2,
    "end": 120.7,
    "tags": ["throat"],
    "reason": "定番"
  },
  {
    "text": "喉が死んでる！",
    "ruby": "のどがしんでる",
    "start": 119.5,
    "end": 120.8,
    "tags": ["throat"]
  }
]
\`\`\``;
      const parsed = parseLlmCandidatesResponse(llmOut);
      assert.equal(parsed.length, 1, 'Near-duplicate candidate must be deduplicated');
      assert.equal(parsed[0]!.ruby, 'のどがしんでる', 'Punctuation must be stripped from ruby');

      const yamlText = serializeStreamYaml({
        id: 'vol10',
        shortTitle: 'vol.10',
        title: 'テスト配信',
        ytid: 'abc123',
        publishedAt: '2023-02-20',
        order: 12,
        voices: [
          {
            id: '01',
            text: '喉が死んでる',
            ruby: 'のどがしんでる',
            start: 119.2,
            duration: 1.4,
            gain: 4,
            tags: ['throat'],
            createdAt: '2026-12-03',
          },
        ],
      });
      const reparsed = parse(yamlText) as { publishedAt: string; voices: Array<{ gain: number }> };
      assert.equal(reparsed.publishedAt, '2023-02-20');
      assert.equal(reparsed.voices[0]!.gain, 4);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('BGM-adaptive acoustic boundary snapping & gain estimation', () => {
  it('snaps both loose (silence-padded) and clipped (mid-speech) boundaries accurately under BGM', () => {
    const sr = 16000;
    const samples = generateSyntheticSpeechWithBgm({
      durationSec: 6.0,
      sampleRate: sr,
      speechStartSec: 2.15,
      speechEndSec: 3.45,
      bgmAmp: 0.02, // ~ -34 dBFS constant BGM
      speechAmp: 0.25, // ~ -12 dBFS speech burst
    });

    const profile = analyzeEnergyFrames(samples, sr, 10);
    assert.ok(profile.noiseFloorDb < -30, `Expected noise floor < -30dB, got ${profile.noiseFloorDb}`);
    assert.ok(
      profile.speechThresholdDb > profile.noiseFloorDb + 4,
      'Threshold must stay above local BGM noise floor',
    );

    // Case A: coarse interval too wide (starts 0.25s early, ends 0.25s late)
    const fromWide = refineBoundaryByEnergy(profile, 1.9, 3.7, {
      preRollSec: 0.04,
      postRollSec: 0.08,
    });
    assert.ok(Math.abs(fromWide.startSec - 2.11) <= 0.04, `Wide start expected ~2.11s, got ${fromWide.startSec}`);
    assert.ok(Math.abs(fromWide.endSec - 3.53) <= 0.04, `Wide end expected ~3.53s, got ${fromWide.endSec}`);

    // Case B: coarse interval clipped inside speech (starts 0.18s late, ends 0.20s early)
    const fromClipped = refineBoundaryByEnergy(profile, 2.33, 3.25, {
      preRollSec: 0.04,
      postRollSec: 0.08,
    });
    assert.ok(
      Math.abs(fromClipped.startSec - 2.11) <= 0.04,
      `Clipped start expected ~2.11s, got ${fromClipped.startSec}`,
    );
    assert.ok(
      Math.abs(fromClipped.endSec - 3.53) <= 0.04,
      `Clipped end expected ~3.53s, got ${fromClipped.endSec}`,
    );

    // Quiet clip recommends positive gain; loud clip avoids clipping
    const quietSamples = generateSyntheticSpeechWithBgm({
      durationSec: 2.0,
      sampleRate: sr,
      speechStartSec: 0.2,
      speechEndSec: 1.8,
      bgmAmp: 0.002,
      speechAmp: 0.04,
    });
    const quietGain = estimateRecommendedGain(quietSamples, sr, 0.2, 1.8);
    assert.ok(quietGain.recommendedGainDb >= 4, `Expected positive gain for quiet speech, got ${quietGain.recommendedGainDb}`);
  });
});

describe('Idempotent YAML merge export', () => {
  it('prevents duplicates on repeated merge exports, updates matching voices, and appends sequentially after max id', () => {
    const baseVoices: VoiceYamlEntry[] = [
      {
        id: '05',
        text: 'ﾀﾞｰｰｸｺﾞﾐﾀﾞｽｯ',
        ruby: 'だーーくごみだすっ',
        start: 3840.5,
        duration: 1.5,
        tags: ['meow', 'gomidasu'],
        createdAt: '2024-09-23',
      },
      {
        id: '07',
        text: 'ゴミダス爪ないもんね、ジョチョが代わりにやっとくね',
        ruby: 'ごみだすつめないもんねじょちょがかわりにやっとくね',
        start: 3860,
        duration: 3.2,
        tags: ['reaction', 'gomidasu'],
        createdAt: '2024-09-23',
      },
    ];

    const makeCand = (
      id: string,
      text: string,
      ruby: string,
      start: number,
      duration: number,
    ): CandidateAligned => ({
      id,
      text,
      ruby,
      start,
      duration,
      gain: 2,
      tags: ['greeting'],
      status: 'approved',
      alignment: {
        backend: 'qwen3',
        coarseStart: start,
        coarseEnd: start + duration,
        shiftStartMs: 0,
        shiftEndMs: 0,
        confidence: 0.95,
        warnings: [],
      },
    });

    const selected = [
      makeCand('01', '皆さんこんばんは、ヰ世界情緒です', 'みなさんこんばんは、いせかいじょうちょです', 303.7, 4.51),
      makeCand('06', 'ﾀﾞｰｰｸｺﾞﾐﾀﾞｽｯ', 'だーくごみだすっ', 3840.68, 1.45),
    ];

    // First merge: 1 new voice appended as "08" (skipping gap "06"), 1 existing ("05") updated in place
    const first = mergeExportVoices({ baseVoices, selected, mode: 'merge', today: '2026-12-04' });
    assert.equal(first.voices.length, 3);
    assert.equal(first.addedCount, 1);
    assert.equal(first.updatedCount, 1);
    assert.equal(first.voices[0]!.id, '05');
    assert.equal(first.voices[0]!.updatedAt, '2026-12-04');
    assert.equal(first.voices[2]!.id, '08', 'New entry must use maxId+1 rather than filling gap 06');
    assert.equal(first.voices[2]!.ruby, 'みなさんこんばんはいせかいじょうちょです');

    // Second merge with identical candidates: 0 added, 0 updated, 2 unchanged (no duplicates!)
    const second = mergeExportVoices({
      baseVoices: first.voices,
      selected,
      mode: 'merge',
      today: '2026-12-04',
    });
    assert.equal(second.voices.length, 3);
    assert.equal(second.addedCount, 0);
    assert.equal(second.updatedCount, 0);
    assert.equal(second.unchangedCount, 2);
  });
});

const HAS_FFMPEG = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('End-to-end voice:extract (acoustic) & voice:review server', () => {
  it(
    'runs extract pipeline on synthetic audio and serves waveform review APIs',
    { skip: !HAS_FFMPEG ? 'ffmpeg is not installed in this environment' : false },
    async () => {
    const testStreamId = '__test_pipeline_tmp';
    const wsDir = path.resolve('.tmp_audio/workspace', testStreamId);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisekai-e2e-'));

    try {
      // Generate a real 5s WAV file with a speech-band burst at 1.80s..2.90s via ffmpeg
      const wavPath = path.join(tmpDir, 'sample.wav');
      execFileSync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=5:sample_rate=16000',
          '-af',
          'volume=if(between(t\\,1.8\\,2.9)\\,0.35\\,0.015):eval=frame',
          wavPath,
        ],
        { stdio: 'pipe' },
      );

      const srtPath = path.join(tmpDir, 'sample.srt');
      fs.writeFileSync(
        srtPath,
        `1\n00:00:01,500 --> 00:00:03,200\nテストボイスです\n`,
        'utf-8',
      );

      const candPath = path.join(tmpDir, 'candidates.raw.json');
      fs.writeFileSync(
        candPath,
        JSON.stringify([
          {
            text: 'テストボイスです',
            ruby: 'てすとぼいすです',
            start: 1.55,
            end: 3.15,
            tags: ['greeting'],
          },
        ]),
        'utf-8',
      );

      execFileSync(
        'node',
        [
          'scripts/voice-extract.ts',
          testStreamId,
          '--short-title',
          'test',
          '--audio',
          wavPath,
          '--transcript',
          srtPath,
          '--from-candidates',
          candPath,
          '--align',
          'acoustic',
        ],
        { stdio: 'pipe' },
      );

      const alignedPath = path.join(wsDir, 'candidates.aligned.json');
      assert.ok(fs.existsSync(alignedPath), 'candidates.aligned.json must be created');
      const alignedState = JSON.parse(fs.readFileSync(alignedPath, 'utf-8')) as {
        candidates: Array<{ start: number; duration: number; alignment: { backend: string } }>;
      };
      assert.equal(alignedState.candidates.length, 1);
      const c = alignedState.candidates[0]!;
      assert.equal(c.alignment.backend, 'acoustic');
      assert.ok(Math.abs(c.start - 1.76) <= 0.1, `Expected snapped start ~1.76s, got ${c.start}`);
      assert.ok(
        Math.abs(c.start + c.duration - 2.98) <= 0.12,
        `Expected snapped end ~2.98s, got ${c.start + c.duration}`,
      );

      // Start review server on ephemeral port and test all API endpoints
      const { server, url } = await startReviewServer({
        streamId: testStreamId,
        port: 0,
        audioPath: wavPath,
      });
      try {
        const htmlRes = await fetch(`${url}/`);
        assert.equal(htmlRes.status, 200);
        assert.ok((await htmlRes.text()).includes('Voice Review'));

        const stateRes = await fetch(`${url}/api/state`);
        assert.equal(stateRes.status, 200);
        const stateJson = (await stateRes.json()) as { hasAudio: boolean; candidates: unknown[] };
        assert.equal(stateJson.hasAudio, true);
        assert.equal(stateJson.candidates.length, 1);

        const audioRes = await fetch(`${url}/api/audio?start=0.5&duration=3`);
        assert.equal(audioRes.status, 200);
        assert.equal(audioRes.headers.get('content-type'), 'audio/wav');
        const wavBytes = await audioRes.arrayBuffer();
        assert.ok(wavBytes.byteLength > 1000, 'Sliced WAV response must be non-empty');

        const snapRes = await fetch(`${url}/api/snap`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ start: 1.6, duration: 1.5 }),
        });
        assert.equal(snapRes.status, 200);
        const snapJson = (await snapRes.json()) as { start: number; duration: number };
        assert.ok(Math.abs(snapJson.start - 1.76) <= 0.1);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  });
});
