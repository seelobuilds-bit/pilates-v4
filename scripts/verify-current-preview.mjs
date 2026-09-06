import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { buildStagingEnvironment } from "./select-staging-ci-env.mjs"

export function verifyCurrentPreview(env) {
  if (env.VERCEL_ENV !== "preview") return { applicable: false }
  buildStagingEnvironment({
    SUPABASE_STAGING_DATABASE_URL: env.DATABASE_URL,
    SUPABASE_STAGING_DIRECT_URL: env.DIRECT_URL,
    SUPABASE_STAGING_URL: env.SUPABASE_URL,
    SUPABASE_STAGING_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY,
  }, { allowDisabledStorage: true })
  if (env.CURRENT_QA_READ_ONLY !== "true") {
    throw new Error("Current QA requires read-only database transactions until separate database approval")
  }
  const disabled = ["INTERNAL_REBILLING_ENABLED", "INTERNAL_REBILLING_ALLOW_ALL_STUDIOS",
    "PAYMENT_PROVIDER_INFRASTRUCTURE_ENABLED", "PAYMENT_PROVIDER_CREDENTIAL_VAULT_ENABLED"]
  const absent = ["STRIPE_SECRET_KEY", "STRIPE_BACKUP_SECRET_KEY", "RESEND_API_KEY",
    "QSTASH_TOKEN", "SOCIAL_INSTAGRAM_CLIENT_SECRET", "SOCIAL_TRENDING_APIFY_TOKEN",
    "PAYMENT_LIVE_PROVIDER_ALLOWLIST", "INTERNAL_REBILLING_ALLOWED_STUDIOS"]
  if (disabled.some(key => env[key] !== "false") || absent.some(key => (env[key] || "").trim()) ||
      env.PAYMENT_PROVIDER_DEFAULT_ENVIRONMENT !== "SANDBOX" ||
      env.SOCIAL_MEDIA_MODE !== "SIMULATED_BETA" ||
      env.SOCIAL_INSTAGRAM_MESSAGES_ENABLED === "1") {
    throw new Error("Current preview external services must be disabled")
  }
  return { applicable: true, stagingScopeVerified: true, externalServicesDisabled: true,
    databaseReadOnlyRequired: true, storageDisabled: env.SUPABASE_SERVICE_ROLE_KEY === "" }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    console.log(JSON.stringify(verifyCurrentPreview(process.env)))
  } catch {
    console.error("Current preview safety check failed; verify staging credentials and disabled external services")
    process.exitCode = 1
  }
}
