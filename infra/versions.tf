terraform {
  required_version = ">= 1.10.0"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
    github = {
      source  = "integrations/github"
      version = "~> 6.0"
    }
  }

  # Remote state stored in Cloudflare R2 (S3-compatible API) with native lockfile.
  # Supply R2 S3 credentials via AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY
  # or `tofu init -backend-config=r2.tfbackend`.
  backend "s3" {
    bucket = "wisekai-tfstate"
    key    = "wisekai-cc/terraform.tfstate"
    region = "auto"

    endpoints = {
      s3 = "https://95b9772998df5549f30b0600bccf8b5c.r2.cloudflarestorage.com"
    }

    use_lockfile                = true
    use_path_style              = true
    skip_credentials_validation = true
    skip_metadata_api_check     = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_s3_checksum            = true
  }

  # OpenTofu client-side state & plan encryption (keeps Cloudflare API token secret
  # encrypted at rest in R2). Pass via TF_VAR_state_passphrase (>= 16 chars).
  encryption {
    key_provider "pbkdf2" "state" {
      passphrase = var.state_passphrase
    }

    method "aes_gcm" "state_encryption" {
      keys = key_provider.pbkdf2.state
    }

    state {
      method   = method.aes_gcm.state_encryption
      enforced = true
    }

    plan {
      method   = method.aes_gcm.state_encryption
      enforced = true
    }
  }
}
