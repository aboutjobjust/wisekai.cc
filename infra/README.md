# wisekai.cc Infrastructure (OpenTofu)

`wisekai.cc` の永続インフラ・DNS/Zone 設定・CI デプロイ用トークン・GitHub Actions Secrets を **OpenTofu** で宣言的に管理するディレクトリです。

## なぜ OpenTofu を採用しているか

1. **State / Plan のクライアント側暗号化（`encryption` ブロック）**: CI 用 Cloudflare API トークンを IaC で管理するため、R2 上の state ファイルを PBKDF2 + AES-GCM で暗号化して保存できる（Terraform OSS は平文保存）。
2. **純粋な OSS ライセンス（MPL-2.0 / CNCF）**かつ Terraform HCL・プロバイダ（`cloudflare/cloudflare` v5、`integrations/github` v6）と完全互換。
3. **Cloudflare R2 ネイティブロック（`use_lockfile = true`）**: DynamoDB 不要で Cloudflare だけで完結。

## 責務分離（Wrangler との境界）

| 管理ツール | 対象リソース |
|---|---|
| **OpenTofu (`infra/`)** | D1 (`wisekai-stats`)・R2 (`jochovoice`, `wisekai-tfstate`)・Zone 設定・DNS レコード・CI 用 Cloudflare API Token・GitHub Actions Secrets |
| **Wrangler (`wrangler.jsonc` / `migrations/`)** | Worker コード＆Static Assets デプロイ・`wisekai.cc` Workers Custom Domain・プレビュー URL・D1 マイグレーション |

---

## 初回セットアップ手順

### 1. 必要な認証情報を準備

1. **Cloudflare R2 S3 API トークン（state バックエンド用）**
   - Cloudflare Dashboard → R2 → **Manage R2 API Tokens** → `wisekai-tfstate` バケットのみに対する Object Read & Write トークンを作成し、`Access Key ID` / `Secret Access Key` を控える。
2. **Cloudflare IaC 管理用 API トークン（`CLOUDFLARE_API_TOKEN`）**
   - Cloudflare Dashboard → My Profile → **API Tokens** → 以下の権限を持つトークンを作成：
     - Account: `Account API Tokens:Edit`, `D1:Edit`, `Workers R2 Storage:Edit`, `Account Settings:Read`
     - Zone (`wisekai.cc`): `Zone:Read`, `Zone Settings:Edit`, `DNS:Edit`
3. **State 暗号化パスフレーズ（`TF_VAR_state_passphrase`）**
   - 16 文字以上の任意のパスフレーズ（パスワードマネージャーに必ず保管してください。紛失すると R2 上の state を復号できません）。
4. **GitHub トークン（`GITHUB_TOKEN`）**
   - ローカルの `gh` CLI がログイン済みなら `export GITHUB_TOKEN="$(gh auth token)"` で OK（Secrets 書き込み権限付き）。

### 2. R2 バックエンド初期化

`infra/r2.tfbackend`（`.gitignore` 済み）を作成するか、環境変数 `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` を設定します：

```hcl
# infra/r2.tfbackend (gitignored)
access_key = "<R2_ACCESS_KEY_ID>"
secret_key = "<R2_SECRET_ACCESS_KEY>"
```

```bash
cd infra
export CLOUDFLARE_API_TOKEN="<ADMIN_CF_API_TOKEN>"
export GITHUB_TOKEN="$(gh auth token)"
export TF_VAR_state_passphrase="<YOUR_16+_CHAR_PASSPHRASE>"

tofu init -backend-config=r2.tfbackend
```

### 3. Plan & Apply

既存リソース（`wisekai-stats` D1・`jochovoice` / `wisekai-tfstate` R2・Google Search Console TXT レコード）はすでに R2 上の暗号化 state へ import 済みです。以降は以下で差分確認・適用できます：

```bash
tofu plan
tofu apply
```

### 4. （任意）`r2.wisekai.cc` カスタムドメインの管理化

Cloudflare Provider v5 は既存の `cloudflare_r2_custom_domain` の `import` に未対応のため、初回は `manage_r2_custom_domain = false`（無停止）にしています。  
管理下へ移したい場合は、アクセスが少ない時間帯にダッシュボードから `r2.wisekai.cc` の紐付けを解除し、`infra/terraform.auto.tfvars`（または `-var="manage_r2_custom_domain=true"`）で `tofu apply` を実行してください。

---

## CI トークンのローテーション手順

```bash
cd infra
tofu apply -replace="cloudflare_account_token.ci_deploy"
```

Cloudflare 側のトークン再発行と GitHub Actions Secrets の上書きが 1 コマンドで完了します。
