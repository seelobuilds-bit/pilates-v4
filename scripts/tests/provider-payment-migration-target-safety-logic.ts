import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  PROVIDER_PAYMENT_MIGRATION_DATABASE_PREFIX,
  requireProviderPaymentMigrationTarget,
  safeProviderPaymentMigrationTargetLabel,
} from "../lib/provider-payment-migration-target"

function rejects(
  environment: Readonly<Record<string, string | undefined>>,
  pattern: RegExp
) {
  assert.throws(() => requireProviderPaymentMigrationTarget(environment), pattern)
}

rejects({}, /PAYMENT_MIGRATION_TEST_DATABASE_URL is required/)
rejects(
  { PAYMENT_MIGRATION_TEST_DATABASE_URL: "postgresql://postgres@staging.example.com:5432/current_provider_payment_migration_test_bad" },
  /loopback-only/
)
rejects(
  { PAYMENT_MIGRATION_TEST_DATABASE_URL: "postgresql://postgres@localhost.evil:5432/current_provider_payment_migration_test_bad" },
  /loopback-only/
)
rejects(
  { PAYMENT_MIGRATION_TEST_DATABASE_URL: "postgresql://postgres@127.0.0.1.evil:5432/current_provider_payment_migration_test_bad" },
  /loopback-only/
)
rejects(
  { PAYMENT_MIGRATION_TEST_DATABASE_URL: "postgresql://postgres@127.0.0.1:5432/postgres" },
  new RegExp(PROVIDER_PAYMENT_MIGRATION_DATABASE_PREFIX)
)
rejects(
  { PAYMENT_MIGRATION_TEST_DATABASE_URL: "postgresql://postgres@127.0.0.1/current_provider_payment_migration_test_no_port" },
  /explicit local port/
)
rejects(
  { PAYMENT_MIGRATION_TEST_DATABASE_URL: "postgresql://127.0.0.1:55441/current_provider_payment_migration_test_no_user" },
  /explicit local database user/
)
rejects(
  { PAYMENT_MIGRATION_TEST_DATABASE_URL: "postgresql://postgres@127.0.0.1:55441/current_provider_payment_migration_test_query?host=staging.example.com" },
  /must not contain query parameters/
)

const raw =
  "postgresql://postgres:local-only@127.0.0.1:55441/current_provider_payment_migration_test_fresh"
const target = requireProviderPaymentMigrationTarget({
  DATABASE_URL: "postgresql://remote.invalid/application",
  DIRECT_URL: "postgresql://remote.invalid/direct",
  SQL_RLS_DATABASE_URL: "postgresql://remote.invalid/rls",
  PGSERVICE: "remote-service",
  SUPABASE_STAGING_DIRECT_URL: "postgresql://remote.invalid/staging",
  SUPABASE_PROD_DIRECT_URL: "postgresql://remote.invalid/production",
  SHADOW_DATABASE_URL: "postgresql://remote.invalid/shadow",
  PAYMENT_MIGRATION_TEST_DATABASE_URL: raw,
})
assert.equal(target.databaseName, "current_provider_payment_migration_test_fresh")
assert.equal(target.hostname, "127.0.0.1")
assert.equal(target.port, "55441")
assert.equal(target.childEnvironment.DATABASE_URL, raw)
assert.equal(target.childEnvironment.DIRECT_URL, raw)
assert.equal(target.childEnvironment.SQL_RLS_DATABASE_URL, raw)
assert.equal(target.childEnvironment.PAYMENT_MIGRATION_TEST_DATABASE_URL, raw)
assert.equal(target.childEnvironment.PGHOST, "127.0.0.1")
assert.equal(target.childEnvironment.PGDATABASE, target.databaseName)
assert.equal(target.childEnvironment.PGSERVICE, undefined)
assert.equal(target.childEnvironment.SUPABASE_STAGING_DIRECT_URL, undefined)
assert.equal(target.childEnvironment.SUPABASE_PROD_DIRECT_URL, undefined)
assert.equal(target.childEnvironment.SHADOW_DATABASE_URL, undefined)
assert.equal(
  safeProviderPaymentMigrationTargetLabel(target),
  "current_provider_payment_migration_test_fresh@127.0.0.1:55441"
)
assert.doesNotMatch(safeProviderPaymentMigrationTargetLabel(target), /postgres|local-only/)

const remoteWithSensitiveText =
  "postgresql://sentinel-user:sentinel-password@staging.example.com:5432/current_provider_payment_migration_test_bad"
assert.throws(
  () => requireProviderPaymentMigrationTarget({
    PAYMENT_MIGRATION_TEST_DATABASE_URL: remoteWithSensitiveText,
  }),
  (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    assert.doesNotMatch(message, /sentinel-user|sentinel-password|staging\.example\.com/)
    return /loopback-only/.test(message)
  }
)

const ipv6 = requireProviderPaymentMigrationTarget({
  PAYMENT_MIGRATION_TEST_DATABASE_URL:
    "postgresql://postgres@[::1]:55441/current_provider_payment_migration_test_ipv6",
})
assert.equal(ipv6.hostname, "::1")

const runner = readFileSync(
  join(process.cwd(), "scripts/run-provider-payment-migration-local.ts"),
  "utf8"
)
assert.match(runner, /PAYMENT_MIGRATION_TEST_CONFIRM/)
assert.match(runner, /PAYMENT_MIGRATION_BASELINE_SCHEMA/)
assert.match(runner, /--accept-data-loss/)
assert.match(runner, /migrationApplications: 2/)
assert.match(runner, /\('PaymentDispute'\)/)
assert.match(runner, /providerTableState !== "13\|13\|0"/)
assert.match(runner, /PAYMENT_MIGRATION_TEST_DATABASE_URL/)
assert.match(runner, /shell: false/g)
assert.match(runner, /pinnedSchema/)
assert.doesNotMatch(runner, /--(?:from|to)-url|--url/)
assert.doesNotMatch(runner, /process\.env\.(?:DATABASE_URL|DIRECT_URL)/)
assert.doesNotMatch(runner, /dotenv|\.env\.local/)
assert.ok(
  runner.indexOf("const target = requireProviderPaymentMigrationTarget()") <
    runner.indexOf("spawnSync(command"),
  "the dedicated target guard must execute before the first child process can spawn"
)

const verifier = readFileSync(
  join(process.cwd(), "scripts/verify-sql-rls-readiness.ts"),
  "utf8"
)
assert.match(verifier, /PAYMENT_PROVIDER_MIGRATION_TEST_RUNTIME/)
assert.match(verifier, /requireProviderPaymentMigrationTarget/)

console.log("provider payment migration target safety logic passed")
