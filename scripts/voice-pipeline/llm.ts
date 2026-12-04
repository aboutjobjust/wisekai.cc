import {
  buildExtractionPrompt,
  chunkTranscriptSegments,
  parseLlmCandidatesResponse,
} from './parsers.ts';
import type {
  CandidateRaw,
  ChatSpike,
  StreamMeta,
  TagDefinition,
  TranscriptSegment,
  VoiceYamlEntry,
} from './types.ts';

export type LlmProvider = 'none' | 'gemini' | 'openai' | 'anthropic';

export interface LlmCallOptions {
  provider: Exclude<LlmProvider, 'none'>;
  model?: string;
  apiKey?: string;
}

async function callGemini(prompt: string, apiKey: string, model: string): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.3,
        responseMimeType: 'application/json',
      },
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 400)}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  if (!text) throw new Error('Gemini API returned empty content');
  return text;
}

async function callOpenAi(prompt: string, apiKey: string, model: string): Promise<string> {
  const baseUrl = (process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, '');
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      messages: [
        {
          role: 'system',
          content: 'You extract short Japanese dialogue clips as valid JSON arrays only.',
        },
        { role: 'user', content: prompt },
      ],
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI API error (${res.status}): ${errText.slice(0, 400)}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content ?? '';
  if (!text) throw new Error('OpenAI API returned empty content');
  return text;
}

async function callAnthropic(prompt: string, apiKey: string, model: string): Promise<string> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      temperature: 0.3,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Anthropic API error (${res.status}): ${errText.slice(0, 400)}`);
  }
  const data = (await res.json()) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const text = (data.content ?? [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text ?? '')
    .join('');
  if (!text) throw new Error('Anthropic API returned empty content');
  return text;
}

export function resolveApiKey(provider: Exclude<LlmProvider, 'none'>, explicit?: string): string {
  if (explicit) return explicit;
  if (provider === 'gemini') {
    const key = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
    if (!key) throw new Error('GEMINI_API_KEY (または GOOGLE_API_KEY) が設定されていません。');
    return key;
  }
  if (provider === 'openai') {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error('OPENAI_API_KEY が設定されていません。');
    return key;
  }
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('ANTHROPIC_API_KEY が設定されていません。');
  return key;
}

export function resolveDefaultModel(
  provider: Exclude<LlmProvider, 'none'>,
  explicit?: string,
): string {
  if (explicit) return explicit;
  if (provider === 'gemini') return process.env.GEMINI_MODEL ?? 'gemini-2.5-flash';
  if (provider === 'openai') return process.env.OPENAI_MODEL ?? 'gpt-4.1-mini';
  return process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-5';
}

export async function runLlmExtraction(params: {
  meta: StreamMeta;
  segments: readonly TranscriptSegment[];
  tags: readonly TagDefinition[];
  examples: readonly Pick<VoiceYamlEntry, 'text' | 'ruby' | 'duration' | 'tags'>[];
  chatSpikes?: readonly ChatSpike[];
  llm: LlmCallOptions;
  targetCount?: number;
}): Promise<CandidateRaw[]> {
  const { meta, segments, tags, examples, chatSpikes = [], llm, targetCount = 24 } = params;
  const apiKey = resolveApiKey(llm.provider, llm.apiKey);
  const model = resolveDefaultModel(llm.provider, llm.model);
  const chunks = chunkTranscriptSegments(segments, 900, 30);
  const perChunkTarget = Math.max(6, Math.ceil(targetCount / Math.max(1, chunks.length)));

  const allCandidates: CandidateRaw[] = [];
  for (const chunk of chunks) {
    console.log(
      `[llm:${llm.provider}/${model}] Extracting candidates for chunk ${chunk.index + 1}/${chunks.length} (${Math.round(chunk.startSec)}s-${Math.round(chunk.endSec)}s)...`,
    );
    const chunkSpikes = chatSpikes.filter(
      (s) => s.end >= chunk.startSec && s.start <= chunk.endSec,
    );
    const prompt = buildExtractionPrompt({
      meta,
      segments: chunk.segments,
      tags,
      examples,
      chatSpikes: chunkSpikes,
      targetCount: perChunkTarget,
    });

    let rawText = '';
    if (llm.provider === 'gemini') {
      rawText = await callGemini(prompt, apiKey, model);
    } else if (llm.provider === 'openai') {
      rawText = await callOpenAi(prompt, apiKey, model);
    } else {
      rawText = await callAnthropic(prompt, apiKey, model);
    }

    const parsed = parseLlmCandidatesResponse(rawText);
    console.log(`  -> extracted ${parsed.length} candidates`);
    allCandidates.push(...parsed);
  }

  // Global dedupe across overlapping chunks
  allCandidates.sort((a, b) => a.start - b.start);
  const deduped: CandidateRaw[] = [];
  for (const cand of allCandidates) {
    const dup = deduped.find(
      (prev) =>
        Math.abs(prev.start - cand.start) < 2.0 &&
        (prev.text === cand.text || prev.ruby === cand.ruby),
    );
    if (!dup) deduped.push(cand);
  }
  return deduped;
}
