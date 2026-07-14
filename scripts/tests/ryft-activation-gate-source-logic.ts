import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const accountService = readFileSync(join(root, "src/lib/ryft-account-service.ts"), "utf8")
const readiness = readFileSync(join(root, "src/lib/ryft-migration-readiness.ts"), "utf8")
const readinessCommand = readFileSync(join(root, "scripts/ryft-migration-readiness.ts"), "utf8")

const activationStart = accountService.indexOf("export async function activateStudioRyftProvider")
assert.notEqual(activationStart, -1, "Ryft activation entry point should exist")
const activation = accountService.slice(activationStart)
const assertionPosition = activation.indexOf("assertRyftMigrationReady(snapshot)")
const studioUpdatePosition = activation.indexOf("tx.studio.update")
assert.ok(assertionPosition >= 0, "Activation should enforce the centralized readiness assessment")
assert.ok(
  studioUpdatePosition > assertionPosition,
  "Studio provider routing must only change after every readiness blocker passes"
)
assert.match(
  activation,
  /pg_advisory_xact_lock[\s\S]*::text AS "lock"/,
  "Activation assessment and Studio update should share the serialized routing transaction"
)
assert.match(
  activation,
  /paymentAccounts[\s\S]*syncRyftAccount/,
  "Activation should refresh provisioned account capability state before assessment"
)

assert.match(
  accountService,
  /input\.locationId && input\.isDefault[\s\S]*location-assigned account cannot be the default/,
  "Provisioning should reject a location-scoped default"
)
assert.match(
  accountService,
  /const makeDefault =[\s\S]*input\.locationId === null/,
  "A location-assigned first account must not be auto-promoted to global default"
)
assert.match(
  accountService,
  /if \(locationId && isDefault\)[\s\S]*default Ryft account must be global/,
  "Routing updates should preserve global-default isolation"
)

for (const requiredReadinessSignal of [
  "NEXT_PUBLIC_RYFT_ENVIRONMENT must match RYFT_ENVIRONMENT",
  "Exactly one charge-ready default Ryft account is required",
  "default Ryft account must be global",
  "assigned Ryft account(s) that are not charge-ready",
  "unprocessedWebhooks",
  "DEAD_LETTER",
  "RETRYABLE_FAILED",
  "RESERVED",
  "staleProcessingPayments",
  "orphanedPendingPayments",
]) {
  assert.ok(
    readiness.includes(requiredReadinessSignal),
    `Central readiness loader should cover ${requiredReadinessSignal}`
  )
}

assert.match(
  readiness,
  /paymentProvider: "STRIPE"[\s\S]*autoRenew: true/,
  "Readiness reporting must preserve and count provider-pinned legacy recurring agreements"
)
assert.match(
  readiness,
  /vaultSubscriber\.count[\s\S]*stripeSubscriptionId: \{ not: null \}[\s\S]*initialProviderPaymentId: \{ not: null \}/,
  "Free Vault access rows must not be mistaken for provider-bound Stripe subscriptions"
)
assert.match(
  readiness,
  /vaultEnrollment\.count[\s\S]*subscriptionId: \{ not: null \}[\s\S]*initialProviderPaymentId: \{ not: null \}/,
  "Free Vault enrollments must not be mistaken for provider-bound Stripe billing agreements"
)
assert.match(
  readiness,
  /currency: resolveRyftReadinessCurrency\(studio\.paymentAccounts\)/,
  "The activation snapshot should derive its currency from ready global Ryft accounts"
)
assert.match(
  readiness,
  /account\.payoutsEnabled &&[\s\S]*account\.detailsSubmitted &&[\s\S]*account\.onboardingComplete/,
  "The activation gate should fail closed when Ryft detail submission state is stale"
)
assert.doesNotMatch(
  readiness,
  /currency: studio\.stripeCurrency/,
  "Legacy Stripe currency must not decide whether a valid Ryft account can be activated"
)
assert.match(
  readinessCommand,
  /loadStudioRyftMigrationSnapshot\(studio\.id, \{ database: db \}\)/,
  "The operator command should use the same snapshot loader as activation"
)
assert.doesNotMatch(
  readinessCommand,
  /db\.payment(Operation|WebhookEvent|count)/,
  "The operator command must not drift into a second readiness query implementation"
)

console.log("Ryft activation gate source checks passed")
