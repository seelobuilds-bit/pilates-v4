import assert from "node:assert/strict"
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  parseStagingPreflightArguments,
  readStagingPreflightEnvironmentFile,
} from "../provider-payment-staging-preflight"
import { inspectProviderStagingPreflight } from "../../src/lib/payments/provider-staging-preflight"

const safeEnvironment = {
  VERCEL_ENV: "preview",
  VERCEL_TARGET_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "codex/provider-agnostic-payments",
  VERCEL_PROJECT_PRODUCTION_URL: "www.example.com",
  PAYMENT_PROVIDER_STAGING_BRANCH: "codex/provider-agnostic-payments",
  PAYMENT_PROVIDER_DEFAULT_ENVIRONMENT: "SANDBOX",
  PAYMENT_LIVE_PROVIDER_ALLOWLIST: "",
  PAYMENT_PROVIDER_HOSTED_ORIGINS_JSON: "{}",
  PAYMENT_CHECKOUT_BASE_URL: "https://payments-staging.example.com",
  PAYMENT_PROVIDER_WEBHOOK_BASE_URL: "https://payments-staging.example.com",
  DATABASE_URL: "postgresql://postgres.staging_ref:secret@pooler.example.com:5432/postgres?pgbouncer=true",
  DIRECT_URL: "postgresql://postgres:secret@db.staging_ref.supabase.co:5432/postgres",
  SUPABASE_STAGING_DATABASE_URL: "postgresql://postgres.staging_ref:different-secret@pooler.example.com:5432/postgres",
  SUPABASE_STAGING_DIRECT_URL: "postgresql://postgres:different-secret@db.staging_ref.supabase.co:5432/postgres",
  SUPABASE_PROD_DATABASE_URL: "postgresql://postgres.production_ref:secret@pooler.example.com:5432/postgres",
  SUPABASE_PROD_DIRECT_URL: "postgresql://postgres:secret@db.production_ref.supabase.co:5432/postgres",
  SUPABASE_URL: "https://staging_ref.supabase.co",
  NEXT_PUBLIC_SUPABASE_URL: "https://staging_ref.supabase.co",
  PAYMENT_CHECKOUT_ACCESS_SECRET: "c".repeat(32),
  PAYMENT_PROVIDER_CREDENTIAL_ENCRYPTION_KEYRING: JSON.stringify({
    activeKeyId: "staging_v1",
    keys: { staging_v1: Buffer.alloc(32, 7).toString("base64") },
  }),
  PROVIDER_SETUP_RECOVERY_MAX_CANONICAL_READS_PER_RUN: "3",
  PAYMENT_PROVIDER_INFRASTRUCTURE_ENABLED: "false",
  PAYMENT_PROVIDER_CREDENTIAL_VAULT_ENABLED: "false",
  PAYMENT_PROVIDER_SENSITIVE_SQL_LOGGING_REVIEWED: "false",
  INTERNAL_REBILLING_ENABLED: "false",
  INTERNAL_REBILLING_ALLOWED_STUDIOS: "",
  INTERNAL_REBILLING_ALLOW_ALL_STUDIOS: "false",
  INTERNAL_REBILLING_INITIAL_DUE_WINDOW_HOURS: "24",
  INTERNAL_REBILLING_MAX_PROVIDER_CALLS_PER_RUN: "5",
  INTERNAL_REBILLING_MAX_AMOUNT_MINOR: "25000",
  CRON_SECRET: "r".repeat(32),
  AUTOMATION_WORKER_SECRET: "a".repeat(32),
}

const safe = inspectProviderStagingPreflight(
  safeEnvironment,
  "codex/provider-agnostic-payments"
)
assert.equal(safe.passed, true)
assert.equal(safe.checks.every((item) => item.passed), true)

const safeSupabasePoolerEnvironment = {
  ...safeEnvironment,
  DATABASE_URL: "postgresql://postgres.staging_ref:secret@aws-1-eu-west-1.pooler.supabase.com:6543/postgres?pgbouncer=true",
  DIRECT_URL: "postgresql://postgres.staging_ref:secret@aws-1-eu-west-1.pooler.supabase.com:5432/postgres",
  SUPABASE_STAGING_DATABASE_URL: "postgresql://postgres.staging_ref:different-secret@aws-1-eu-west-1.pooler.supabase.com:6543/postgres?pgbouncer=true",
  SUPABASE_STAGING_DIRECT_URL: "postgresql://postgres.staging_ref:different-secret@aws-1-eu-west-1.pooler.supabase.com:5432/postgres",
}
const safeSupabasePooler = inspectProviderStagingPreflight(
  safeSupabasePoolerEnvironment,
  "codex/provider-agnostic-payments"
)
assert.equal(
  safeSupabasePooler.checks.find((item) => item.id === "staging-supabase-project")?.passed,
  true,
  "Supabase pooler URLs must resolve their project reference from the username"
)

const wrongSupabasePoolerProject = inspectProviderStagingPreflight({
  ...safeSupabasePoolerEnvironment,
  SUPABASE_STAGING_DIRECT_URL: "postgresql://postgres.production_ref:secret@aws-1-eu-west-1.pooler.supabase.com:5432/postgres",
}, "codex/provider-agnostic-payments")
assert.equal(
  wrongSupabasePoolerProject.checks.find((item) => item.id === "staging-supabase-project")?.passed,
  false,
  "a pooler URL for a different Supabase project must fail closed"
)

const unsafe = inspectProviderStagingPreflight({
  ...safeEnvironment,
  VERCEL_ENV: "production",
  VERCEL_TARGET_ENV: "production",
  PAYMENT_PROVIDER_DEFAULT_ENVIRONMENT: "LIVE",
  RYFT_SECRET_KEY: "retired-secret-must-not-be-printed",
  PAYMENT_LIVE_PROVIDER_ALLOWLIST: "stripe",
  PAYMENT_CHECKOUT_BASE_URL: "http://production.example.com?unsafe=true",
  PAYMENT_PROVIDER_WEBHOOK_BASE_URL: "https://other.example.com",
  PAYMENT_CHECKOUT_ACCESS_SECRET: "short",
  PAYMENT_PROVIDER_CREDENTIAL_ENCRYPTION_KEYRING: "not-json",
  PAYMENT_PROVIDER_INFRASTRUCTURE_ENABLED: "true",
  INTERNAL_REBILLING_ENABLED: "true",
  INTERNAL_REBILLING_ALLOW_ALL_STUDIOS: "true",
}, "main")
assert.equal(unsafe.passed, false)
for (const id of [
  "branch",
  "vercel-environment",
  "vercel-branch",
  "provider-environment",
  "retired-provider-environment",
  "live-allowlist",
  "checkout-url",
  "matching-origin",
  "checkout-access-secret",
  "credential-keyring",
  "provider-infrastructure-off",
  "rebilling-off",
]) {
  assert.equal(
    unsafe.checks.find((item) => item.id === id)?.passed,
    false,
    `${id} must fail closed`
  )
}

assert.equal(
  JSON.stringify(unsafe).includes("short"),
  false,
  "preflight output must never echo a secret value"
)
assert.equal(
  JSON.stringify(unsafe).includes("retired-secret-must-not-be-printed"),
  false,
  "retired provider credentials must never appear in preflight output"
)

const productionOrigin = inspectProviderStagingPreflight({
  ...safeEnvironment,
  PAYMENT_CHECKOUT_BASE_URL: "https://www.example.com",
  PAYMENT_PROVIDER_WEBHOOK_BASE_URL: "https://www.example.com",
}, "codex/provider-agnostic-payments")
assert.equal(
  productionOrigin.checks.find((item) => item.id === "not-production-origin")?.passed,
  false,
  "the known production hostname must never pass as a staging origin"
)

const ambiguousEnvironment = inspectProviderStagingPreflight({
  ...safeEnvironment,
  VERCEL_ENV: undefined,
  VERCEL_TARGET_ENV: undefined,
}, "codex/provider-agnostic-payments")
assert.equal(
  ambiguousEnvironment.checks.find((item) => item.id === "vercel-environment")?.passed,
  false,
  "missing Vercel environment metadata must fail closed"
)

for (const databaseOverride of [
  { DATABASE_URL: safeEnvironment.SUPABASE_PROD_DATABASE_URL },
  { DIRECT_URL: safeEnvironment.SUPABASE_PROD_DIRECT_URL },
  { SUPABASE_URL: "https://production_ref.supabase.co" },
  { NEXT_PUBLIC_SUPABASE_URL: "https://production_ref.supabase.co" },
]) {
  const wrongDatabase = inspectProviderStagingPreflight({
    ...safeEnvironment,
    ...databaseOverride,
  }, "codex/provider-agnostic-payments")
  assert.equal(
    wrongDatabase.passed,
    false,
    "production or mismatched database wiring must fail closed"
  )
}

for (const unsafeUrl of [
  "https://localhost",
  "https://127.0.0.1",
  "https://192.168.1.2",
  "https://payments-staging.example.com/path",
  "https://payments-staging.example.com:8443",
]) {
  const unsafeOrigin = inspectProviderStagingPreflight({
    ...safeEnvironment,
    PAYMENT_CHECKOUT_BASE_URL: unsafeUrl,
  }, "codex/provider-agnostic-payments")
  assert.equal(
    unsafeOrigin.checks.find((item) => item.id === "checkout-url")?.passed,
    false,
    `${unsafeUrl} must not pass as a public staging base URL`
  )
}

assert.equal(parseStagingPreflightArguments([]), null)
assert.equal(
  parseStagingPreflightArguments(["--env-file=/tmp/payment-preview.env"]),
  "/tmp/payment-preview.env"
)
assert.equal(
  parseStagingPreflightArguments(["--", "--env-file=/tmp/payment-preview.env"]),
  "/tmp/payment-preview.env"
)
assert.throws(() => parseStagingPreflightArguments(["--env-file", "/tmp/payment-preview.env"]))
assert.throws(() => parseStagingPreflightArguments(["--env-file=/tmp/a", "--extra"]))

const temporaryDirectory = mkdtempSync(join(tmpdir(), "payment-staging-preflight-"))
try {
  const environmentFile = join(temporaryDirectory, "preview.env")
  writeFileSync(
    environmentFile,
    Object.entries(safeEnvironment)
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
      .join("\n"),
    { mode: 0o600 }
  )
  chmodSync(environmentFile, 0o600)

  const loaded = readStagingPreflightEnvironmentFile(environmentFile, process.cwd())
  assert.equal(loaded.PAYMENT_PROVIDER_DEFAULT_ENVIRONMENT, "SANDBOX")
  assert.equal(loaded.VERCEL_GIT_COMMIT_REF, "codex/provider-agnostic-payments")
  assert.throws(() => readStagingPreflightEnvironmentFile("relative.env", process.cwd()))
  assert.throws(() => readStagingPreflightEnvironmentFile(join(process.cwd(), "package.json"), process.cwd()))

  chmodSync(environmentFile, 0o644)
  assert.throws(() => readStagingPreflightEnvironmentFile(environmentFile, process.cwd()))
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true })
}

console.log("provider payment staging preflight fails closed without exposing secrets")
