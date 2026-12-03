import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSearchIndex, filterAndSortVoices, normalizeForSearch } from '../src/lib/search.ts';
import type { VoiceItem } from '../src/lib/types.ts';

const sampleVoices: VoiceItem[] = [
  {
    slug: 'vol22/01',
    streamId: 'vol22',
    streamShortTitle: 'vol.22',
    streamTitle: '【いせつー部活動】芸術系の鑑賞・体験の活動報告！',
    streamOrder: 24,
    voiceId: '01',
    text: 'ｺﾞﾐﾀﾞｽッ',
    ruby: 'ごみだすっ',
    ytid: 'SCdH6OJd9Lo',
    start: 3794,
    duration: 1,
    tags: ['meow', 'gomidasu'],
    tagTitles: ['鳴き声', 'ゴミダス'],
    audioUrl: 'https://r2.wisekai.cc/vol22/01.mp3',
    createdAt: '2024-09-23',
  },
  {
    slug: 'pre01/05',
    streamId: 'pre01',
    streamShortTitle: 'プレ配信',
    streamTitle: 'ヰ世界電子通信部 -プレ配信番組-',
    streamOrder: 1,
    voiceId: '05',
    text: '今日はパスタを食べました',
    ruby: 'きょうはぱすたをたべました',
    ytid: 'kqalMnZla7E',
    start: 571.3,
    duration: 1.8,
    tags: ['food'],
    tagTitles: ['食べ物'],
    audioUrl: 'https://r2.wisekai.cc/pre01/05.mp3',
    createdAt: '2024-09-01',
  },
  {
    slug: 'pre01/02',
    streamId: 'pre01',
    streamShortTitle: 'プレ配信',
    streamTitle: 'ヰ世界電子通信部 -プレ配信番組-',
    streamOrder: 1,
    voiceId: '02',
    text: '皆さんこんばんは',
    ruby: 'みなさんこんばんは',
    ytid: 'kqalMnZla7E',
    start: 323,
    duration: 2.5,
    tags: ['greeting'],
    tagTitles: ['あいさつ'],
    audioUrl: 'https://r2.wisekai.cc/pre01/02.mp3',
    createdAt: '2024-09-01',
  },
];

const index = buildSearchIndex(sampleVoices);

describe('Voice search & filtering', () => {
  it('normalizes half-width katakana, full-width katakana, and hiragana identically', () => {
    assert.equal(normalizeForSearch('ｺﾞﾐﾀﾞｽ'), normalizeForSearch('ゴミダス'));
    assert.equal(normalizeForSearch('ゴミダス'), normalizeForSearch('ごみだす'));
    assert.equal(normalizeForSearch('ＶＯＬ２２'), 'vol22');
  });

  it('matches dialogue text, hiragana, katakana, half-width katakana, tags, and stream titles', () => {
    const run = (query: string) =>
      filterAndSortVoices(index, {
        query,
        tags: [],
        streamId: '',
        onlyFavorites: false,
        favorites: new Set(),
        sort: 'ruby',
      }).map((v) => v.slug);

    assert.deepEqual(run('ゴミダス'), ['vol22/01']);
    assert.deepEqual(run('ごみだす'), ['vol22/01']);
    assert.deepEqual(run('ｺﾞﾐﾀﾞｽ'), ['vol22/01']);
    assert.deepEqual(run('パスタ'), ['pre01/05']);
    assert.deepEqual(run('ぱすた'), ['pre01/05']);
    assert.deepEqual(run('今日 食べ物'), ['pre01/05']);
    assert.deepEqual(run('こんばんは'), ['pre01/02']);
    assert.deepEqual(run('プレ配信'), ['pre01/05', 'pre01/02']);
  });

  it('supports multi-tag AND filtering, favorites, and sorting', () => {
    const favOnly = filterAndSortVoices(index, {
      query: '',
      tags: [],
      streamId: '',
      onlyFavorites: true,
      favorites: new Set(['pre01/02']),
      sort: 'ruby',
    });
    assert.deepEqual(favOnly.map((v) => v.slug), ['pre01/02']);

    const byStream = filterAndSortVoices(index, {
      query: '',
      tags: [],
      streamId: '',
      onlyFavorites: false,
      favorites: new Set(),
      sort: 'stream',
    });
    assert.deepEqual(byStream.map((v) => v.slug), ['pre01/02', 'pre01/05', 'vol22/01']);

    const byNewest = filterAndSortVoices(index, {
      query: '',
      tags: [],
      streamId: '',
      onlyFavorites: false,
      favorites: new Set(),
      sort: 'newest',
    });
    assert.equal(byNewest[0].slug, 'vol22/01');

    const byDuration = filterAndSortVoices(index, {
      query: '',
      tags: [],
      streamId: '',
      onlyFavorites: false,
      favorites: new Set(),
      sort: 'duration',
    });
    assert.deepEqual(byDuration.map((v) => v.slug), ['vol22/01', 'pre01/05', 'pre01/02']);
  });
});
