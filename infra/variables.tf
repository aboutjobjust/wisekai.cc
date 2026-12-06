variable "cloudflare_account_id" {
  description = "Cloudflare Account ID owning wisekai.cc resources."
  type        = string
  default     = "95b9772998df5549f30b0600bccf8b5c"
}

variable "zone_name" {
  description = "Primary Cloudflare DNS zone name."
  type        = string
  default     = "wisekai.cc"
}

variable "github_owner" {
  description = "GitHub repository owner (user or organization)."
  type        = string
  default     = "aboutjobjust"
}

variable "github_repository" {
  description = "GitHub repository name for Actions secrets sync."
  type        = string
  default     = "wisekai.cc"
}

variable "state_passphrase" {
  description = "Passphrase for OpenTofu client-side state/plan encryption (min 16 chars). Pass via TF_VAR_state_passphrase."
  type        = string
  sensitive   = true

  validation {
    condition     = length(var.state_passphrase) >= 16
    error_message = "state_passphrase must be at least 16 characters long."
  }
}

variable "google_site_verification" {
  description = "Google Search Console TXT verification value for wisekai.cc."
  type        = string
  default     = "google-site-verification=3SBsI0FP_yHd0c0d9JPeE6Ov4GoNOWR0-HeCu9O-c8s"
}

variable "manage_r2_custom_domain" {
  description = "Set true to manage r2.wisekai.cc via OpenTofu. Cloudflare Provider v5 does not support importing pre-existing R2 custom domains yet, so enable after removing the dashboard-created binding during maintenance."
  type        = bool
  default     = false
}

variable "extra_dns_records" {
  description = "Optional additional DNS records to manage in wisekai.cc."
  type = map(object({
    name    = string
    type    = string
    content = string
    ttl     = optional(number, 1)
    proxied = optional(bool, false)
    comment = optional(string, "")
  }))
  default = {}
}
