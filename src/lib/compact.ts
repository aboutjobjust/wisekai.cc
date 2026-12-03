import { R2_BASE_URL } from './constants';
import type { CompactVoice, StreamSummary, TagItem, VoiceItem } from './types';

export function packVoices(
  voices: readonly VoiceItem[],
  streams: readonly StreamSummary[],
  tags: readonly TagItem[],
): CompactVoice[] {
  const streamIdxMap = new Map(streams.map((s, i) => [s.id, i]));
  const tagIdxMap = new Map(tags.map((t, i) => [t.id, i]));
  return voices.map((v) => [
    streamIdxMap.get(v.streamId) ?? 0,
    v.voiceId,
    v.text,
    v.ruby,
    v.start,
    v.duration,
    v.tags.map((tid) => tagIdxMap.get(tid) ?? 0),
    v.createdAt,
  ]);
}

export function unpackVoices(
  compact: readonly CompactVoice[],
  streams: readonly StreamSummary[],
  tags: readonly TagItem[],
): VoiceItem[] {
  return compact.map(([streamIdx, voiceId, text, ruby, start, duration, tagIdxs, createdAt]) => {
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
    };
  });
}
