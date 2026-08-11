import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const reportSource = readFileSync(join(root, "scripts/report-legacy-payment-operations.ts"), "utf8")
const migration = readFileSync(join(root, "prisma/sql/add_provider_agnostic_payments.sql"), "utf8")

assert.match(
  reportSource,
  /process\.env\.LEGACY_PAYMENT_OPERATION_REPORT_DATABASE_URL/,
  "legacy report must require a purpose-specific explicit database URL",
)
assert.doesNotMatch(
  reportSource,
  /process\.env\.(?:DATABASE_URL|DIRECT_URL)/,
  "legacy report must not silently fall back to ordinary application database URLs",
)
assert.match(
  reportSource,
  /SET TRANSACTION READ ONLY/,
  "the database must enforce a read-only report transaction",
)
assert.match(
  reportSource,
  /RepeatableRead/,
  "classification should use one repeatable snapshot",
)
assert.doesNotMatch(
  reportSource,
  /\.(?:create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(/,
  "report source must not contain Prisma mutation calls",
)
assert.doesNotMatch(
  reportSource,
  /(?:INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|TRUNCATE|ALTER\s+TABLE|CREATE\s+TABLE)/i,
  "report source must not contain mutating SQL",
)
assert.match(reportSource, /countsBySafeDimension/, "report should classify safe provider/type/status aggregates")
assert.match(reportSource, /nonNullLinkCounts/, "report should count linkage without exposing identifiers")
assert.match(reportSource, /missingCanonicalColumns/, "report should explain incompatible legacy shape")
assert.match(reportSource, /migrationBlocked/, "report should explicitly block incompatible migration")
assert.match(reportSource, /process\.exitCode = 2/, "incompatible legacy rows should produce a blocking exit code")
assert.match(
  reportSource,
  /No row identifiers, provider resource IDs, request\/response metadata, credential references, error text, or idempotency values are emitted/,
  "report should state its redaction boundary",
)

const preflightAt = migration.indexOf("Provider-payment foundation blocked")
const firstCreateTypeAt = migration.indexOf('CREATE TYPE "PaymentProvider"')
const firstAlterTypeAt = migration.indexOf('ALTER TYPE "PaymentOrigin"')
assert.ok(
  preflightAt >= 0 && preflightAt < firstAlterTypeAt && preflightAt < firstCreateTypeAt,
  "legacy compatibility preflight must run before any foundation DDL",
)
assert.match(migration, /legacy PaymentOperation rows=%s/, "migration failure should report only the legacy row count")
assert.match(migration, /ERRCODE = '55000'/, "legacy incompatibility should use an explicit object-state error")
assert.match(migration, /No provider\/account default is safe/, "migration hint must prohibit guessed provider mapping")

console.log("legacy PaymentOperation report/preflight safety logic passed")
