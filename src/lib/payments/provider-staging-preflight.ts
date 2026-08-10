import { parsePaymentCredentialEncryptionKeyring } from "./encrypted-credential-backend"

export type ProviderStagingPreflightCheck = Readonly<{
  id: string
  passed: boolean
  message: string
}>

function check(id: string, passed: boolean, message: string): ProviderStagingPreflightCheck {
  return Object.freeze({ id, passed, message })
}

function isStrongSecret(value: string | undefined) {
  return typeof value === "string" &&
    Buffer.byteLength(value, "utf8") >= 32 &&
    Buffer.byteLength(value, "utf8") <= 4096 &&
    !/[\u0000-\u001f\u007f]/.test(value)
}

function cleanHttpsUrl(value: string | undefined) {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !url.port &&
      url.pathname === "/" &&
      isPublicHostname(url.hostname)
      ? url
      : null
  } catch {
    return null
  }
}

function isPublicHostname(hostname: string) {
  const normalized = hostname.toLowerCase()
  if (!normalized.includes(".") ||
      normalized === "localhost" ||
      normalized.endsWith(".localhost") ||
      normalized.endsWith(".local") ||
      normalized.endsWith(".internal")) {
    return false
  }

  const ipv4 = normalized.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!ipv4) return true
  const octets = ipv4.slice(1).map(Number)
  if (octets.some((part) => part > 255)) return false
  return !(octets[0] === 10 ||
    octets[0] === 127 ||
    (octets[0] === 169 && octets[1] === 254) ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168))
}

function cleanHostname(value: string | undefined) {
  if (!value) return null
  try {
    const trimmed = value.trim()
    const url = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`)
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === "/"
      ? url.hostname.toLowerCase()
      : null
  } catch {
    return null
  }
}

function isEmptyJsonObject(value: string | undefined) {
  try {
    const parsed: unknown = JSON.parse(value || "")
    return Boolean(
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      Object.keys(parsed).length === 0
    )
  } catch {
    return false
  }
}

function validKeyring(value: string | undefined) {
  try {
    parsePaymentCredentialEncryptionKeyring(value)
    return true
  } catch {
    return false
  }
}

function databaseIdentity(value: string | undefined) {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") return null
    return JSON.stringify([
      url.protocol,
      url.hostname.toLowerCase(),
      url.port || "5432",
      decodeURIComponent(url.username),
      url.pathname,
    ])
  } catch {
    return null
  }
}

function supabaseProjectReference(value: string | undefined) {
  if (!value) return null
  try {
    const url = new URL(value)
    const labels = url.hostname.toLowerCase().split(".")
    if (labels.length >= 3 && labels.at(-2) === "supabase" && labels.at(-1) === "co") {
      return labels[0] === "db" ? labels[1] || null : labels[0] || null
    }

    // Supabase's transaction/session pooler hosts are regional rather than
    // project-specific. The project reference is carried in postgres.<ref>.
    if (url.hostname.toLowerCase().endsWith(".pooler.supabase.com")) {
      const usernameParts = decodeURIComponent(url.username).split(".")
      return usernameParts[0] === "postgres" && usernameParts.length === 2
        ? usernameParts[1] || null
        : null
    }

    return null
  } catch {
    return null
  }
}

function stagingDatabaseWiringIsSafe(
  environment: Readonly<Record<string, string | undefined>>
) {
  const applicationPooled = databaseIdentity(environment.DATABASE_URL)
  const applicationDirect = databaseIdentity(environment.DIRECT_URL)
  const stagingPooled = databaseIdentity(environment.SUPABASE_STAGING_DATABASE_URL)
  const stagingDirect = databaseIdentity(environment.SUPABASE_STAGING_DIRECT_URL)
  const productionPooled = databaseIdentity(environment.SUPABASE_PROD_DATABASE_URL)
  const productionDirect = databaseIdentity(environment.SUPABASE_PROD_DIRECT_URL)

  return Boolean(
    applicationPooled &&
    applicationDirect &&
    stagingPooled &&
    stagingDirect &&
    applicationPooled === stagingPooled &&
    applicationDirect === stagingDirect &&
    (!productionPooled || applicationPooled !== productionPooled) &&
    (!productionDirect || applicationDirect !== productionDirect)
  )
}

function stagingSupabaseProjectIsSafe(
  environment: Readonly<Record<string, string | undefined>>
) {
  const expected = supabaseProjectReference(environment.SUPABASE_STAGING_DIRECT_URL)
  const server = supabaseProjectReference(environment.SUPABASE_URL)
  const browserValue = environment.NEXT_PUBLIC_SUPABASE_URL
  const browser = browserValue ? supabaseProjectReference(browserValue) : expected
  return Boolean(expected && server === expected && browser === expected)
}

function retiredProviderEnvironmentIsEmpty(
  environment: Readonly<Record<string, string | undefined>>
) {
  const retiredProviderKey = /^(?:NEXT_PUBLIC_)?(?:RYFT|ADYEN|BRAINTREE|CHECKOUT(?:_COM)?|WORLDPAY)_/
  return Object.entries(environment).every(
    ([key, value]) => !retiredProviderKey.test(key) || !(value || "").trim()
  )
}

export function inspectProviderStagingPreflight(
  environment: Readonly<Record<string, string | undefined>>,
  branch: string
) {
  const checkoutUrl = cleanHttpsUrl(environment.PAYMENT_CHECKOUT_BASE_URL)
  const webhookUrl = cleanHttpsUrl(environment.PAYMENT_PROVIDER_WEBHOOK_BASE_URL)
  const productionHostname = cleanHostname(environment.VERCEL_PROJECT_PRODUCTION_URL)
  const checks: ProviderStagingPreflightCheck[] = [
    check(
      "branch",
      branch === "codex/provider-agnostic-payments",
      "The checkout must run from codex/provider-agnostic-payments."
    ),
    check(
      "vercel-environment",
      environment.VERCEL_ENV === "preview" && environment.VERCEL_TARGET_ENV === "preview",
      "VERCEL_ENV and VERCEL_TARGET_ENV must both be preview."
    ),
    check(
      "vercel-branch",
      environment.PAYMENT_PROVIDER_STAGING_BRANCH === branch,
      "The branch-scoped payment marker must belong to the checked-out feature branch."
    ),
    check(
      "provider-environment",
      environment.PAYMENT_PROVIDER_DEFAULT_ENVIRONMENT === "SANDBOX",
      "The default provider environment must be SANDBOX."
    ),
    check(
      "retired-provider-environment",
      retiredProviderEnvironmentIsEmpty(environment),
      "Credentials and client configuration for retired providers must be absent from this branch environment."
    ),
    check(
      "live-allowlist",
      !(environment.PAYMENT_LIVE_PROVIDER_ALLOWLIST || "").trim(),
      "The live-provider allowlist must be empty."
    ),
    check(
      "hosted-origins",
      isEmptyJsonObject(environment.PAYMENT_PROVIDER_HOSTED_ORIGINS_JSON),
      "The initial hosted-origin override must be an empty JSON object."
    ),
    check(
      "checkout-url",
      Boolean(checkoutUrl),
      "The checkout base URL must be a clean HTTPS staging URL."
    ),
    check(
      "webhook-url",
      Boolean(webhookUrl),
      "The webhook base URL must be a clean HTTPS staging URL."
    ),
    check(
      "matching-origin",
      Boolean(checkoutUrl && webhookUrl && checkoutUrl.origin === webhookUrl.origin),
      "Checkout and webhook URLs must use the same stable staging origin."
    ),
    check(
      "not-production-origin",
      Boolean(
        productionHostname &&
        checkoutUrl &&
        webhookUrl &&
        checkoutUrl.hostname.toLowerCase() !== productionHostname &&
        webhookUrl.hostname.toLowerCase() !== productionHostname
      ),
      "The staging checkout/webhook host must be known and different from Vercel's production host."
    ),
    check(
      "staging-database-wiring",
      stagingDatabaseWiringIsSafe(environment),
      "Application database URLs must resolve to the named staging connections, never the production connections."
    ),
    check(
      "staging-supabase-project",
      stagingSupabaseProjectIsSafe(environment),
      "Server and browser Supabase URLs must belong to the same named staging project."
    ),
    check(
      "checkout-access-secret",
      isStrongSecret(environment.PAYMENT_CHECKOUT_ACCESS_SECRET),
      "The checkout access secret must contain at least 32 safe bytes."
    ),
    check(
      "credential-keyring",
      validKeyring(environment.PAYMENT_PROVIDER_CREDENTIAL_ENCRYPTION_KEYRING),
      "The encrypted credential keyring must contain a valid active 32-byte key."
    ),
    check(
      "canonical-read-cap",
      environment.PROVIDER_SETUP_RECOVERY_MAX_CANONICAL_READS_PER_RUN === "3",
      "Setup recovery must be capped at three canonical provider reads per run."
    ),
    check(
      "provider-infrastructure-off",
      environment.PAYMENT_PROVIDER_INFRASTRUCTURE_ENABLED === "false",
      "Provider infrastructure must remain disabled before database verification."
    ),
    check(
      "credential-vault-off",
      environment.PAYMENT_PROVIDER_CREDENTIAL_VAULT_ENABLED === "false" &&
        environment.PAYMENT_PROVIDER_SENSITIVE_SQL_LOGGING_REVIEWED === "false",
      "The credential Vault and SQL-review gate must remain disabled before database verification."
    ),
    check(
      "rebilling-off",
      environment.INTERNAL_REBILLING_ENABLED === "false" &&
        environment.INTERNAL_REBILLING_ALLOW_ALL_STUDIOS === "false" &&
        !(environment.INTERNAL_REBILLING_ALLOWED_STUDIOS || "").trim(),
      "Recurring charging and both allowlists must remain disabled."
    ),
    check(
      "rebilling-caps",
      environment.INTERNAL_REBILLING_INITIAL_DUE_WINDOW_HOURS === "24" &&
        environment.INTERNAL_REBILLING_MAX_PROVIDER_CALLS_PER_RUN === "5" &&
        environment.INTERNAL_REBILLING_MAX_AMOUNT_MINOR === "25000",
      "The initial recurring-charge safety caps must match the staging runbook."
    ),
    check(
      "worker-secrets",
      isStrongSecret(environment.CRON_SECRET) &&
        isStrongSecret(environment.AUTOMATION_WORKER_SECRET),
      "Cron and automation worker secrets must each contain at least 32 safe bytes."
    ),
  ]

  return Object.freeze({
    passed: checks.every((item) => item.passed),
    checks: Object.freeze(checks),
  })
}
