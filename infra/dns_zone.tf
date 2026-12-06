data "cloudflare_zone" "primary" {
  filter = {
    name = var.zone_name
    account = {
      id = var.cloudflare_account_id
    }
  }
}

# Note on Worker & R2 DNS records:
# - Apex `wisekai.cc` A/AAAA records are managed automatically by Cloudflare Workers
#   Custom Domain (`wrangler.jsonc` routes).
# - `r2.wisekai.cc` is managed automatically by `cloudflare_r2_custom_domain.voices`.
# Do NOT define duplicate `cloudflare_dns_record` blocks for those hostnames.

# Google Search Console domain ownership verification TXT record.
resource "cloudflare_dns_record" "google_site_verification" {
  zone_id = data.cloudflare_zone.primary.id
  name    = var.zone_name
  type    = "TXT"
  content = "\"${var.google_site_verification}\""
  ttl     = 1
  comment = "Google Search Console verification"
}

# Optional extra DNS records declared via var.extra_dns_records.
resource "cloudflare_dns_record" "extra" {
  for_each = var.extra_dns_records

  zone_id = data.cloudflare_zone.primary.id
  name    = each.value.name
  type    = each.value.type
  content = each.value.content
  ttl     = each.value.ttl
  proxied = each.value.proxied
  comment = each.value.comment != "" ? each.value.comment : null
}

locals {
  zone_settings = {
    always_use_https         = "on"
    automatic_https_rewrites = "on"
    brotli                   = "on"
    http3                    = "on"
    min_tls_version          = "1.2"
    ssl                      = "strict"
    tls_1_3                  = "on"
  }
}

resource "cloudflare_zone_setting" "settings" {
  for_each = local.zone_settings

  zone_id    = data.cloudflare_zone.primary.id
  setting_id = each.key
  value      = each.value
}
