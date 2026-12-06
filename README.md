# ヰ世界情緒ボタン (wisekai.cc)

バーチャルダークシンガー・ヰ世界情緒さんの配信「ヰ世界電子通信部」での台詞を再生できる非公式ファンサイトです。

## 技術スタック

- **Framework**: Astro 7 + SolidJS 2
- **Styling**: Tailwind CSS v4 (ライト / ダークモード対応)
- **Hosting / Storage**: Cloudflare Workers Static Assets + Cloudflare D1（再生数・お気に入り集計）+ Cloudflare R2
- **OGP**: Satori + Sharp（ビルド時生成・フォントキャッシュ対応）

## 開発コマンド

```bash
npm install
npm run dev       # 開発サーバー起動
npm run check            # Astro / TypeScript 型チェック
npm run build            # プロダクションビルド (astro check && astro build)
npm test                 # SEO・セマンティックHTML・アクセシビリティ・検索テスト
npm run preview          # ビルド結果プレビュー (astro preview)
npm run preview:worker   # Workers + ローカル D1 込みでプレビュー (wrangler dev)
npm run stats:fetch      # リモート D1 から集計スナップショットを取得 (.astro/play-stats.json)
npm run stats:fetch:local # ローカル D1 から集計スナップショットを取得
npm run d1:migrate:local # ローカル D1 にマイグレーション適用
npm run d1:migrate:remote # 本番 D1 にマイグレーション適用
npm run test:e2e         # Playwright UI / インタラクション検証 (preview起動中)
npm run audit:lighthouse # Lighthouse Mobile / Desktop 監査 (preview起動中)
npm run deploy           # Cloudflare Workers へ本番デプロイ
npm run deploy:preview   # Workers Preview URL を発行
```

## デプロイ・ブランチプレビュー運用

GitHub Actions ([.github/workflows/deploy.yml](.github/workflows/deploy.yml)) により以下が自動化されています：

- **`master` へ push**: D1 集計取得 → `npm run build` + `npm test` 通過 → D1 マイグレーション適用 → 本番 (`https://wisekai.cc/`) へ自動デプロイ
- **隔日 04:00 JST (`.github/workflows/refresh-ranking.yml`)**: D1 から最新集計を取得して再ビルド・自動デプロイ（手動 `workflow_dispatch` も可）
- **テストブランチへ push / PR 作成**: ブランチ専用のプレビューURL (`https://<branch>-wisekai-cc.aboutjobjust3333.workers.dev`) を自動発行（PR時はコメントにも自動記載）

## ボイス追加・更新フロー（AI抽出＋局所精密アラインメント＋波形レビュー）

音声の切り抜き・R2アップロードは `astro build` から完全に分離されています。  
Whisper 等の全体文字起こしで生じやすいタイムスタンプのズレを抑えるため、**「粗い文字起こし＆候補抽出」→「候補の前後数秒だけの局所 Forced Alignment ＋ BGM耐性音響エッジ補正」→「ブラウザ波形UIで最終確認」**の分離パイプラインを採用しています。

### 1. 素材取得＆セリフ抽出プロンプト生成（APIキー不要フロー）

```bash
# メンバー限定配信は --cookies-from-browser chrome 等を併用
# 手元の音声/字幕を使う場合は --audio <path> --transcript <path> を指定可
npm run voice:extract -- vol10 <YouTubeのURLまたはID> --short-title "vol.10" --with-chat
```

`.tmp_audio/workspace/vol10/llm_prompt.md` が生成されるので、手元の AI（T3 Code / Claude Code 等）に渡して出力 JSON を `.tmp_audio/workspace/vol10/candidates.raw.json` に保存します。

> **API で自動抽出したい場合**: `GEMINI_API_KEY`（または `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`）を設定して `--llm gemini` を付けて実行すれば一気通貫で抽出まで完了します。

### 2. 局所精密アラインメント＋波形レビューUI

```bash
# 候補の前後ウィンドウだけ局所 Forced Aligner (Qwen3-ForcedAligner-0.6B) + 音響エッジ補正を実行し、レビューUIを起動
npm run voice:extract -- vol10 --from-candidates --review

# 軽量な日本語 Wav2Vec2 CTC を使う場合 / Pythonモデル無しで音響エッジ補正のみ高速実行する場合
npm run voice:extract -- vol10 --from-candidates --align wav2vec2 --review
npm run voice:extract -- vol10 --from-candidates --align acoustic --review

# 既存レビューの再開・既存YAMLのタイミング微調整だけ行う場合（LAN内スマホ確認は --lan を付与）
npm run voice:review -- vol10
npm run voice:review -- vol10 --lan
```

ブラウザ（デフォルト `http://127.0.0.1:4329`）で波形を見ながら `Space` 試聴・ハンドルドラッグ / キーボードで ±0.05s 微調整し、「YAMLに書き出し」で `src/data/streams/<streamId>.yaml` を更新します。

### 3. 音声切り抜き＆R2アップロード・デプロイ

```bash
# 差分確認
npm run voice:sync -- --stream vol10 --dry-run

# 切り抜き生成＋ラウドネス正規化＋R2アップロード
npm run voice:sync -- --stream vol10 --loudnorm --upload
```

YAML をコミット＆ `master` へ push すると自動デプロイされます。

### メタデータ補完（配信日 `publishedAt`）

```bash
# 単体ひな形作成
npm run stream:meta -- vol23 <YouTubeのURLまたはID> "vol.23"

# 既存配信 YAML の未設定 publishedAt を一括補完
npm run stream:meta -- --backfill
```

## URL設計とリダイレクト

- `/` — トップページ（リアルタイム検索・複数タグ/配信回/お気に入り絞り込み・人気順/お気に入り順並び替え・URLクエリ同期）
- `/ranking/` — 人気ボイスランキング（週間・月間・累計再生数・お気に入り登録数、隔日自動更新）
- `/voices/<stream>/<id>/` — ボイス個別ページ（旧 `/voice/*` から 301 リダイレクト）
- `/og/voices/<stream>/<id>.png` — 個別OGP画像（旧 `/voice/ogp/*` から 301 リダイレクト）
- `/tags/<id>/` — タグ別ページ（旧 `/tag/*` から 301 リダイレクト）
- `/streams/`・`/streams/<id>/` — 配信アーカイブ一覧・配信別ページ
