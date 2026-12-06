# Declarative import blocks to safely adopt existing Cloudflare resources
# without recreating or losing data. Remove these blocks after the first
# successful `tofu apply` if desired.

import {
  to = cloudflare_d1_database.stats
  id = "95b9772998df5549f30b0600bccf8b5c/55de07f3-a814-4d20-9ca5-46a5854eeb6d"
}

import {
  to = cloudflare_r2_bucket.voices
  id = "95b9772998df5549f30b0600bccf8b5c/jochovoice/default"
}

import {
  to = cloudflare_r2_bucket.tfstate
  id = "95b9772998df5549f30b0600bccf8b5c/wisekai-tfstate/default"
}

import {
  to = cloudflare_dns_record.google_site_verification
  id = "230841f3ebd629056592b894f5c3599f/c37dcaade4b9d2541f84f1a2825426f8"
}
