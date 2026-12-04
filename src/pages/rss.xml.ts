import type { APIRoute } from 'astro';
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from '@lib/constants';
import { getSiteData } from '@lib/voices';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function toRfc2822(isoDate: string): string {
  return new Date(`${isoDate}T12:00:00+09:00`).toUTCString();
}

export const GET: APIRoute = async () => {
  const { streams, voices } = await getSiteData();

  const voicesByStream = new Map<string, typeof voices>();
  let latestSiteDate = '2024-01-01';

  for (const v of voices) {
    const list = voicesByStream.get(v.streamId) ?? [];
    list.push(v);
    voicesByStream.set(v.streamId, list);
    const d = v.updatedAt ?? v.createdAt;
    if (d > latestSiteDate) latestSiteDate = d;
  }

  const orderedStreams = [...streams].sort((a, b) => {
    const da = a.publishedAt ?? '';
    const db = b.publishedAt ?? '';
    if (da !== db) return db.localeCompare(da);
    return b.order - a.order;
  });

  const itemsXml = orderedStreams
    .map((stream) => {
      const streamVoices = (voicesByStream.get(stream.id) ?? []).sort((a, b) => a.start - b.start);
      let latestVoiceDate = stream.publishedAt ?? latestSiteDate;
      for (const v of streamVoices) {
        const d = v.updatedAt ?? v.createdAt;
        if (d > latestVoiceDate) latestVoiceDate = d;
      }

      const samples = streamVoices
        .slice(0, 5)
        .map((v) => `「${v.text}」`)
        .join(' ');
      const suffix = streamVoices.length > 5 ? ` ほか全${streamVoices.length}件` : '';
      const desc = `ヰ世界電子通信部 ${stream.shortTitle}（${stream.title}）の収録ボイス ${stream.count}件：${samples}${suffix}`;
      const link = `${SITE_URL}/streams/${stream.id}/`;

      return [
        '    <item>',
        `      <title>${escapeXml(`${stream.shortTitle} ${stream.title}（${stream.count}件）`)}</title>`,
        `      <link>${escapeXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        `      <pubDate>${toRfc2822(latestVoiceDate)}</pubDate>`,
        `      <description>${escapeXml(desc)}</description>`,
        '    </item>',
      ].join('\n');
    })
    .join('\n');

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${escapeXml(SITE_NAME)}</title>`,
    `    <link>${SITE_URL}/</link>`,
    `    <description>${escapeXml(SITE_DESCRIPTION)}</description>`,
    '    <language>ja</language>',
    `    <lastBuildDate>${toRfc2822(latestSiteDate)}</lastBuildDate>`,
    `    <atom:link href="${SITE_URL}/rss.xml" rel="self" type="application/rss+xml" />`,
    itemsXml,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
    },
  });
};
