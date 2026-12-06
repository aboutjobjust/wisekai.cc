import type { APIRoute } from 'astro';
import {
  ARTIST_TIKTOK_URL,
  ARTIST_X_URL,
  ARTIST_YOUTUBE_URL,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_URL,
} from '@lib/constants';
import { getSiteData } from '@lib/voices';

export const GET: APIRoute = async () => {
  const { streams, tags, voices } = await getSiteData();

  const lines: string[] = [
    `# ${SITE_NAME}`,
    '',
    `> ${SITE_DESCRIPTION}`,
    '',
    `- URL: ${SITE_URL}/`,
    `- 収録数: 全${streams.length}配信・${voices.length}ボイス・${tags.length}タグ`,
    '- 位置付け: ファンによる非公式ファンサイト（メンバーシップ限定配信・期間限定配信は除外）',
    '',
    '## 主要ページ',
    '',
    `- [トップ（ボイスボード）](${SITE_URL}/): 全${voices.length}件の台詞を検索・タグ絞り込み・連続再生できるメインページ`,
    `- [人気ランキング](${SITE_URL}/ranking/): 週間・月間・累計の再生数およびお気に入り登録数ランキング`,
    `- [配信回一覧](${SITE_URL}/streams/): ヰ世界電子通信部の全${streams.length}配信の一覧`,
    `- [サイトマップ](${SITE_URL}/sitemap/): 全ページ・タグ・配信回・ボイスへのリンク一覧`,
    `- [サイトポリシー](${SITE_URL}/policy/): 運用方針・著作権・推奨環境・アクセス解析について`,
    `- [お問い合わせ](${SITE_URL}/contact/): ボイス追加リクエスト・削除依頼・運営者情報`,
    `- [RSS フィード](${SITE_URL}/rss.xml): 収録配信回の更新フィード`,
    `- [XML サイトマップ](${SITE_URL}/sitemap-index.xml): 検索エンジン向けサイトマップ`,
    '',
    '## タグ一覧',
    '',
    ...tags.map((t) => `- [#${t.title}](${SITE_URL}/tags/${t.id}/) (${t.count}件)`),
    '',
    '## 配信回一覧',
    '',
    ...streams.map(
      (s) =>
        `- [${s.shortTitle} ${s.title}](${SITE_URL}/streams/${s.id}/)${s.publishedAt ? ` (${s.publishedAt})` : ''} - ${s.count}件`,
    ),
    '',
    '## 公式リンク（ヰ世界情緒）',
    '',
    `- [YouTube](${ARTIST_YOUTUBE_URL})`,
    `- [X](${ARTIST_X_URL})`,
    `- [TikTok](${ARTIST_TIKTOK_URL})`,
    '',
  ];

  return new Response(lines.join('\n'), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });
};
