import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const repoRoot = join(__dirname, "..", "..")
const source = readFileSync(
  join(repoRoot, "scripts", "reconcile-refunded-credit-entitlements.ts"),
  "utf8"
)

assert.match(
  source,
  /const apply = process\.argv\.includes\("--apply"\)/,
  "apply mode must remain explicit"
)
assert.match(
  source,
  /if \(apply && !studioSubdomain\)[\s\S]*Refusing to apply without an exact --studio/,
  "apply mode must require an exact studio scope"
)
assert.match(
  source,
  /status: "REFUNDED",[\s\S]*studio: \{ subdomain: studioSubdomain \}/,
  "candidate selection must stay limited to refunded payments in the requested studio"
)
assert.match(
  source,
  /Refusing to apply without --confirm-payments=<exact dry-run count>/,
  "apply mode must require the dry-run count"
)
assert.match(
  source,
  /Refusing to apply without --confirm-fingerprint=<exact dry-run fingerprint>/,
  "apply mode must require the dry-run fingerprint"
)
assert.match(
  source,
  /createHash\("sha256"\)[\s\S]*JSON\.stringify\(value\)/,
  "the exact scope must use a deterministic SHA-256 fingerprint"
)
assert.match(
  source,
  /const fingerprintState = affectedAssessments\.map[\s\S]*paymentId:[\s\S]*grants:[\s\S]*plans:[\s\S]*providerCancellation:[\s\S]*unpaidFutureReservations:/,
  "the fingerprint must bind payment IDs and relevant entitlement, provider, and reservation state"
)
assert.match(
  source,
  /ownerPaymentId: planAssessment\.markerOwnerPaymentId[\s\S]*ownedByAssessedPayment: planAssessment\.markerOwnedByPayment[\s\S]*matchesProviderIdentity:/,
  "the fingerprint must bind marker ownership and provider-identity validity"
)
assert.match(
  source,
  /confirmedFingerprint !== fingerprint[\s\S]*Refusing to apply/,
  "a changed exact set or relevant state must block apply mode"
)
assert.match(
  source,
  /providerCleanupsPending\.length > 0 \|\|[\s\S]*unpaidFutureReservations\.length > 0[\s\S]*needsPostCommitCleanup/,
  "unfinished provider and future-reservation cleanup must remain selected after DB revocation"
)
assert.match(
  source,
  /if \(!assessment\.needsEntitlementReconciliation\)[\s\S]*finalizeFullyRefundedMembershipLifecycleForPayment[\s\S]*continue;/,
  "cleanup-only retries must preserve the pinned refund marker and rerun only post-commit cleanup"
)
assert.match(
  source,
  /hasPaidReplacement[\s\S]*!hasPaidReplacement[\s\S]*planNeedsStop/,
  "a settled same-or-later replacement grant must keep the linked plan out of the stop set"
)
assert.match(
  source,
  /const providerCleanupPending = Boolean\([\s\S]*!hasPaidReplacement[\s\S]*planStopped/,
  "post-commit provider cleanup must not cancel billing for a healthy replacement cycle"
)
assert.match(
  source,
  /const correctlyStoppedAndMarked =[\s\S]*planStopped && markerMatchesProviderIdentity/,
  "any valid pinned marker must make an already-stopped shared plan convergent"
)
assert.match(
  source,
  /const providerCleanupPending = Boolean\([\s\S]*markerMatchesProviderIdentity[\s\S]*markerOwnedByPayment[\s\S]*plan\.stripeSubscriptionId/,
  "only the marker-owning refunded payment may claim provider cleanup retries"
)
assert.match(
  source,
  /const markerOwnerGrant =[\s\S]*grant\.paymentId === markerOwnerPaymentId[\s\S]*grant\.payment\?\.status === "REFUNDED"/,
  "a marker owner must be backed by a fully refunded grant on the same plan"
)
assert.match(
  source,
  /scopeMismatches\.length > 0[\s\S]*Refusing to apply:[\s\S]*cross-studio\/client\/plan-kind relation mismatch/,
  "cross-studio, cross-client, or mismatched plan/grant relations must fail closed before apply"
)
assert.match(
  source,
  /providerScopeMismatches\.length > 0[\s\S]*Refusing to apply:[\s\S]*refunded provider identity mismatch/,
  "a changed provider subscription identity must fail closed instead of overwriting the pinned refund scope"
)
assert.match(
  source,
  /providerIdentityInvalid[\s\S]*stripeSubscriptionId\.startsWith\("sub_"\)[\s\S]*stripeProcessor !== "PRIMARY"[\s\S]*stripeProcessor !== "BACKUP"[\s\S]*!plan\.stripeConnectedAccountId/,
  "a provider-backed plan without a valid pinned processor/account must fail the apply preflight"
)

const dryRunExit = source.indexOf("if (!apply) return")
const mutationLoop = source.indexOf("for (const assessment of affectedAssessments)")
assert.ok(dryRunExit >= 0 && mutationLoop > dryRunExit, "dry-run must exit before mutations")

console.log("refunded entitlement reconciliation runner safety checks passed")
