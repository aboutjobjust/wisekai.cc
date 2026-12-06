# Automatically keep GitHub Actions Secrets synchronized with the OpenTofu-managed
# Cloudflare Account ID and scoped deploy API token.
resource "github_actions_secret" "cloudflare_account_id" {
  repository      = var.github_repository
  secret_name     = "CLOUDFLARE_ACCOUNT_ID"
  plaintext_value = var.cloudflare_account_id
}

resource "github_actions_secret" "cloudflare_api_token" {
  repository      = var.github_repository
  secret_name     = "CLOUDFLARE_API_TOKEN"
  plaintext_value = cloudflare_account_token.ci_deploy.value
}
