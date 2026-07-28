import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  FINAL_DELTA_GRANT_IDS,
  LEGACY_PENDING_CREDIT_PURCHASES,
  buildLegacyPendingCreditPurchasePlan,
  expectedLegacyProviderMetadata,
  parseArguments,
} from "../reconcile-reformed-riverflow-live-integrity"

const source = readFileSync(
  join(process.cwd(), "scripts/reconcile-reformed-riverflow-live-integrity.ts"),
  "utf8"
)

assert.throws(() => parseArguments([]), /explicit --target/)
assert.throws(
  () => parseArguments(["--target=production"]),
  /explicit --phase/
)
assert.deepEqual(
  parseArguments([
    "--target=production",
    "--phase=predeploy-marker",
  ]),
  {
    target: "production",
    phase: "predeploy-marker",
    apply: false,
    expectedCount: null,
    expectedSnapshot: null,
    confirmation: null,
  },
  "dry-run must be the default"
)
assert.throws(
  () => parseArguments([
    "--target=production",
    "--phase=postdeploy-repair",
    "--apply",
  ]),
  /expected-count/
)
assert.throws(
  () => parseArguments([
    "--target=production",
    "--phase=postdeploy-repair",
    "--apply",
    "--expected-count=21",
    `--expected-snapshot=${"a".repeat(64)}`,
  ]),
  /--confirm=APPLY_PRODUCTION_POSTDEPLOY_REPAIR_LIVE_INTEGRITY_V1/
)

assert.equal(FINAL_DELTA_GRANT_IDS.length, 11, "only the 11 active value-bearing imports are allowlisted")
const allowlistSource = source.slice(
  source.indexOf("export const FINAL_DELTA_GRANT_IDS"),
  source.indexOf("const FINAL_DELTA_SOURCE_FILE")
)
assert.doesNotMatch(allowlistSource, /grant_17db317278c4504cc96caa/)
assert.match(source, /Catriona Dowling \/ Carole O'Neill expiries/)
assert.match(source, /Stripe metadata explicitly sold one-day expiry/)

assert.match(source, /STRIPE_BACKUP_READ_KEY/)
assert.match(source, /must be the restricted read key/)
assert.doesNotMatch(source, /STRIPE_BACKUP_SECRET_KEY/)
assert.match(source, /paymentIntents\.retrieve/)
assert.match(source, /charges\.retrieve/)
assert.match(source, /refunds\.list/)
assert.doesNotMatch(source, /paymentIntents\.create|refunds\.create|charges\.create/)

assert.match(source, /--phase=predeploy-marker/)
assert.match(source, /write_zero_value_predeploy_resolution_marker/)
assert.match(source, /buildHistoricalBackupBookingResolutionPlan/)
assert.match(source, /Predeploy marker changed Hannah payment value\/state/)
assert.match(source, /manual grant gained commercial lineage/)
assert.equal(
  LEGACY_PENDING_CREDIT_PURCHASES.length,
  16,
  "the legacy exception must remain a finite 16-Payment allowlist"
)
assert.equal(
  new Set(LEGACY_PENDING_CREDIT_PURCHASES.map((row) => row.paymentId)).size,
  16,
  "legacy Payment IDs must be unique"
)
assert.equal(
  new Set(LEGACY_PENDING_CREDIT_PURCHASES.map((row) => row.paymentIntentId)).size,
  16,
  "legacy PaymentIntent IDs must be unique"
)
for (const row of LEGACY_PENDING_CREDIT_PURCHASES) {
  const plan = buildLegacyPendingCreditPurchasePlan(row)
  assert.equal(plan.paymentId, row.paymentId)
  assert.equal(plan.paymentIntentId, row.paymentIntentId)
  assert.equal(plan.accountScopeId, row.accountScopeId)
  assert.deepEqual(
    plan.exactProviderMetadata,
    expectedLegacyProviderMetadata(row)
  )
  assert.equal(
    Object.keys(plan.exactProviderMetadata).length,
    row.processor === "BACKUP" ? 20 : 19
  )
}
assert.match(source, /complete legacy provider metadata map changed/)
assert.match(source, /buildLegacyCreditPurchaseSettlementPlan/)
assert.match(source, /backfill_zero_value_legacy_credit_settlement_plan/)
assert.match(source, /legacy plan backfill changed value\/state/)
assert.match(source, /PaymentIntent status changed/)
assert.match(source, /provider received money/)
assert.match(source, /Refusing to apply:[\s\S]*contains blocked actions/)
assert.match(source, /metadata\.quantity === "1"/)
assert.doesNotMatch(source, /paymentIntents\.cancel|paymentIntents\.update|paymentIntents\.confirm/)

assert.match(source, /pg_try_advisory_xact_lock/)
assert.match(source, /isolationLevel: Prisma\.TransactionIsolationLevel\.Serializable/)
assert.match(source, /Payment -> Grant -> Client ->/)
assert.match(source, /locked re-read/)
assert.match(source, /fingerprint changed/)
assert.match(source, /Refusing to apply an empty repair/)

assert.match(source, /grantClientCredits\(tx/)
assert.match(source, /reverseClientCreditDebitForBooking\(tx/)
assert.match(source, /remaining 1 -> 2 -> 3/)
assert.match(source, /paymentId: null,[\s\S]*paidAmount: 0/)
assert.match(source, /one Stripe-paid seat retained/)
assert.doesNotMatch(source, /sendEmail|sendSms|sendPush|processPaymentRefund/)

console.log("Reformed/Riverflow live integrity reconciliation safety checks passed")
