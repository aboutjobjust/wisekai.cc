import {
  ARTIST_TIKTOK_URL,
  ARTIST_X_URL,
  ARTIST_YOUTUBE_URL,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_URL,
} from './constants';
import type { StreamSummary, TagItem, VoiceItem } from './types';

export type JsonLdNode = Record<string, unknown>;

const WEBSITE_ID = `${SITE_URL}/#website`;
const ARTIST_ID = `${SITE_URL}/#artist`;

export function formatIsoDuration(seconds: number): string {
  const total = Math.max(1, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m > 0) {
    return s > 0 ? `PT${m}M${s}S` : `PT${m}M`;
  }
  return `PT${s}S`;
}

export function buildBreadcrumbList(items: { name: string; url: string }[]): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

export function buildWebSiteJsonLd(): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': WEBSITE_ID,
    name: SITE_NAME,
    alternateName: 'ヰ世界ボタン',
    url: `${SITE_URL}/`,
    description: SITE_DESCRIPTION,
    inLanguage: 'ja',
    about: {
      '@type': 'Person',
      '@id': ARTIST_ID,
      name: 'ヰ世界情緒',
      alternateName: 'isekaijoucho',
      sameAs: [ARTIST_YOUTUBE_URL, ARTIST_X_URL, ARTIST_TIKTOK_URL],
    },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${SITE_URL}/?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

export function buildVoiceJsonLd(
  voice: VoiceItem,
  description: string,
  ogImageUrl: string,
): JsonLdNode[] {
  const pageUrl = `${SITE_URL}/voices/${voice.slug}/`;
  const streamUrl = `${SITE_URL}/streams/${voice.streamId}/`;

  return [
    buildBreadcrumbList([
      { name: SITE_NAME, url: `${SITE_URL}/` },
      { name: '配信回', url: `${SITE_URL}/streams/` },
      { name: voice.streamShortTitle, url: streamUrl },
      { name: voice.text, url: pageUrl },
    ]),
    {
      '@context': 'https://schema.org',
      '@type': 'AudioObject',
      name: voice.text,
      description,
      url: pageUrl,
      contentUrl: voice.audioUrl,
      encodingFormat: 'audio/mpeg',
      duration: formatIsoDuration(voice.duration),
      uploadDate: voice.createdAt,
      ...(voice.updatedAt ? { dateModified: voice.updatedAt } : {}),
      inLanguage: 'ja',
      thumbnailUrl: ogImageUrl,
      ...(voice.tagTitles.length > 0 ? { keywords: voice.tagTitles.join(', ') } : {}),
      isPartOf: {
        '@type': 'WebPage',
        name: voice.streamTitle,
        url: streamUrl,
      },
    },
  ];
}

export function buildStreamsIndexJsonLd(
  streams: StreamSummary[],
  description: string,
): JsonLdNode[] {
  const pageUrl = `${SITE_URL}/streams/`;
  return [
    buildBreadcrumbList([
      { name: SITE_NAME, url: `${SITE_URL}/` },
      { name: '配信回一覧', url: pageUrl },
    ]),
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `配信回一覧 | ${SITE_NAME}`,
      description,
      url: pageUrl,
      inLanguage: 'ja',
      isPartOf: { '@id': WEBSITE_ID },
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: streams.length,
        itemListElement: streams.map((s, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          name: `${s.shortTitle} ${s.title}`,
          url: `${SITE_URL}/streams/${s.id}/`,
        })),
      },
    },
  ];
}

export function buildStreamDetailJsonLd(
  stream: StreamSummary,
  voiceCount: number,
  description: string,
  ogImageUrl: string,
): JsonLdNode[] {
  const pageUrl = `${SITE_URL}/streams/${stream.id}/`;
  return [
    buildBreadcrumbList([
      { name: SITE_NAME, url: `${SITE_URL}/` },
      { name: '配信回', url: `${SITE_URL}/streams/` },
      { name: stream.shortTitle, url: pageUrl },
    ]),
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `${stream.shortTitle} | 配信回一覧 | ${SITE_NAME}`,
      description,
      url: pageUrl,
      inLanguage: 'ja',
      isPartOf: { '@id': WEBSITE_ID },
      numberOfItems: voiceCount,
      primaryImageOfPage: ogImageUrl,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'VideoObject',
      name: stream.title,
      description,
      thumbnailUrl: [`https://i.ytimg.com/vi/${stream.ytid}/hqdefault.jpg`, ogImageUrl],
      ...(stream.publishedAt ? { uploadDate: stream.publishedAt } : {}),
      embedUrl: `https://www.youtube-nocookie.com/embed/${stream.ytid}`,
      contentUrl: `https://www.youtube.com/watch?v=${stream.ytid}`,
      inLanguage: 'ja',
    },
  ];
}

export function buildTagJsonLd(
  tag: TagItem,
  description: string,
  ogImageUrl: string,
): JsonLdNode[] {
  const pageUrl = `${SITE_URL}/tags/${tag.id}/`;
  return [
    buildBreadcrumbList([
      { name: SITE_NAME, url: `${SITE_URL}/` },
      { name: `#${tag.title}`, url: pageUrl },
    ]),
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `#${tag.title} | ${SITE_NAME}`,
      description,
      url: pageUrl,
      inLanguage: 'ja',
      isPartOf: { '@id': WEBSITE_ID },
      numberOfItems: tag.count,
      primaryImageOfPage: ogImageUrl,
    },
  ];
}

export function buildRankingJsonLd(
  topVoices: VoiceItem[],
  description: string,
  ogImageUrl: string,
): JsonLdNode[] {
  const pageUrl = `${SITE_URL}/ranking/`;
  return [
    buildBreadcrumbList([
      { name: SITE_NAME, url: `${SITE_URL}/` },
      { name: '人気ランキング', url: pageUrl },
    ]),
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `人気ランキング | ${SITE_NAME}`,
      description,
      url: pageUrl,
      inLanguage: 'ja',
      isPartOf: { '@id': WEBSITE_ID },
      primaryImageOfPage: ogImageUrl,
      ...(topVoices.length > 0
        ? {
            mainEntity: {
              '@type': 'ItemList',
              numberOfItems: topVoices.length,
              itemListElement: topVoices.map((v, idx) => ({
                '@type': 'ListItem',
                position: idx + 1,
                name: v.text,
                url: `${SITE_URL}/voices/${v.slug}/`,
              })),
            },
          }
        : {}),
    },
  ];
}

export function buildSimplePageJsonLd(
  pageType: 'WebPage' | 'ContactPage',
  title: string,
  pathname: string,
  description: string,
): JsonLdNode[] {
  const pageUrl = `${SITE_URL}${pathname}`;
  return [
    buildBreadcrumbList([
      { name: SITE_NAME, url: `${SITE_URL}/` },
      { name: title, url: pageUrl },
    ]),
    {
      '@context': 'https://schema.org',
      '@type': pageType,
      name: `${title} | ${SITE_NAME}`,
      description,
      url: pageUrl,
      inLanguage: 'ja',
      isPartOf: { '@id': WEBSITE_ID },
    },
  ];
}
