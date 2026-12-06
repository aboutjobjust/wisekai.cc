output "cloudflare_zone_id" {
  description = "Cloudflare Zone ID for wisekai.cc."
  value       = data.cloudflare_zone.primary.id
}

output "d1_database_id" {
  description = "Cloudflare D1 database UUID (matches wrangler.jsonc)."
  value       = cloudflare_d1_database.stats.id
}

output "r2_voices_bucket" {
  description = "Cloudflare R2 bucket name for voice MP3 files."
  value       = cloudflare_r2_bucket.voices.name
}

output "r2_voices_domain" {
  description = "Custom domain serving the voices R2 bucket."
  value       = var.manage_r2_custom_domain ? cloudflare_r2_custom_domain.voices[0].domain : "r2.${var.zone_name}"
}

output "ci_deploy_token_id" {
  description = "Cloudflare Account API Token ID synced to GitHub Actions Secrets."
  value       = cloudflare_account_token.ci_deploy.id
}
