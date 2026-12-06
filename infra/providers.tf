# Reads CLOUDFLARE_API_TOKEN from the environment (admin/IaC token).
provider "cloudflare" {}

# Reads GITHUB_TOKEN from the environment (e.g. `export GITHUB_TOKEN="$(gh auth token)"`).
provider "github" {
  owner = var.github_owner
}
