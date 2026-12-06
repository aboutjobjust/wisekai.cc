# Cloudflare D1 database for anonymous voice play & favorite aggregation.
# Schema migrations live in ../migrations/ and are applied by Wrangler.
resource "cloudflare_d1_database" "stats" {
  account_id            = var.cloudflare_account_id
  name                  = "wisekai-stats"
  primary_location_hint = "apac"

  lifecycle {
    prevent_destroy = true
    # Cloudflare API does not return primary_location_hint after creation.
    ignore_changes = [primary_location_hint]
  }
}

# Cloudflare R2 bucket storing voice MP3 clips served at https://r2.wisekai.cc.
resource "cloudflare_r2_bucket" "voices" {
  account_id    = var.cloudflare_account_id
  name          = "jochovoice"
  location      = "apac"
  storage_class = "Standard"
  jurisdiction  = "default"

  lifecycle {
    prevent_destroy = true
  }
}

# Public custom domain mapping https://r2.wisekai.cc -> jochovoice R2 bucket.
# Cloudflare manages the underlying DNS record automatically.
# Note: Cloudflare Provider v5 does not yet implement `import` for this resource;
# set `manage_r2_custom_domain = true` after removing the existing dashboard binding.
resource "cloudflare_r2_custom_domain" "voices" {
  count = var.manage_r2_custom_domain ? 1 : 0

  account_id  = var.cloudflare_account_id
  bucket_name = cloudflare_r2_bucket.voices.name
  domain      = "r2.${var.zone_name}"
  zone_id     = data.cloudflare_zone.primary.id
  enabled     = true
  min_tls     = "1.2"
}

# Dedicated Cloudflare R2 bucket storing encrypted OpenTofu remote state.
resource "cloudflare_r2_bucket" "tfstate" {
  account_id    = var.cloudflare_account_id
  name          = "wisekai-tfstate"
  location      = "apac"
  storage_class = "Standard"
  jurisdiction  = "default"

  lifecycle {
    prevent_destroy = true
  }
}
