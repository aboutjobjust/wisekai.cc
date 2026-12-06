# wisekai.cc Infrastructure (OpenTofu)

`wisekai.cc` の永続インフラ・DNS/Zone 設定・CI/IaC 用トークン・GitHub Actions Secrets を **OpenTofu** で宣言的に管理するディレクトリです。

## 運用フロー（ローカルにトークン不要）

[`.github/workflows/infra.yml`](../.github/workflows/infra.yml) により、普段のインフラ変更は GitHub Actions 上で完結します：

1. `infra/*.tf` を編集して PR を作成
2. GitHub Actions が自動で `tofu fmt` / `tofu validate` / **`tofu plan`** を実行し、PR に差分をコメント
3. `master` へマージすると自動で **`tofu apply`** が実行され、Cloudflare・GitHub Secrets へ反映

## なぜ OpenTofu を採用しているか

1. **State / Plan のクライアント側暗号化（`encryption` ブロック）**: API トークン値を IaC で管理するため、R2 上の state ファイルを PBKDF2 + AES-GCM で暗号化して保存（Terraform OSS は平文保存）。
2. **純粋な OSS ライセンス（MPL-2.0 / CNCF）**かつ Terraform HCL・プロバイダ（`cloudflare/cloudflare` v5、`integrations/github` v6）と完全互換。
3. **Cloudflare R2 ネイティブロック（`use_lockfile = true`）**: DynamoDB 不要で Cloudflare だけで完結。

## 責務分離（Wrangler との境界）

| 管理ツール | 対象リソース |
|---|---|
| **OpenTofu (`infra/`)** | D1 (`wisekai-stats`)・R2 (`jochovoice`, `wisekai-tfstate`)・Zone 設定・DNS レコード・CI/IaC 用 Cloudflare Account API Token・GitHub Actions Secrets |
| **Wrangler (`wrangler.jsonc` / `migrations/`)** | Worker コード＆Static Assets デプロイ・`wisekai.cc` Workers Custom Domain・プレビュー URL・D1 マイグレーション |

## GitHub Actions Secrets 一覧

| Secret 名 | 管理方法 | 用途 |
|---|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | OpenTofu 自動同期 | Workers / D1 デプロイ |
| `CLOUDFLARE_API_TOKEN` | OpenTofu 自動同期 (`wisekai-cc-github-actions-deploy`) | Workers / D1 デプロイ |
| `TOFU_CLOUDFLARE_API_TOKEN` | 初回手動登録（Cloudflare Dashboard で作成※） | GitHub Actions からの `tofu plan / apply` |
| `TOFU_R2_ACCESS_KEY_ID` / `TOFU_R2_SECRET_ACCESS_KEY` | 初回手動登録 (`wisekai-tfstate-r2`) | R2 state バックエンド接続 |
| `TOFU_STATE_PASSPHRASE` | 初回手動登録（パスワードマネージャーにも保管） | R2 state の暗号化・復号 |
| `TOFU_GITHUB_TOKEN` | 初回手動登録（Fine-grained PAT: `Secrets: Read & write` のみ） | OpenTofu から GitHub Secrets 同期 |

> ※ Cloudflare の仕様上、API 経由で作ったトークン（sub-token）には「他トークン管理権限（`Account API Tokens Write`）」を付与できないため、`TOFU_CLOUDFLARE_API_TOKEN` だけはダッシュボードから作成します。

## トークンのローテーション

- **デプロイ用トークン（`CLOUDFLARE_API_TOKEN`）のローテーション**: ローカルまたは一時手順で `tofu apply -replace="cloudflare_account_token.ci_deploy"` を実行すると Cloudflare 側の再発行と GitHub Secrets の上書きが同時に完了します。
- **`TOFU_GITHUB_TOKEN` の有効期限更新**: 新しい Fine-grained PAT（`aboutjobjust/wisekai.cc` の `Secrets: Read and write` のみ）を発行し、GitHub Actions Secrets の `TOFU_GITHUB_TOKEN` を上書きしてください。

## （任意）`r2.wisekai.cc` カスタムドメインの管理化

Cloudflare Provider v5 は既存の `cloudflare_r2_custom_domain` の `import` に未対応のため、初期値は `manage_r2_custom_domain = false`（無停止）にしています。管理下へ移したい場合は、アクセスが少ない時間帯にダッシュボードから `r2.wisekai.cc` の紐付けを解除し、`manage_r2_custom_domain` のデフォルトを `true` にして適用してください。
