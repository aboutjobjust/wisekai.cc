import { getCollection } from 'astro:content';
import { R2_BASE_URL } from './constants';
import { getPlayStatsSnapshot } from './stats';
import type { StreamSummary, TagItem, VoiceItem } from './types';

export interface SiteData {
  tags: TagItem[];
  streams: StreamSummary[];
  voices: VoiceItem[];
  tagMap: Map<string, TagItem>;
  streamMap: Map<string, StreamSummary>;
  statsUpdatedAt: string | null;
}

let cachedData: Promise<SiteData> | undefined;

export function getSiteData(): Promise<SiteData> {
  if (!cachedData) {
    cachedData = loadSiteData();
  }
  return cachedData;
}

async function loadSiteData(): Promise<SiteData> {
  const [tagEntries, streamEntries] = await Promise.all([
    getCollection('tags'),
    getCollection('streams'),
  ]);

  const stats = getPlayStatsSnapshot();
  const sortedStreamsRaw = [...streamEntries].sort((a, b) => a.data.order - b.data.order);
  const tagTitleMap = new Map(tagEntries.map((t) => [t.data.id, t.data.title]));
  const tagCounts = new Map<string, number>();

  const voices: VoiceItem[] = [];
  const streams: StreamSummary[] = [];

  for (const entry of sortedStreamsRaw) {
    const s = entry.data;
    streams.push({
      id: s.id,
      shortTitle: s.shortTitle,
      title: s.title,
      ytid: s.ytid,
      ...(s.publishedAt ? { publishedAt: s.publishedAt } : {}),
      order: s.order,
      count: s.voices.length,
    });

    for (const v of s.voices) {
      const slug = `${s.id}/${v.id}`;
      for (const tid of v.tags) {
        tagCounts.set(tid, (tagCounts.get(tid) ?? 0) + 1);
      }
      voices.push({
        slug,
        streamId: s.id,
        streamShortTitle: s.shortTitle,
        streamTitle: s.title,
        streamOrder: s.order,
        voiceId: v.id,
        text: v.text,
        ruby: v.ruby,
        ytid: s.ytid,
        start: v.start,
        duration: v.duration,
        tags: v.tags,
        tagTitles: v.tags.map((tid) => tagTitleMap.get(tid) ?? tid),
        audioUrl: `${R2_BASE_URL}/${slug}.mp3`,
        createdAt: v.createdAt,
        updatedAt: v.updatedAt,
        playsAll: stats.playsAll[slug] ?? 0,
        plays7d: stats.plays7d[slug] ?? 0,
        plays30d: stats.plays30d[slug] ?? 0,
        favoriteCount: stats.favorites[slug] ?? 0,
      });
    }
  }

  // Default order: Japanese collation by ruby
  voices.sort((a, b) => a.ruby.localeCompare(b.ruby, 'ja'));

  const tags: TagItem[] = tagEntries
    .map((t) => ({
      id: t.data.id,
      title: t.data.title,
      order: t.data.order,
      count: tagCounts.get(t.data.id) ?? 0,
    }))
    .sort((a, b) => a.order - b.order);

  return {
    tags,
    streams,
    voices,
    tagMap: new Map(tags.map((t) => [t.id, t])),
    streamMap: new Map(streams.map((s) => [s.id, s])),
    statsUpdatedAt: stats.updatedAt,
  };
}

export function formatHms(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatDateJP(dateStr: string): string {
  return dateStr.replaceAll('-', '.');
}
