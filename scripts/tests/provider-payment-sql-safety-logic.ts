import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const sql = readFileSync(join(root, "prisma/sql/add_provider_agnostic_payments.sql"), "utf8")
const verifier = readFileSync(join(root, "scripts/verify-sql-rls-readiness.ts"), "utf8")

const newTables = [
  "PaymentProviderAccount",
  "PaymentProviderCredentialVersion",
  "PaymentProviderAccountCapability",
  "PaymentRoute",
  "ProviderCustomer",
  "ProviderPaymentMethod",
  "StoredPaymentMandate",
  "ProviderBillingAgreement",
  "PaymentOperation",
  "PaymentOperationAttempt",
  "PaymentDispute",
  "ProviderWebhookEndpoint",
  "ProviderWebhookEvent",
] as const

assert.match(sql, /SET lock_timeout = '3s';/, "migration should fail quickly on lock contention")

const executableSource = sql.replace(/^\s*--.*$/gm, "")
assert.doesNotMatch(
  executableSource,
  /^\s*(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|COPY|TRUNCATE)\b/gim,
  "foundation migration must not backfill, delete, or otherwise mutate payment data",
)

const indexStatements = sql.match(/^CREATE (?:UNIQUE )?INDEX[\s\S]*?;/gm) || []
assert.ok(indexStatements.length >= 40, "expected the provider foundation index set")
for (const statement of indexStatements) {
  assert.match(statement, / INDEX CONCURRENTLY IF NOT EXISTS /, "every standalone index should be concurrent and idempotent")
  const indexName = statement.match(/INDEX CONCURRENTLY IF NOT EXISTS "([^"]+)"/)?.[1]
  assert.ok(indexName && Buffer.byteLength(indexName) <= 63, "index names must fit PostgreSQL without silent truncation")
}

const firstIndexStatement = indexStatements[0]
const lastIndexStatement = indexStatements[indexStatements.length - 1]
assert.ok(firstIndexStatement && lastIndexStatement, "expected concurrent index statements")
const firstIndex = sql.indexOf(firstIndexStatement)
const lastIndexEnd = sql.lastIndexOf(lastIndexStatement) + lastIndexStatement.length
assert.ok(firstIndex > sql.indexOf("COMMIT;"), "concurrent indexes must follow the initial transaction")
assert.doesNotMatch(
  sql.slice(firstIndex, lastIndexEnd),
  /^\s*(?:BEGIN|COMMIT);\s*$/gm,
  "concurrent indexes must remain outside transactions",
)

const requiredConstraintMarkers = [
  "Payment_amountMinor_check",
  "Payment_provider_currency_check",
  "PaymentRefund_provider_money_check",
  "PaymentRoute_scope_check",
  "ProviderBillingAgreement_one_parent_check",
  "PaymentProviderCredentialVersion_shape_check",
  "ProviderPaymentMethod_shape_check",
  "StoredPaymentMandate_consent_check",
  "PaymentOperation_request_check",
  "PaymentOperationAttempt_attemptNumber_check",
  "PaymentDispute_shape_check",
  "ProviderWebhookEvent_shape_check",
]
for (const marker of requiredConstraintMarkers) {
  assert.match(sql, new RegExp(`ADD CONSTRAINT "${marker}"`), `SQL should create ${marker}`)
  assert.match(sql, new RegExp(`VALIDATE CONSTRAINT "${marker}"`), `SQL should validate ${marker}`)
}

assert.match(sql, /"amountMinor" IS NULL OR "amountMinor" >= 0/, "minor-unit amounts must be nonnegative")
assert.match(sql, /"currency" ~ '\^\[a-z\]\{3\}\$'/, "currencies must use lowercase ISO 4217 codes")
assert.match(sql, /"locationScopeKey" = 'STUDIO_DEFAULT'/, "studio-wide routes need the explicit default scope")
assert.match(sql, /"locationScopeKey" = 'location:' \|\| "locationId"/, "location routes must match their exact location id")
assert.match(sql, /num_nonnulls\("clientBookingPlanId", "vaultSubscriberId", "vaultBundleSubscriptionId"\) = 1/, "billing agreements need exactly one parent")
assert.match(sql, /"requestFingerprint" ~ '\^\[a-f0-9\]\{64\}\$'/, "operation fingerprints must be SHA-256 hex")
assert.match(sql, /"attemptCount" >= 0/, "operation and webhook attempt counters must be nonnegative")
assert.match(sql, /"attemptNumber" > 0/, "operation attempts must be positive")
assert.match(
  sql,
  /PaymentRefund_lifecycle_check[\s\S]*providerAccountId[\s\S]*providerRefundId/,
  "provider-neutral refund lifecycle rows must use their provider refund reference"
)
assert.match(sql, /"status" = 'REVOKED' AND "revokedAt" IS NOT NULL/, "revoked credentials need an audit timestamp")
assert.match(
  sql,
  /"status" IN \('WON', 'LOST', 'CANCELED'\) AND "closedAt" IS NOT NULL/,
  "only exact terminal dispute states may carry a closed timestamp",
)
assert.match(
  sql,
  /"status" NOT IN \('WON', 'LOST', 'CANCELED'\)[\s\S]*AND "closedAt" IS NULL/,
  "unknown and nonterminal disputes must remain open",
)

const activeIndexMarkers = [
  "PaymentRoute_one_active_exact_scope_key",
  "ProviderBillingAgreement_clientBookingPlan_one_active_key",
  "ProviderBillingAgreement_vaultSubscriber_one_active_key",
  "ProviderBillingAgreement_vaultBundleSubscription_one_active_key",
]
for (const marker of activeIndexMarkers) {
  const statement = indexStatements.find((candidate) => candidate.includes(`"${marker}"`))
  assert.ok(statement, `${marker} should exist`)
  assert.match(statement, /^CREATE UNIQUE INDEX CONCURRENTLY/, `${marker} must be enforced uniquely without blocking writes`)
  assert.match(statement, /WHERE "status" = 'ACTIVE'/, `${marker} must apply only to active records`)
}

const studioOperationIndex = indexStatements.find((candidate) =>
  candidate.includes('"PaymentOperation_studioId_operationKey_key"')
)

const disputeIdentityIndex = indexStatements.find((candidate) =>
  candidate.includes('"PaymentDispute_providerAccountId_providerDisputeId_key"')
)
assert.ok(disputeIdentityIndex, "provider disputes need account-scoped identity")
assert.match(
  disputeIdentityIndex,
  /^CREATE UNIQUE INDEX CONCURRENTLY/,
  "provider dispute identity must be race-safe",
)
assert.match(
  disputeIdentityIndex,
  /\("providerAccountId", "providerDisputeId"\)/,
  "the same provider dispute id may exist only once per merchant account",
)
assert.ok(studioOperationIndex, "studio-wide payment operation uniqueness should exist")
assert.match(
  studioOperationIndex,
  /^CREATE UNIQUE INDEX CONCURRENTLY/,
  "studio-wide operation uniqueness must be race-safe"
)
assert.match(
  studioOperationIndex,
  /\("studioId", "operationKey"\)/,
  "operation replay identity must survive a provider-account route switch"
)

const addedConstraintNames = [...sql.matchAll(/ADD CONSTRAINT "([^"]+)"/g)].map((match) => match[1])
assert.ok(addedConstraintNames.length > 40, "expected provider checks and restrictive foreign keys")
for (const constraintName of addedConstraintNames) {
  assert.ok(Buffer.byteLength(constraintName) <= 63, `${constraintName} must fit PostgreSQL without silent truncation`)
  assert.match(sql, new RegExp(`VALIDATE CONSTRAINT "${constraintName}"`), `${constraintName} should be validated after its NOT VALID creation`)
}

const foreignKeys = sql.match(/FOREIGN KEY \([^)]+\)[\s\S]*?NOT VALID;/g) || []
assert.ok(foreignKeys.length > 35, "expected restrictive provider foreign keys")
for (const foreignKey of foreignKeys) {
  assert.match(foreignKey, /ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;/, "provider history must not cascade or null out")
}
assert.doesNotMatch(sql, /FOREIGN KEY[\s\S]*?ON DELETE (?:CASCADE|SET NULL)/, "provider relationships must use restrictive deletion")

for (const table of newTables) {
  assert.match(sql, new RegExp(`ALTER TABLE public\\."${table}" ENABLE ROW LEVEL SECURITY;`), `${table} must enable RLS`)
  assert.match(
    sql,
    new RegExp(`REVOKE ALL PRIVILEGES ON TABLE public\\."${table}" FROM anon, authenticated, service_role;`),
    `${table} must revoke browser and Supabase service-role grants`
  )
  assert.match(verifier, new RegExp(`"${table}"`), `${table} should be included in SQL/RLS readiness checks`)
}
const flaggedGrantTables = verifier.slice(
  verifier.indexOf("const flaggedGrantTables = ["),
  verifier.indexOf("]", verifier.indexOf("const flaggedGrantTables = [")) + 1,
)
for (const table of newTables) {
  assert.match(
    flaggedGrantTables,
    new RegExp(`"${table}"`),
    `${table} must be checked for unintended public grants`,
  )
}

const readinessMarkers = [
  "prisma/sql/add_provider_agnostic_payments.sql",
  "PaymentRoute_scope_check",
  "ProviderBillingAgreement_one_parent_check",
  "PaymentOperation_request_check",
  "PaymentRoute_one_active_exact_scope_key",
  "ProviderWebhookEvent_endpointId_providerEventId_key",
  "PaymentOperation_studioId_operationKey_key",
]
for (const marker of readinessMarkers) {
  assert.match(verifier, new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `readiness verifier should probe ${marker}`)
}

console.log("provider payment SQL safety/readiness source logic passed")
