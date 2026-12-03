# ヰ世界情緒ボタン (wisekai.cc)

バーチャルダークシンガー・ヰ世界情緒さんの配信「ヰ世界電子通信部」での台詞を再生できる非公式ファンサイトです。

## 技術スタック

- **Framework**: Astro 7 + SolidJS 2
- **Styling**: Tailwind CSS v4 (ライト / ダークモード対応)
- **Hosting / Storage**: Cloudflare Workers Static Assets (or Pages) + Cloudflare R2
- **OGP**: Satori + Sharp（ビルド時生成・フォントキャッシュ対応）

## 開発コマンド

```bash
npm install
npm run dev       # 開発サーバー起動
npm run check            # Astro / TypeScript 型チェック
npm run build            # プロダクションビルド (astro check && astro build)
npm test                 # SEO・セマンティックHTML・アクセシビリティ・検索テスト
npm run preview          # ビルド結果プレビュー
npm run test:e2e         # Playwright UI / インタラクション検証 (preview起動中)
npm run audit:lighthouse # Lighthouse Mobile / Desktop 監査 (preview起動中)
npm run deploy           # Cloudflare Workers へ本番デプロイ
npm run deploy:preview   # Workers Preview URL を発行
```

## デプロイ・ブランチプレビュー運用

GitHub Actions ([.github/workflows/deploy.yml](.github/workflows/deploy.yml)) により以下が自動化されています：

- **`master` へ push**: `npm run build` + `npm test` 通過後に本番 (`https://wisekai.cc/`) へ自動デプロイ
- **テストブランチへ push / PR 作成**: ブランチ専用のプレビューURL (`https://<branch>-wisekai-cc.aboutjobjust3333.workers.dev`) を自動発行（PR時はコメントにも自動記載）

## ボイス追加・更新フロー（ビルド分離CLI）

音声の切り抜き・R2アップロードは `astro build` から完全に分離されています。

1. 新しい配信ファイルを作成（YouTubeタイトルを自動取得）：
   ```bash
   npm run stream:meta -- vol23 <YouTubeのURLまたはID> "vol.23"
   ```
2. `src/data/streams/<streamId>.yaml` にボイスのタイムスタンプ・セリフ・タグを追記。
3. ローカルで音声切り抜き＆R2アップロード（`yt-dlp`・`ffmpeg`・`wrangler` を使用）：
   ```bash
   # 差分確認
   npm run voice:sync -- --stream vol23 --dry-run

   # 切り抜き生成＋ラウドネス正規化＋R2アップロード
   npm run voice:sync -- --stream vol23 --loudnorm --upload
   ```
4. YAMLをコミット＆デプロイ。

## URL設計とリダイレクト

- `/` — トップページ（リアルタイム検索・複数タグ/配信回/お気に入り絞り込み・URLクエリ同期）
- `/voices/<stream>/<id>/` — ボイス個別ページ（旧 `/voice/*` から 301 リダイレクト）
- `/og/voices/<stream>/<id>.png` — 個別OGP画像（旧 `/voice/ogp/*` から 301 リダイレクト）
- `/tags/<id>/` — タグ別ページ（旧 `/tag/*` から 301 リダイレクト）
- `/streams/`・`/streams/<id>/` — 配信アーカイブ一覧・配信別ページ
