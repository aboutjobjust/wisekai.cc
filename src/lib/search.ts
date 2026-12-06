import type { SortKey, VoiceItem } from './types';

/**
 * Normalize Japanese & ASCII text for tolerant search:
 * - NFKC (half-width katakana -> full-width, full-width alphanumeric -> ASCII)
 * - Katakana -> Hiragana
 * - Lowercase
 */
export function normalizeForSearch(input: string): string {
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

/** Strip punctuation / symbols for loose matching */
function stripPunctuation(input: string): string {
  return input.replace(/[、。・！？!?,.\s「」『』()（）〜~ー\-]/g, '');
}

export interface SearchableVoice {
  voice: VoiceItem;
  haystack: string;
  compactHaystack: string;
}

export function buildSearchIndex(voices: VoiceItem[]): SearchableVoice[] {
  return voices.map((voice) => {
    const raw = [
      voice.text,
      voice.ruby,
      voice.streamShortTitle,
      voice.streamTitle,
      voice.slug,
      ...voice.tagTitles,
    ].join(' ');
    const normalized = normalizeForSearch(raw);
    return {
      voice,
      haystack: normalized,
      compactHaystack: stripPunctuation(normalized),
    };
  });
}

export interface FilterOptions {
  query: string;
  tags: string[];
  streamId: string;
  onlyFavorites: boolean;
  favorites: Set<string>;
  sort: SortKey;
}

export function filterAndSortVoices(
  index: SearchableVoice[],
  options: FilterOptions,
): VoiceItem[] {
  const tokens = options.query
    .trim()
    .split(/[\s\u3000]+/)
    .filter(Boolean)
    .map((t) => {
      const norm = normalizeForSearch(t);
      return { norm, compact: stripPunctuation(norm) };
    });

  const matched: VoiceItem[] = [];

  for (const entry of index) {
    const { voice, haystack, compactHaystack } = entry;

    if (options.onlyFavorites && !options.favorites.has(voice.slug)) {
      continue;
    }

    if (options.streamId && voice.streamId !== options.streamId) {
      continue;
    }

    if (options.tags.length > 0) {
      const hasAllTags = options.tags.every((t) => voice.tags.includes(t));
      if (!hasAllTags) continue;
    }

    if (tokens.length > 0) {
      const matchesAll = tokens.every(
        (tk) =>
          haystack.includes(tk.norm) ||
          (tk.compact.length > 0 && compactHaystack.includes(tk.compact)),
      );
      if (!matchesAll) continue;
    }

    matched.push(voice);
  }

  switch (options.sort) {
    case 'popular':
      matched.sort(
        (a, b) =>
          (b.playsAll ?? 0) - (a.playsAll ?? 0) ||
          (b.favoriteCount ?? 0) - (a.favoriteCount ?? 0) ||
          a.ruby.localeCompare(b.ruby, 'ja'),
      );
      break;
    case 'trending':
      matched.sort(
        (a, b) =>
          (b.plays7d ?? 0) - (a.plays7d ?? 0) ||
          (b.playsAll ?? 0) - (a.playsAll ?? 0) ||
          a.ruby.localeCompare(b.ruby, 'ja'),
      );
      break;
    case 'favorites':
      matched.sort(
        (a, b) =>
          (b.favoriteCount ?? 0) - (a.favoriteCount ?? 0) ||
          (b.playsAll ?? 0) - (a.playsAll ?? 0) ||
          a.ruby.localeCompare(b.ruby, 'ja'),
      );
      break;
    case 'newest':
      matched.sort((a, b) => {
        const d = b.createdAt.localeCompare(a.createdAt);
        if (d !== 0) return d;
        return b.streamOrder - a.streamOrder || a.start - b.start;
      });
      break;
    case 'stream':
      matched.sort((a, b) => a.streamOrder - b.streamOrder || a.start - b.start);
      break;
    case 'duration':
      matched.sort((a, b) => a.duration - b.duration || a.ruby.localeCompare(b.ruby, 'ja'));
      break;
    case 'ruby':
    default:
      matched.sort((a, b) => a.ruby.localeCompare(b.ruby, 'ja'));
      break;
  }

  return matched;
}
