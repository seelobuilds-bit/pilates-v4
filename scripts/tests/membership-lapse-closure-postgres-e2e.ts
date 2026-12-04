import assert from "node:assert/strict"
import { db } from "../../src/lib/db"
import { closeLapsedMembershipPlans } from "../../src/lib/membership-lapse-closure"
import { findCompetingMembershipPlanForOffer } from "../../src/lib/payments/membership-arrangement"

const now = new Date("2026-09-23T12:00:00.000Z")
const day = 24 * 60 * 60 * 1000
const ago = (d: number) => new Date(now.getTime() - d * day)
const ahead = (d: number) => new Date(now.getTime() + d * day)

const runTag = Date.now().toString(36)
const id = (name: string) => `${name}_${runTag}`

async function main() {
  // Writes rows and closes memberships: only ever run against a local database.
  const url = new URL(process.env.DATABASE_URL || "postgresql://missing")
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("Refusing to run: DATABASE_URL must point at a local throwaway database")
  }
  const owner = await db.user.create({ data: { email: `owner-${Date.now()}@x.test`, password: "x", firstName: "O", lastName: "W" } })
  const studio = await db.studio.create({ data: { name: "QA", subdomain: `qa-${Date.now()}`, ownerId: owner.id } })
  const client = await db.client.create({ data: { studioId: studio.id, email: "c@x.test", firstName: "Gab", lastName: "Test" } })
  const base = {
    studioId: studio.id,
    clientId: client.id,
    kind: "MEMBERSHIP",
    title: "4 Class Membership",
    pricePerCycle: 70,
    currency: "eur",
    creditsPerInterval: 4,
    billingInterval: "week",
    billingIntervalCount: 4,
    locationId: null as string | null,
  }
  const mk = (id: string, data: Record<string, unknown>) =>
    db.clientBookingPlan.create({ data: { id, ...base, ...data } as never })

  await mk(id("p_ending_over"), { status: "ending", autoRenew: false, currentIntervalEnd: ago(10), nextChargeAt: ago(10), cancelledAt: ago(40) })
  await mk(id("p_ending_current"), { status: "ending", autoRenew: false, currentIntervalEnd: ahead(5), nextChargeAt: ahead(5) })
  // Gabreelle's case, on a client of her own: two stuck copies of the same membership.
  const gab = await db.client.create({ data: { studioId: studio.id, email: "g@x.test", firstName: "Gabreelle", lastName: "Test" } })
  await db.clientBookingPlan.create({ data: { id: id("p_review_old_a"), ...base, clientId: gab.id, status: "manual_review", autoRenew: true, currentIntervalEnd: new Date("2026-07-05T09:40:23Z"), metadata: { membershipId: "legacy" } } as never })
  await db.clientBookingPlan.create({ data: { id: id("p_review_old_b"), ...base, clientId: gab.id, status: "manual_review", autoRenew: true, currentIntervalEnd: new Date("2026-08-04T14:15:26Z") } as never })
  await mk(id("p_review_recent"), { status: "manual_review", autoRenew: true, currentIntervalEnd: ago(5) })
  await mk(id("p_card_attempt"), { status: "payment_method_required", autoRenew: false, currentIntervalEnd: ago(30) })
  await db.membershipBillingAttempt.create({ data: { studioId: studio.id, clientId: client.id, clientBookingPlanId: id("p_card_attempt"), billingPeriodStart: ago(30), attemptNumber: 2, scheduledFor: ahead(1), status: "SCHEDULED" } })
  await mk(id("p_active_zombie"), { status: "active", autoRenew: true, currentIntervalEnd: ago(44), nextChargeAt: ago(44) })
  await mk(id("p_active_stripe"), { status: "active", autoRenew: true, currentIntervalEnd: ago(44), nextChargeAt: ago(44), stripeSubscriptionId: `sub_live_${runTag}` })
  await mk(id("p_active_ok"), { status: "active", autoRenew: true, currentIntervalEnd: ahead(10), nextChargeAt: ahead(10) })
  await mk(id("p_billing"), { status: "billing", autoRenew: true, currentIntervalEnd: ago(40), nextChargeAt: ago(40) })
  await mk(id("p_paused_holiday"), { status: "manual_review", autoRenew: true, currentIntervalEnd: ago(30), metadata: { membershipPause: { intervalStart: ago(1).toISOString(), intervalEnd: ahead(20).toISOString(), requestedAt: ago(2).toISOString(), periodOffset: 0 } } })
  await mk(id("p_no_dates"), { status: "manual_review", autoRenew: true })
  await db.clientBookingPlan.create({ data: { id: id("p_pack_review"), ...base, kind: "PACK", status: "manual_review", autoRenew: false, currentIntervalEnd: ago(60) } as never })

  const account = await db.paymentProviderAccount.create({ data: { studioId: studio.id, provider: "STRIPE", environment: "SANDBOX", externalMerchantAccountId: `acct_${runTag}`, label: "x", connectionType: "API_CREDENTIALS" } as never })
  const customer = await db.providerCustomer.create({ data: { studioId: studio.id, clientId: client.id, providerAccountId: account.id, externalCustomerId: `cus_${runTag}` } as never })
  const agreement = (planId: string, status: string) =>
    db.providerBillingAgreement.create({ data: { studioId: studio.id, clientBookingPlanId: planId, providerAccountId: account.id, providerCustomerId: customer.id, version: 1, billingMode: "CURRENT_SCHEDULED", status } as never })
  await mk(id("p_card_paused_agr"), { status: "payment_method_required", autoRenew: false, currentIntervalEnd: ago(20), stripeProcessor: "PROVIDER_NEUTRAL" })
  const pausedAgr = await agreement(id("p_card_paused_agr"), "PAUSED")
  // Paid at checkout, renewal set-up failed there (our side): held open.
  await mk(id("p_setup_pending"), { status: "payment_method_required", autoRenew: false, currentIntervalEnd: ago(20), stripeProcessor: "PROVIDER_NEUTRAL" })
  await db.providerBillingAgreement.create({ data: { studioId: studio.id, clientBookingPlanId: id("p_setup_pending"), providerAccountId: account.id, providerCustomerId: customer.id, version: 1, billingMode: "CURRENT_SCHEDULED", status: "PAUSED", metadata: { source: "provider_initial_recurring_setup_pending" } } as never })
  // Re-bought, renewal switched off at checkout as a duplicate (our side). On
  // clients of their own, as the rule looks at the member's other plans.
  const blockedMeta = { initialPaymentId: "pay_x", providerBookingRenewalIdentity: { version: 1, intentOwner: false, activationState: "BLOCKED_DUPLICATE_SCOPE" } }
  const blockedPlan = async (planId: string, email: string, metadata: Record<string, unknown> = blockedMeta) => {
    const member = await db.client.create({ data: { studioId: studio.id, email, firstName: "Dup", lastName: "Test" } })
    await db.clientBookingPlan.create({ data: { id: planId, ...base, clientId: member.id, status: "manual_review", source: "provider_neutral_review", autoRenew: false, currentIntervalEnd: ago(20), nextChargeAt: ago(20), metadata } as never })
    return member
  }
  // Nothing else renews for her: held open for the studio to restart or end.
  await blockedPlan(id("p_blocked_alone"), "b1@x.test")
  // A true duplicate: her other copy still renews, so this one can close.
  const dupMember = await blockedPlan(id("p_blocked_true_dup"), "b2@x.test")
  await db.clientBookingPlan.create({ data: { id: id("p_dup_renewing"), ...base, clientId: dupMember.id, status: "active", autoRenew: true, currentIntervalEnd: ahead(10), nextChargeAt: ahead(10) } as never })
  // The studio chose "Let it end".
  await blockedPlan(id("p_blocked_declined"), "b3@x.test", { ...blockedMeta, renewalSetupRepair: { studioDecision: "DO_NOT_RESTART" } })
  await mk(id("p_ending_live_agr"), { status: "ending", autoRenew: false, currentIntervalEnd: ago(3), nextChargeAt: ago(3) })
  await agreement(id("p_ending_live_agr"), "ACTIVE")

  // Renewals that failed on today's billing, schedule still switched on.
  const attempt = (planId: string, retryDecision: string, errorCode: string | null, periodStart: Date) =>
    db.membershipBillingAttempt.create({
      data: { studioId: studio.id, clientId: client.id, clientBookingPlanId: planId, billingPeriodStart: periodStart, attemptNumber: 3, scheduledFor: periodStart, status: "FAILED", retryDecision, errorCode } as never,
    })
  await mk(id("p_failed_card"), { status: "paused", autoRenew: true, currentIntervalEnd: ago(20), stripeProcessor: "PROVIDER_NEUTRAL" })
  const failedCardAgr = await agreement(id("p_failed_card"), "ACTIVE")
  await attempt(id("p_failed_card"), "SUBSCRIPTION_PAUSED", "insufficient_funds", ago(20))
  await mk(id("p_failed_recent"), { status: "paused", autoRenew: true, currentIntervalEnd: ago(6), stripeProcessor: "PROVIDER_NEUTRAL" })
  await agreement(id("p_failed_recent"), "ACTIVE")
  await attempt(id("p_failed_recent"), "SUBSCRIPTION_PAUSED", "insufficient_funds", ago(6))
  await mk(id("p_failed_studio"), { status: "manual_review", autoRenew: true, currentIntervalEnd: ago(20), stripeProcessor: "PROVIDER_NEUTRAL" })
  await agreement(id("p_failed_studio"), "ACTIVE")
  await attempt(id("p_failed_studio"), "MANUAL_REVIEW_REQUIRED", "provider_request_rejected", ago(20))
  await mk(id("p_renewing"), { status: "active", autoRenew: true, currentIntervalEnd: ahead(9), nextChargeAt: ahead(9), stripeProcessor: "PROVIDER_NEUTRAL" })
  await agreement(id("p_renewing"), "ACTIVE")
  await mk(id("p_provider_managed"), { status: "paused", autoRenew: true, currentIntervalEnd: ago(40) })
  await db.providerBillingAgreement.create({ data: { studioId: studio.id, clientBookingPlanId: id("p_provider_managed"), providerAccountId: account.id, providerCustomerId: customer.id, version: 1, billingMode: "PROVIDER_MANAGED", status: "ACTIVE" } as never })

  // Payment links replacing a stuck plan: an unused unexpired one and one whose
  // payment is being confirmed protect the plan; an expired one does not.
  const location = await db.location.create({ data: { studioId: studio.id, name: "Donegal Town", address: "x", city: "x", state: "x", zipCode: "x" } })
  const classType = await db.classType.create({ data: { studioId: studio.id, name: "Reformer", price: 20 } })
  const link = (planId: string, status: string, expiresAt: Date) =>
    db.membershipArrangement.create({
      data: {
        studioId: studio.id, clientId: client.id, locationId: location.id, classTypeId: classType.id,
        existingPlanId: planId, status, action: "RESTART_MEMBERSHIP", creditMode: "GRANT_ON_PAYMENT",
        tokenHash: `hash_${planId}_${status}`, tokenLastFour: "abcd", offerId: "offer_4", offerLabel: "4 Class Membership",
        currency: "eur", membershipAmountMinor: 7000, totalAmountMinor: 7000, creditsPerInterval: 4,
        billingInterval: "week", billingIntervalCount: 4, startsAt: now, intervalEndsAt: ahead(28), nextChargeAt: ahead(28),
        offerSnapshot: {}, expiresAt,
      } as never,
    })
  await mk(id("p_review_link_ready"), { status: "manual_review", autoRenew: true, currentIntervalEnd: ago(40) })
  await link(id("p_review_link_ready"), "READY", ahead(6))
  await mk(id("p_review_link_processing"), { status: "manual_review", autoRenew: true, currentIntervalEnd: ago(40) })
  await link(id("p_review_link_processing"), "PROCESSING", ago(10))
  await mk(id("p_review_link_expired"), { status: "manual_review", autoRenew: true, currentIntervalEnd: ago(40) })
  await link(id("p_review_link_expired"), "OPENED", ago(10))

  // Before: two stuck copies of the same offer block a payment link.
  const offer = { offerId: "offer_4", locationId: "loc_1", currency: "eur", amountMinor: 7000, creditsPerInterval: 4, billingInterval: "week" as const, billingIntervalCount: 4 }
  const blockerBefore = await findCompetingMembershipPlanForOffer(db, { studioId: studio.id, clientId: gab.id, replacingPlanId: id("p_review_old_b"), offer })
  assert.equal(blockerBefore?.id, id("p_review_old_a"), "the other stuck copy blocks the link before the tidy-up")

  const snapshot = async () =>
    Object.fromEntries(
      (await db.clientBookingPlan.findMany({ where: { studioId: studio.id }, select: { id: true, status: true, autoRenew: true, nextChargeAt: true } })).map((p) => [p.id, p])
    )
  const before = await snapshot()

  const dry = await closeLapsedMembershipPlans(100, { now, dryRun: true })
  console.log("dry run", JSON.stringify(dry))
  assert.deepEqual(await snapshot(), before, "dry run changes nothing")

  const run1 = await closeLapsedMembershipPlans(100, { now })
  console.log("run 1", JSON.stringify(run1))
  const after = await snapshot()

  const closed = ["p_ending_over", "p_review_old_a", "p_review_old_b", "p_active_zombie", "p_card_paused_agr", "p_review_link_expired", "p_failed_card", "p_blocked_true_dup", "p_blocked_declined"].map(id)
  for (const id of closed) {
    assert.equal(after[id].status, "expired", id)
    assert.equal(after[id].autoRenew, false, id)
    assert.equal(after[id].nextChargeAt, null, id)
  }
  const untouched = ["p_ending_current", "p_review_recent", "p_card_attempt", "p_active_stripe", "p_active_ok", "p_billing", "p_paused_holiday", "p_no_dates", "p_pack_review", "p_ending_live_agr", "p_review_link_ready", "p_review_link_processing", "p_failed_recent", "p_failed_studio", "p_renewing", "p_provider_managed", "p_setup_pending", "p_blocked_alone", "p_dup_renewing"].map(id)
  for (const id of untouched) assert.deepEqual(after[id], before[id], id)
  // Counts cover the whole database; only this run's rows are asserted on.
  assert.ok(run1.closed >= closed.length)
  assert.ok(dry.wouldClose >= closed.length)
  assert.equal(run1.failed.length, 0)
  // A plan with a retry still scheduled is never even picked up; a member's
  // own holiday pause is picked up but left alone.
  assert.deepEqual(
    run1.blocked.map((b) => b.planId).filter((planId) => planId.endsWith(runTag)).sort(),
    [id("p_failed_studio"), id("p_paused_holiday"), id("p_setup_pending"), id("p_blocked_alone")].sort()
  )
  assert.deepEqual(
    run1.blocked.find((b) => b.planId === id("p_blocked_alone"))?.blockers,
    ["RENEWAL_SETUP_UNFINISHED"],
    "a re-bought membership left without renewal waits for the studio"
  )
  assert.deepEqual(
    run1.blocked.find((b) => b.planId === id("p_failed_studio"))?.blockers,
    ["STUDIO_SIDE_PAYMENT_PROBLEM"],
    "a studio account problem waits for the studio"
  )
  assert.deepEqual(
    run1.blocked.find((b) => b.planId === id("p_setup_pending"))?.blockers,
    ["RENEWAL_SETUP_UNFINISHED"]
  )
  const failedCardAgreement = await db.providerBillingAgreement.findUnique({ where: { id: failedCardAgr.id } })
  assert.equal(failedCardAgreement?.status, "CANCELED", "a failed renewal's schedule is switched off with it")
  assert.equal(run1.failed.length, 0)

  const closedLegacy = await db.clientBookingPlan.findUnique({ where: { id: id("p_review_old_a") }, select: { metadata: true } })
  const meta = closedLegacy?.metadata as { membershipId?: string; lapseClosure?: { previousStatus?: string; rule?: string } }
  assert.equal(meta.membershipId, "legacy", "existing metadata kept")
  assert.equal(meta.lapseClosure?.previousStatus, "manual_review")
  assert.equal(meta.lapseClosure?.rule, "RENEWAL_LAPSED")

  const agr = await db.providerBillingAgreement.findUnique({ where: { id: pausedAgr.id } })
  assert.equal(agr?.status, "CANCELED", "waiting-for-card agreement closed with its plan")

  // After: the link is no longer blocked.
  const blockerAfter = await findCompetingMembershipPlanForOffer(db, { studioId: studio.id, clientId: gab.id, replacingPlanId: null, offer })
  assert.equal(blockerAfter, null, "nothing blocks her new link after the tidy-up")

  const run2 = await closeLapsedMembershipPlans(100, { now })
  console.log("run 2", JSON.stringify(run2))
  assert.equal(run2.closed, 0, "second run closes nothing")
  assert.deepEqual(await snapshot(), after, "second run changes nothing")

  console.log("lapse closure e2e: ok")
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
