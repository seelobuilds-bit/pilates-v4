import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  readRenewalSetupStudioDecision,
  readRenewalSetupRepairState,
  renewalSetupRepairIsDue,
  renewalSetupRepairNextChargeAt,
  RENEWAL_SETUP_REPAIR_MAX_ATTEMPTS,
  RESTART_LAPSED_MEMBERSHIPS_ON_REPAIR,
} from "../../src/lib/payments/provider-renewal-setup-repair"

const root = process.cwd()
const now = new Date("2026-09-23T18:00:00.000Z")
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 60 * 60 * 1000)

function run() {
  // Charging a member whose month has already ended waits for the studio.
  assert.equal(RESTART_LAPSED_MEMBERSHIPS_ON_REPAIR, false)

  // A membership still inside its paid month renews at the end of it.
  const running = new Date("2026-10-05T18:29:05.913Z")
  assert.deepEqual(
    renewalSetupRepairNextChargeAt({ kind: "MEMBERSHIP", currentIntervalEnd: running, now, restartLapsedMemberships: false }),
    { ok: true, nextChargeAt: running }
  )
  // One whose month ended is not charged unless the studio says so.
  const ended = new Date("2026-09-10T19:17:57.415Z")
  assert.deepEqual(
    renewalSetupRepairNextChargeAt({ kind: "MEMBERSHIP", currentIntervalEnd: ended, now, restartLapsedMemberships: false }),
    { ok: false, reason: "PERIOD_ENDED" }
  )
  assert.deepEqual(
    renewalSetupRepairNextChargeAt({ kind: "MEMBERSHIP", currentIntervalEnd: ended, now, restartLapsedMemberships: true }),
    { ok: true, nextChargeAt: now }
  )
  assert.deepEqual(
    renewalSetupRepairNextChargeAt({ kind: "MEMBERSHIP", currentIntervalEnd: null, now, restartLapsedMemberships: true }),
    { ok: false, reason: "NO_PERIOD" }
  )
  // A pack tops up when its credits run out, so it has no date.
  assert.deepEqual(
    renewalSetupRepairNextChargeAt({ kind: "PACK", currentIntervalEnd: null, now, restartLapsedMemberships: false }),
    { ok: true, nextChargeAt: null }
  )

  // The studio's per-member decision lives in plan metadata.
  assert.equal(readRenewalSetupStudioDecision(null), null)
  assert.equal(readRenewalSetupStudioDecision({ renewalSetupRepair: { studioDecision: "RESTART_NOW" } }), "RESTART_NOW")
  assert.equal(readRenewalSetupStudioDecision({ renewalSetupRepair: { studioDecision: "DO_NOT_RESTART" } }), "DO_NOT_RESTART")
  assert.equal(readRenewalSetupStudioDecision({ renewalSetupRepair: { studioDecision: "maybe" } }), null)

  // Retries: at most three, six hours apart.
  assert.deepEqual(readRenewalSetupRepairState(null), { attempts: 0, lastAttemptAt: null, lastError: null })
  assert.equal(renewalSetupRepairIsDue(readRenewalSetupRepairState(null), now), true)
  assert.equal(renewalSetupRepairIsDue({ attempts: 1, lastAttemptAt: hoursAgo(2).toISOString(), lastError: "x" }, now), false)
  assert.equal(renewalSetupRepairIsDue({ attempts: 1, lastAttemptAt: hoursAgo(7).toISOString(), lastError: "x" }, now), true)
  assert.equal(
    renewalSetupRepairIsDue({ attempts: RENEWAL_SETUP_REPAIR_MAX_ATTEMPTS, lastAttemptAt: hoursAgo(48).toISOString(), lastError: "x" }, now),
    false
  )

  // The repair verifies and records authority but never charges anyone, and
  // runs in the 5-minute worker inside the billing lease.
  const repair = readFileSync(join(root, "src/lib/payments/provider-renewal-setup-repair.ts"), "utf8")
  assert.doesNotMatch(repair, /chargeSavedPaymentMethod|chargeCurrentScheduledProviderAgreement|paymentIntents/)
  const worker = readFileSync(join(root, "src/app/api/internal/automations/run/route.ts"), "utf8")
  const leaseStart = worker.indexOf("withRecurringBillingRunLease(async () =>")
  const repairCall = worker.indexOf("processPendingRenewalSetupRepairs(")
  assert.ok(leaseStart > 0 && repairCall > leaseStart, "repair runs inside the billing lease")

  // The lapse closure holds these plans open instead of ending them.
  const closure = readFileSync(join(root, "src/lib/membership-lapse-closure.ts"), "utf8")
  assert.match(closure, /RENEWAL_SETUP_UNFINISHED/)

  console.log("provider renewal set-up repair logic: ok")
}

run()
