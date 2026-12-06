# Dynamically look up Cloudflare Account API token permission group IDs by name
# so no opaque UUIDs need to be hardcoded.
data "cloudflare_account_api_token_permission_groups_list" "all" {
  account_id = var.cloudflare_account_id
  max_items  = 1000
}

locals {
  account_permission_groups = {
    for g in data.cloudflare_account_api_token_permission_groups_list.all.result :
    g.name => g.id
    if contains(g.scopes, "com.cloudflare.api.account")
  }

  zone_permission_groups = {
    for g in data.cloudflare_account_api_token_permission_groups_list.all.result :
    g.name => g.id
    if contains(g.scopes, "com.cloudflare.api.account.zone")
  }
}

# Scoped Cloudflare Account API Token used exclusively by GitHub Actions
# (.github/workflows/deploy.yml and .github/workflows/refresh-ranking.yml).
# Its value is synced automatically into GitHub Actions Secrets in github.tf.
resource "cloudflare_account_token" "ci_deploy" {
  account_id = var.cloudflare_account_id
  name       = "wisekai-cc-github-actions-deploy"

  policies = [
    {
      effect = "allow"
      permission_groups = [
        { id = local.account_permission_groups["Workers Scripts Write"] },
        { id = local.account_permission_groups["D1 Write"] },
        { id = local.account_permission_groups["Account Settings Read"] },
      ]
      resources = jsonencode({
        "com.cloudflare.api.account.${var.cloudflare_account_id}" = "*"
      })
    },
    {
      effect = "allow"
      permission_groups = [
        { id = local.zone_permission_groups["Workers Routes Write"] },
      ]
      resources = jsonencode({
        "com.cloudflare.api.account.zone.${data.cloudflare_zone.primary.id}" = "*"
      })
    },
  ]
}
