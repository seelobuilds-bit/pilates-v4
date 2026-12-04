import assert from "node:assert/strict"
import { db } from "../../src/lib/db"
import {
  processPendingRenewalSetupRepairs,
  repairRenewalSetupFromOriginalPurchase,
} from "../../src/lib/payments/provider-renewal-setup-repair"

// Writes rows: only ever run against a local throwaway database.
const now = new Date("2026-09-23T18:00:00.000Z")
const day = 24 * 60 * 60 * 1000
const ago = (d: number) => new Date(now.getTime() - d * day)
const ahead = (d: number) => new Date(now.getTime() + d * day)
const runTag = Date.now().toString(36)
const id = (name: string) => `${name}_${runTag}`

async function main() {
  const url = new URL(process.env.DATABASE_URL || "postgresql://missing")
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("Refusing to run: DATABASE_URL must point at a local throwaway database")
  }
  const owner = await db.user.create({ data: { email: `owner-${runTag}@x.test`, password: "x", firstName: "O", lastName: "W" } })
  const studio = await db.studio.create({ data: { name: "QA", subdomain: `qa-repair-${runTag}`, ownerId: owner.id } })
  const client = await db.client.create({ data: { studioId: studio.id, email: `m-${runTag}@x.test`, firstName: "Alanna", lastName: "Test" } })
  const account = await db.paymentProviderAccount.create({ data: { studioId: studio.id, provider: "STRIPE", environment: "SANDBOX", externalMerchantAccountId: `acct_${runTag}`, label: "x", connectionType: "API_CREDENTIALS", status: "ACTIVE", ownership: "STUDIO_OWNED" } as never })
  const customer = await db.providerCustomer.create({ data: { studioId: studio.id, clientId: client.id, providerAccountId: account.id, externalCustomerId: `cus_${runTag}` } as never })

  // A paid purchase whose renewal set-up failed at checkout.
  async function purchase(name: string, kind: "MEMBERSHIP" | "PACK", intervalStart: Date | null, intervalEnd: Date | null, status: string) {
    const payment = await db.payment.create({ data: { studioId: studio.id, clientId: client.id, amount: 7000, currency: "eur", status: "SUCCEEDED", providerCustomerRefId: customer.id, providerTransactionId: `pi_${name}_${runTag}`, providerAccountId: account.id } as never })
    await db.paymentOperation.create({ data: { studioId: studio.id, providerAccountId: account.id, paymentId: payment.id, operationKey: `op_${name}_${runTag}`, type: "CREATE_PAYMENT", status: "SUCCEEDED", requestFingerprint: "x", requestMetadata: {}, responseMetadata: { customerId: `cus_${runTag}`, paymentMethodId: `pm_${name}` } } as never })
    await db.clientBookingPlan.create({ data: { id: id(name), studioId: studio.id, clientId: client.id, kind, title: `${name} Membership`, status, autoRenew: false, pricePerCycle: 70, currency: "eur", creditsPerInterval: 4, billingInterval: "week", billingIntervalCount: 4, currentIntervalStart: intervalStart, currentIntervalEnd: intervalEnd, stripeProcessor: "PROVIDER_NEUTRAL", billingFailureMessage: "Complete secure card setup to enable automatic renewal.", metadata: { providerBookingRenewalIdentity: { activationState: "AUTHORITY_REVIEW_REQUIRED", reviewReason: "AUTHORITY_UNAVAILABLE", recurringSetupRequired: true } } } as never })
    const placeholder = await db.providerBillingAgreement.create({ data: { studioId: studio.id, clientBookingPlanId: id(name), providerAccountId: account.id, providerCustomerId: customer.id, version: 1, billingMode: "CURRENT_SCHEDULED", status: "PAUSED", effectiveFrom: intervalStart, currentPeriodStart: intervalStart, currentPeriodEnd: intervalEnd, metadata: { source: "provider_initial_recurring_setup_pending", initialPaymentId: payment.id, noChargeAuthority: true } } as never })
    return { payment, placeholder }
  }
  const running = await purchase("running", "MEMBERSHIP", ago(10), ahead(18), "payment_method_required")
  await purchase("lapsed", "MEMBERSHIP", ago(40), ago(13), "payment_method_required")
  const pack = await purchase("pack", "PACK", null, null, "manual_review")
  await purchase("unverifiable", "MEMBERSHIP", ago(5), ahead(23), "payment_method_required")
  // Studio decisions for members whose month already ended.
  await purchase("approved", "MEMBERSHIP", ago(40), ago(13), "payment_method_required")
  await purchase("declined", "MEMBERSHIP", ago(40), ago(13), "payment_method_required")
  const decide = async (name: string, studioDecision: string) => {
    const plan = await db.clientBookingPlan.findUnique({ where: { id: id(name) }, select: { metadata: true } })
    await db.clientBookingPlan.update({ where: { id: id(name) }, data: { metadata: { ...(plan?.metadata as object), renewalSetupRepair: { studioDecision, decidedAt: now.toISOString() } } } })
  }
  await decide("approved", "RESTART_NOW")
  await decide("declined", "DO_NOT_RESTART")

  // Re-bought while an older plan of the same membership was still there, so
  // renewal was switched off at checkout as a duplicate. No placeholder.
  async function blockedPurchase(name: string, title: string, intervalStart: Date, intervalEnd: Date) {
    const payment = await db.payment.create({ data: { studioId: studio.id, clientId: client.id, amount: 5500, currency: "gbp", status: "SUCCEEDED", providerCustomerRefId: customer.id, providerTransactionId: `pi_${name}_${runTag}`, providerAccountId: account.id } as never })
    await db.paymentOperation.create({ data: { studioId: studio.id, providerAccountId: account.id, paymentId: payment.id, operationKey: `op_${name}_${runTag}`, type: "CREATE_PAYMENT", status: "SUCCEEDED", requestFingerprint: "x", requestMetadata: {}, responseMetadata: { customerId: `cus_${runTag}`, paymentMethodId: `pm_${name}` } } as never })
    await db.clientBookingPlan.create({ data: { id: id(name), studioId: studio.id, clientId: client.id, kind: "MEMBERSHIP", title, status: "manual_review", source: "provider_neutral_review", autoRenew: false, pricePerCycle: 55, currency: "gbp", creditsPerInterval: 4, billingInterval: "week", billingIntervalCount: 4, currentIntervalStart: intervalStart, currentIntervalEnd: intervalEnd, nextChargeAt: intervalEnd, stripeProcessor: "PROVIDER_NEUTRAL", metadata: { initialPaymentId: payment.id, providerAccountId: account.id, providerBookingRenewalIdentity: { version: 1, intentOwner: false, activationState: "BLOCKED_DUPLICATE_SCOPE" } } } as never })
  }
  async function olderPlan(name: string, title: string, status: string, autoRenew: boolean, intervalEnd: Date, agreementStatus: string | null) {
    await db.clientBookingPlan.create({ data: { id: id(name), studioId: studio.id, clientId: client.id, kind: "MEMBERSHIP", title, status, source: "provider_neutral", autoRenew, pricePerCycle: 55, currency: "gbp", creditsPerInterval: 4, billingInterval: "week", billingIntervalCount: 4, currentIntervalStart: new Date(intervalEnd.getTime() - 28 * day), currentIntervalEnd: intervalEnd, nextChargeAt: status === "active" ? intervalEnd : null, stripeProcessor: "PROVIDER_NEUTRAL", createdAt: ago(60), metadata: { providerBookingRenewalIdentity: { version: 1, intentOwner: true, activationState: "PENDING_AUTHORITY" } } } as never })
    if (agreementStatus) {
      await db.providerBillingAgreement.create({ data: { studioId: studio.id, clientBookingPlanId: id(name), providerAccountId: account.id, providerCustomerId: customer.id, version: 1, billingMode: "CURRENT_SCHEDULED", status: agreementStatus, effectiveFrom: ago(60), currentPeriodStart: ago(31), currentPeriodEnd: intervalEnd, metadata: { source: "provider_booking_checkout" } } as never })
    }
  }
  // The old plan's renewal failed and stopped: the new purchase takes over.
  await olderPlan("old-failed", "Takeover Membership", "manual_review", true, ago(3), "ACTIVE")
  await blockedPurchase("rebuy", "Takeover Membership", ago(19), ahead(9))
  // The old plan still renews: the new purchase keeps waiting.
  await olderPlan("old-renewing", "Double Membership", "active", true, ahead(5), "ACTIVE")
  await blockedPurchase("double", "Double Membership", ago(2), ahead(26))
  // A purchase with a placeholder whose member has since bought again, and
  // the newer one renews: switching the old one on would charge twice.
  await purchase("superseded", "MEMBERSHIP", ago(8), ahead(20), "payment_method_required")
  await olderPlan("newer-renewing", "superseded Membership", "active", true, ahead(20), "ACTIVE")

  // Stand-in for the provider check: a wallet such as Link verifies; the
  // "unverifiable" purchase's method (a bank debit) does not.
  const verify = (async (input: { operation: { id: string }; payment: { id: string; clientId: string } }) => {
    const op = await db.paymentOperation.findUnique({ where: { id: input.operation.id }, select: { responseMetadata: true } })
    const pmId = (op?.responseMetadata as { paymentMethodId?: string } | null)?.paymentMethodId || ""
    if (pmId === "pm_unverifiable") throw new Error("The provider did not verify one exact reusable payment method")
    const method = await db.providerPaymentMethod.create({ data: { studioId: studio.id, clientId: input.payment.clientId, providerAccountId: account.id, providerCustomerId: customer.id, externalPaymentMethodId: `${pmId}_${runTag}`, type: "LINK", status: "ACTIVE", reusable: true } as never })
    const mandate = await db.storedPaymentMandate.create({ data: { studioId: studio.id, clientId: input.payment.clientId, providerAccountId: account.id, providerCustomerId: customer.id, providerPaymentMethodId: method.id, usage: "RECURRING", status: "ACTIVE", consentVersion: 1, consentSource: "checkout", termsTextHash: "x", initialPaymentId: input.payment.id } as never })
    return { consent: { consentedAt: ago(10) }, mandate, method, providerCustomer: customer, externalCustomerId: customer.externalCustomerId, externalPaymentMethodId: pmId }
  }) as never

  // One at a time, so each outcome is exact.
  const runningResult = await repairRenewalSetupFromOriginalPurchase(id("running"), { now, verify })
  assert.equal(runningResult.outcome, "activated")
  const runningPlan = await db.clientBookingPlan.findUnique({ where: { id: id("running") }, include: { providerBillingAgreements: true } })
  assert.equal(runningPlan?.status, "active")
  assert.equal(runningPlan?.autoRenew, true)
  assert.equal(runningPlan?.billingFailureMessage, null)
  assert.equal(runningPlan?.nextChargeAt?.toISOString(), ahead(18).toISOString(), "renews at the end of the paid month")
  const agreements = runningPlan?.providerBillingAgreements || []
  assert.equal(agreements.find((a) => a.id === running.placeholder.id)?.status, "SUPERSEDED")
  const active = agreements.filter((a) => a.status === "ACTIVE")
  assert.equal(active.length, 1)
  assert.equal(active[0].billingMode, "CURRENT_SCHEDULED")
  assert.equal(active[0].version, 2)
  assert.ok(active[0].storedPaymentMandateId && active[0].providerPaymentMethodId)
  assert.ok(active[0].effectiveFrom && active[0].effectiveFrom <= (runningPlan?.nextChargeAt as Date), "renewal is due inside the agreement")
  assert.equal((runningPlan?.metadata as { providerBookingRenewalIdentity?: { activationState?: string } }).providerBookingRenewalIdentity?.activationState, "PENDING_AUTHORITY")

  // Month already ended: waits for the studio, nothing touched.
  const lapsedResult = await repairRenewalSetupFromOriginalPurchase(id("lapsed"), { now, verify })
  assert.deepEqual(lapsedResult, { planId: id("lapsed"), outcome: "waiting_for_studio", reason: "PERIOD_ENDED" })
  const lapsedPlan = await db.clientBookingPlan.findUnique({ where: { id: id("lapsed") }, include: { providerBillingAgreements: true } })
  assert.equal(lapsedPlan?.status, "payment_method_required")
  assert.equal(lapsedPlan?.providerBillingAgreements[0].status, "PAUSED")
  // ...and restarts with a charge due now once the studio has decided.
  const restarted = await repairRenewalSetupFromOriginalPurchase(id("lapsed"), { now, verify, restartLapsedMemberships: true })
  assert.deepEqual(restarted, { planId: id("lapsed"), outcome: "activated", nextChargeAt: now.toISOString(), replacedPlanIds: [] })

  // Pack: active auto top-up, no date.
  const packResult = await repairRenewalSetupFromOriginalPurchase(id("pack"), { now, verify })
  assert.deepEqual(packResult, { planId: id("pack"), outcome: "activated", nextChargeAt: null, replacedPlanIds: [] })
  const packPlan = await db.clientBookingPlan.findUnique({ where: { id: id("pack") }, include: { providerBillingAgreements: true } })
  assert.equal(packPlan?.status, "active")
  assert.equal(packPlan?.autoRenew, true)
  assert.equal(packPlan?.providerBillingAgreements.find((a) => a.id === pack.placeholder.id)?.status, "SUPERSEDED")

  // A method the provider still cannot verify: recorded, retried later, untouched.
  const failed = await repairRenewalSetupFromOriginalPurchase(id("unverifiable"), { now, verify })
  assert.equal(failed.outcome, "failed")
  const failedPlan = await db.clientBookingPlan.findUnique({ where: { id: id("unverifiable") } })
  assert.equal(failedPlan?.status, "payment_method_required")
  assert.equal((failedPlan?.metadata as { renewalSetupRepair?: { attempts?: number } }).renewalSetupRepair?.attempts, 1)

  // "Restart now" is honoured without any code switch, and keeps the decision on record.
  const approved = await repairRenewalSetupFromOriginalPurchase(id("approved"), { now, verify })
  assert.deepEqual(approved, { planId: id("approved"), outcome: "activated", nextChargeAt: now.toISOString(), replacedPlanIds: [] })
  const approvedPlan = await db.clientBookingPlan.findUnique({ where: { id: id("approved") } })
  assert.equal((approvedPlan?.metadata as { renewalSetupRepair?: { studioDecision?: string } }).renewalSetupRepair?.studioDecision, "RESTART_NOW")
  // "Do not restart" is never repaired.
  const declined = await repairRenewalSetupFromOriginalPurchase(id("declined"), { now, verify, restartLapsedMemberships: true })
  assert.deepEqual(declined, { planId: id("declined"), outcome: "not_eligible", reason: "STUDIO_DECIDED_NOT_TO_RESTART" })

  // A re-bought membership takes over renewal from the old one that failed.
  const takeover = await repairRenewalSetupFromOriginalPurchase(id("rebuy"), { now, verify })
  assert.deepEqual(takeover, { planId: id("rebuy"), outcome: "activated", nextChargeAt: ahead(9).toISOString(), replacedPlanIds: [id("old-failed")] })
  const rebuyPlan = await db.clientBookingPlan.findUnique({ where: { id: id("rebuy") }, include: { providerBillingAgreements: true } })
  assert.equal(rebuyPlan?.status, "active")
  assert.equal(rebuyPlan?.autoRenew, true)
  assert.equal(rebuyPlan?.providerBillingAgreements.filter((a) => a.status === "ACTIVE").length, 1)
  assert.equal(rebuyPlan?.providerBillingAgreements[0].version, 1)
  const rebuyIdentity = (rebuyPlan?.metadata as { providerBookingRenewalIdentity?: { intentOwner?: boolean; activationState?: string } }).providerBookingRenewalIdentity
  assert.equal(rebuyIdentity?.intentOwner, true)
  assert.equal(rebuyIdentity?.activationState, "PENDING_AUTHORITY")
  const oldFailed = await db.clientBookingPlan.findUnique({ where: { id: id("old-failed") }, include: { providerBillingAgreements: true } })
  assert.equal(oldFailed?.status, "expired", "the old plan's paid time had already ended")
  assert.equal(oldFailed?.autoRenew, false)
  assert.equal(oldFailed?.providerBillingAgreements[0].status, "CANCELED", "a late card update can never restart the old plan")
  assert.equal((oldFailed?.metadata as { scopeTakeover?: { replacedByPlanId?: string } }).scopeTakeover?.replacedByPlanId, id("rebuy"))

  // While the old plan still renews, the new one is left alone.
  const double = await repairRenewalSetupFromOriginalPurchase(id("double"), { now, verify })
  assert.deepEqual(double, { planId: id("double"), outcome: "waiting_for_other_plan", blockingPlanIds: [id("old-renewing")] })
  const doublePlan = await db.clientBookingPlan.findUnique({ where: { id: id("double") }, include: { providerBillingAgreements: true } })
  assert.equal(doublePlan?.status, "manual_review")
  assert.equal(doublePlan?.autoRenew, false)
  assert.equal(doublePlan?.providerBillingAgreements.length, 0)
  assert.equal((doublePlan?.metadata as { renewalSetupRepair?: { lastScopeCheckAt?: string } }).renewalSetupRepair?.lastScopeCheckAt, now.toISOString())
  const stillRenewing = await db.clientBookingPlan.findUnique({ where: { id: id("old-renewing") } })
  assert.equal(stillRenewing?.status, "active")
  assert.equal(stillRenewing?.autoRenew, true)

  // A set-up repair never switches on a plan the member has since replaced.
  const superseded = await repairRenewalSetupFromOriginalPurchase(id("superseded"), { now, verify })
  assert.deepEqual(superseded, { planId: id("superseded"), outcome: "waiting_for_other_plan", blockingPlanIds: [id("newer-renewing")] })
  const supersededPlan = await db.clientBookingPlan.findUnique({ where: { id: id("superseded") }, include: { providerBillingAgreements: true } })
  assert.equal(supersededPlan?.status, "payment_method_required")
  assert.equal(supersededPlan?.providerBillingAgreements[0].status, "PAUSED")

  // Running a repair again changes nothing.
  const again = await repairRenewalSetupFromOriginalPurchase(id("running"), { now, verify })
  assert.equal(again.outcome, "not_eligible")

  // The worker entry point finds nothing left to do for this studio right now:
  // the lapsed one waits, the unverifiable one is inside its six-hour pause.
  const sweep = await processPendingRenewalSetupRepairs(5, { now })
  assert.ok(
    !sweep.results.some((r) =>
      [id("running"), id("pack"), id("lapsed"), id("unverifiable"), id("approved"), id("declined"), id("rebuy"), id("double"), id("superseded")].includes(r.planId)
    )
  )

  console.log("renewal set-up repair e2e: ok")
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
