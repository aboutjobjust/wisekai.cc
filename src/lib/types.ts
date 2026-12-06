export interface TagItem {
  id: string;
  title: string;
  order: number;
  count: number;
}

export interface StreamSummary {
  id: string;
  shortTitle: string;
  title: string;
  ytid: string;
  publishedAt?: string;
  order: number;
  count: number;
}

export interface PlayStatsSnapshot {
  updatedAt: string | null;
  playsAll: Record<string, number>;
  plays7d: Record<string, number>;
  plays30d: Record<string, number>;
  favorites: Record<string, number>;
}

export interface VoiceItem {
  /** Unique slug e.g. "pre01/01" */
  slug: string;
  /** Stream id e.g. "pre01" */
  streamId: string;
  /** Short stream label e.g. "プレ配信" */
  streamShortTitle: string;
  /** Full YouTube stream title */
  streamTitle: string;
  /** Stream order number for sorting */
  streamOrder: number;
  /** Voice id within stream e.g. "01" */
  voiceId: string;
  /** Display dialogue text */
  text: string;
  /** Hiragana reading */
  ruby: string;
  /** YouTube video id */
  ytid: string;
  /** Clip start time in seconds */
  start: number;
  /** Clip duration in seconds */
  duration: number;
  /** Tag IDs */
  tags: string[];
  /** Tag titles */
  tagTitles: string[];
  /** Audio URL (R2) */
  audioUrl: string;
  /** ISO date YYYY-MM-DD */
  createdAt: string;
  /** ISO date YYYY-MM-DD */
  updatedAt?: string;
  /** Cumulative play count (build-time SSG snapshot) */
  playsAll?: number;
  /** 7-day play count (build-time SSG snapshot) */
  plays7d?: number;
  /** 30-day play count (build-time SSG snapshot) */
  plays30d?: number;
  /** Favorite registration count (build-time SSG snapshot) */
  favoriteCount?: number;
}

/**
 * Ultra-compact serialized wire format for Astro island props:
 * [streamIdx, voiceId, text, ruby, start, duration, tagIdxs, createdAt, playsAll?, plays7d?, favoriteCount?]
 * Trailing stats fields are omitted when all three are 0.
 */
export type CompactVoice =
  | readonly [
      streamIdx: number,
      voiceId: string,
      text: string,
      ruby: string,
      start: number,
      duration: number,
      tagIdxs: readonly number[],
      createdAt: string,
    ]
  | readonly [
      streamIdx: number,
      voiceId: string,
      text: string,
      ruby: string,
      start: number,
      duration: number,
      tagIdxs: readonly number[],
      createdAt: string,
      playsAll: number,
      plays7d: number,
      favoriteCount: number,
    ];

export type PlayMode = 'single' | 'overlap' | 'sequential';
export type SortKey =
  | 'ruby'
  | 'popular'
  | 'trending'
  | 'favorites'
  | 'stream'
  | 'newest'
  | 'duration';
