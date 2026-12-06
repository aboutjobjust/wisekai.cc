import { R2_BASE_URL } from './constants.ts';
import type { CompactVoice, StreamSummary, TagItem, VoiceItem } from './types';

export function packVoices(
  voices: readonly VoiceItem[],
  streams: readonly StreamSummary[],
  tags: readonly TagItem[],
): CompactVoice[] {
  const streamIdxMap = new Map(streams.map((s, i) => [s.id, i]));
  const tagIdxMap = new Map(tags.map((t, i) => [t.id, i]));
  return voices.map((v) => {
    const playsAll = v.playsAll ?? 0;
    const plays7d = v.plays7d ?? 0;
    const favoriteCount = v.favoriteCount ?? 0;
    const base = [
      streamIdxMap.get(v.streamId) ?? 0,
      v.voiceId,
      v.text,
      v.ruby,
      v.start,
      v.duration,
      v.tags.map((tid) => tagIdxMap.get(tid) ?? 0),
      v.createdAt,
    ] as const;

    if (playsAll > 0 || plays7d > 0 || favoriteCount > 0) {
      return [...base, playsAll, plays7d, favoriteCount] as const;
    }
    return base;
  });
}

export function unpackVoices(
  compact: readonly CompactVoice[],
  streams: readonly StreamSummary[],
  tags: readonly TagItem[],
): VoiceItem[] {
  return compact.map((entry) => {
    const [streamIdx, voiceId, text, ruby, start, duration, tagIdxs, createdAt] = entry;
    const playsAll = entry.length > 8 ? entry[8] : 0;
    const plays7d = entry.length > 9 ? entry[9] : 0;
    const favoriteCount = entry.length > 10 ? entry[10] : 0;
    const s = streams[streamIdx];
    const slug = `${s.id}/${voiceId}`;
    const voiceTags = tagIdxs.map((ti) => tags[ti]?.id ?? '');
    const tagTitles = tagIdxs.map((ti) => tags[ti]?.title ?? '');
    return {
      slug,
      streamId: s.id,
      streamShortTitle: s.shortTitle,
      streamTitle: s.title,
      streamOrder: s.order,
      voiceId,
      text,
      ruby,
      ytid: s.ytid,
      start,
      duration,
      tags: voiceTags,
      tagTitles,
      audioUrl: `${R2_BASE_URL}/${slug}.mp3`,
      createdAt,
      playsAll,
      plays7d,
      plays30d: 0,
      favoriteCount,
    };
  });
}
