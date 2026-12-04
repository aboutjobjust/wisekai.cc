export interface TranscriptWord {
  text: string;
  start: number;
  end: number;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  words?: TranscriptWord[];
}

export interface ChatSpike {
  start: number;
  end: number;
  count: number;
  sampleMessages: string[];
}

export interface StreamMeta {
  id: string;
  shortTitle: string;
  title: string;
  ytid: string;
  publishedAt?: string;
  durationSec?: number;
  order: number;
  audioPath?: string;
  transcriptSource?: string;
}

export interface TagDefinition {
  id: string;
  title: string;
  order: number;
}

export interface VoiceYamlEntry {
  id: string;
  text: string;
  ruby: string;
  start: number;
  duration: number;
  gain?: number;
  tags: string[];
  createdAt: string;
  updatedAt?: string;
}

export interface StreamYamlData {
  id: string;
  shortTitle: string;
  title: string;
  ytid: string;
  publishedAt?: string;
  order: number;
  voices: VoiceYamlEntry[];
}

/** Raw candidate produced by an LLM or hand-authored JSON before local precision alignment. */
export interface CandidateRaw {
  /** Optional stable candidate id */
  id?: string;
  /** Display button text (e.g. "喉が死んでる") */
  text: string;
  /** Hiragana reading for search and forced alignment (e.g. "のどがしんでる") */
  ruby: string;
  /** Coarse start time in seconds (±2~3s tolerance) */
  start: number;
  /** Coarse end time in seconds (optional if duration is provided) */
  end?: number;
  /** Coarse duration in seconds (optional if end is provided) */
  duration?: number;
  /** Suggested tag ids from src/data/tags.yaml */
  tags: string[];
  /** Optional short rationale from LLM */
  reason?: string;
  /** Optional context sentence around the target phrase from the transcript */
  contextText?: string;
}

export type CandidateStatus = 'pending' | 'approved' | 'rejected';

export interface AlignmentInfo {
  backend: 'qwen3' | 'wav2vec2' | 'acoustic' | 'none';
  coarseStart: number;
  coarseEnd: number;
  alignedStart?: number;
  alignedEnd?: number;
  acousticStart?: number;
  acousticEnd?: number;
  shiftStartMs: number;
  shiftEndMs: number;
  confidence: number;
  noiseFloorDb?: number;
  speechRmsDb?: number;
  recommendedGainDb?: number;
  warnings: string[];
}

export interface CandidateAligned {
  id: string;
  text: string;
  ruby: string;
  start: number;
  duration: number;
  gain: number;
  tags: string[];
  reason?: string;
  contextText?: string;
  status: CandidateStatus;
  /** Voice ID in src/data/streams/<streamId>.yaml once exported (prevents duplicate appends) */
  exportedVoiceId?: string;
  alignment: AlignmentInfo;
}

export interface WorkspaceState {
  meta: StreamMeta;
  candidates: CandidateAligned[];
  updatedAt: string;
}
