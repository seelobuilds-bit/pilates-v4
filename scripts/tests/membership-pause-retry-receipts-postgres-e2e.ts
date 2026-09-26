import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { db } from "../../src/lib/db"
import type { PaymentProviderAdapter } from "../../src/lib/payments/provider-adapter"
import {
  configurePaymentProviderRuntimeForTests,
  resetPaymentProviderAccountRuntimeForTests,
} from "../../src/lib/payments/provider-account-runtime"
import type { ProviderCredentialVaultPort } from "../../src/lib/payments/provider-account-service"
import { resetPaymentProviderPlatformRuntimeForTests } from "../../src/lib/payments/provider-platform-runtime"
import { PaymentProviderRegistry } from "../../src/lib/payments/provider-registry"
import {
  createVerifiedProviderBillingAgreement,
  processDueProviderNeutralMembershipRebilling,
} from "../../src/lib/payments/provider-recurring-billing-service"
import type { ProviderExecutionContext, ProviderPaymentRequest, ProviderPaymentResult } from "../../src/lib/payments/provider-types"
import { resolveMembershipPauseStatus } from "../../src/lib/membership-pause-state"
import {
  cancelScheduledMembershipPause,
  endMembershipPauseNow,
  pauseMembershipForMember,
} from "../../src/lib/membership-pause-actions"
import { loadMembershipRenewalRetryState, retryMembershipRenewalNow } from "../../src/lib/membership-renewal-retry"
import { processAutomaticPaymentReceipts } from "../../src/lib/payment-receipts/automatic-receipts"
import { loadPaymentReceiptView } from "../../src/lib/payment-receipts/receipt-data"
import { createPaymentReceiptToken, readPaymentReceiptToken } from "../../src/lib/payment-receipts/receipt-link"

// Writes rows: only ever run against a local throwaway database. A pretend card
// provider takes the payments, so this proves "End pause now" and "Retry
// payment now" go through the real renewal lane and charge exactly once.

const DAY = 24 * 60 * 60 * 1000
const CAPABILITIES = ["PAYMENTS", "CUSTOMERS", "SAVED_PAYMENT_METHODS", "OFF_SESSION_PAYMENTS"] as const

function requireLocalDatabase() {
  const url = new URL(process.env.DATABASE_URL || "postgresql://missing")
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("Refusing to run: DATABASE_URL must point at a local throwaway database")
  }
}

class PretendCardProvider {
  readonly provider = "STRIPE" as const
  readonly capabilities = new Set<string>(CAPABILITIES)
  readonly charges: ProviderPaymentRequest[] = []
  constructor(readonly accountScopeId: string) {}

  async chargeSavedPaymentMethod(_context: ProviderExecutionContext, request: ProviderPaymentRequest): Promise<ProviderPaymentResult> {
    this.charges.push(request)
    const providerPaymentId = `pi_pretend_${createHash("sha256").update(request.idempotencyKey).digest("hex").slice(0, 20)}`
    return {
      provider: this.provider,
      accountScopeId: this.accountScopeId,
      providerPaymentId,
      providerChargeId: `ch_${providerPaymentId}`,
      status: "SUCCEEDED",
      amountMinor: request.amountMinor,
      currency: request.currency,
      failureCode: null,
      failureMessage: null,
      receiptUrl: null,
      providerCreatedAt: new Date(),
      rawReference: { localPaymentId: request.localPaymentId },
    }
  }
}

async function main() {
  requireLocalDatabase()
  process.env.PAYMENT_PROVIDER_INFRASTRUCTURE_ENABLED = "true"
  process.env.PAYMENT_PROVIDER_TEST_RUNTIME = "true"
  process.env.PAYMENT_PROVIDER_DEFAULT_ENVIRONMENT = "SANDBOX"
  process.env.INTERNAL_REBILLING_ENABLED = "true"
  process.env.INTERNAL_REBILLING_ALLOW_ALL_STUDIOS = "true"
  process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "local-e2e-receipt-secret"
  delete process.env.RESEND_API_KEY

  const runId = randomUUID().replaceAll("-", "").slice(0, 16)
  const merchantId = `acct_pretend_${runId}`
  const provider = new PretendCardProvider(merchantId)
  const registry = new PaymentProviderRegistry().register(provider as unknown as PaymentProviderAdapter)
  const vault = {
    async read() {
      return { schemaVersion: 1 as const, provider: "STRIPE", environment: "SANDBOX", authScheme: "API_KEY", secrets: { apiKey: "local-only" } }
    },
  } as unknown as ProviderCredentialVaultPort
  configurePaymentProviderRuntimeForTests({ vault, registry })
  resetPaymentProviderPlatformRuntimeForTests()

  const now = new Date()
  const owner = await db.user.create({ data: { email: `owner-${runId}@current.test`, password: "x", firstName: "Owner", lastName: "Test", role: "OWNER" } })
  const studio = await db.studio.create({
    data: { ownerId: owner.id, name: `Pause E2E ${runId}`, subdomain: `pause-e2e-${runId}`, country: "IE", timezone: "Europe/Dublin" },
  })
  const location = await db.location.create({
    data: { studioId: studio.id, name: "Donegal Town", address: "1 Main St", city: "Donegal", state: "Donegal", zipCode: "F94", timezone: "Europe/Dublin" },
  })
  const client = await db.client.create({ data: { studioId: studio.id, email: `member-${runId}@current.test`, firstName: "Sarah", lastName: "Example" } })
  const account = await db.paymentProviderAccount.create({
    data: {
      studioId: studio.id,
      provider: "STRIPE",
      environment: "SANDBOX",
      externalMerchantAccountId: merchantId,
      label: "Pretend Stripe",
      ownership: "STUDIO_OWNED",
      connectionType: "API_CREDENTIALS",
      status: "ACTIVE",
      acceptsNewPayments: true,
      defaultCurrency: "eur",
      supportedCurrencies: ["eur"],
      credentialVersions: { create: { version: 1, authScheme: "API_KEY", credentialRef: `pcv1:memory:${randomUUID()}`, status: "ACTIVE" } },
      capabilities: { create: CAPABILITIES.map((capability) => ({ capability, status: "AVAILABLE" as const, verifiedAt: now })) },
    },
    include: { credentialVersions: true },
  })
  const credentialVersionId = account.credentialVersions[0].id
  const customer = await db.providerCustomer.create({
    data: { studioId: studio.id, clientId: client.id, providerAccountId: account.id, externalCustomerId: `cus_${runId}` },
  })
  const staff = { kind: "staff" as const, userId: owner.id, name: "Owner Test", role: "OWNER" }
  const member = { kind: "member" as const, clientId: client.id, name: "Sarah Example" }

  // A renewing membership on CURRENT's own schedule, with a saved card.
  async function renewingMembership(name: string, plan: {
    status: string
    currentIntervalStart: Date
    currentIntervalEnd: Date
    nextChargeAt: Date
    creditsUsedInInterval?: number
    metadata?: Record<string, unknown>
  }) {
    const method = await db.providerPaymentMethod.create({
      data: {
        studioId: studio.id,
        clientId: client.id,
        providerAccountId: account.id,
        providerCustomerId: customer.id,
        externalPaymentMethodId: `pm_${name}_${runId}`,
        type: "CARD",
        brand: "visa",
        last4: "4242",
        status: "ACTIVE",
        reusable: true,
      },
    })
    // The member's first online payment, which saved the card for renewals.
    const initialTransactionId = `pi_initial_${name}_${runId}`
    const initialPayment = await db.payment.create({
      data: {
        studioId: studio.id,
        clientId: client.id,
        amount: 14_000,
        amountMinor: 14_000,
        currency: "eur",
        status: "SUCCEEDED",
        origin: "MEMBERSHIP",
        description: `8 Class Membership - ${name}`,
        provider: "STRIPE",
        providerAccountId: account.id,
        providerCustomerRefId: customer.id,
        providerPaymentMethodRefId: method.id,
        providerTransactionId: initialTransactionId,
        settledAt: new Date(now.getTime() - 40 * DAY),
      },
    })
    await db.paymentOperation.create({
      data: {
        studioId: studio.id,
        providerAccountId: account.id,
        credentialVersionId,
        paymentId: initialPayment.id,
        operationKey: `checkout:${name}:${runId}`,
        type: "CREATE_PAYMENT",
        status: "SUCCEEDED",
        requestFingerprint: "e2e",
        providerResourceId: initialTransactionId,
        completedAt: new Date(now.getTime() - 40 * DAY),
      },
    })
    const mandate = await db.storedPaymentMandate.create({
      data: {
        studioId: studio.id,
        clientId: client.id,
        providerAccountId: account.id,
        providerCustomerId: customer.id,
        providerPaymentMethodId: method.id,
        usage: "RECURRING",
        status: "ACTIVE",
        consentVersion: 1,
        consentSource: "e2e",
        termsTextHash: createHash("sha256").update("terms").digest("hex"),
        consentedAt: new Date(now.getTime() - 40 * DAY),
        initialPaymentId: initialPayment.id,
        initialProviderTransactionId: initialTransactionId,
      },
    })
    const created = await db.clientBookingPlan.create({
      data: {
        studioId: studio.id,
        clientId: client.id,
        locationId: location.id,
        locationName: location.name,
        kind: "MEMBERSHIP",
        title: "8 Class Membership",
        autoRenew: true,
        creditsPerInterval: 8,
        creditsUsedInInterval: plan.creditsUsedInInterval ?? 0,
        pricePerCycle: 140,
        currency: "eur",
        billingInterval: "week",
        billingIntervalCount: 4,
        status: "active",
        currentIntervalStart: plan.currentIntervalStart,
        currentIntervalEnd: plan.currentIntervalEnd,
        nextChargeAt: plan.nextChargeAt,
        stripeProcessor: "PROVIDER_NEUTRAL",
        source: "provider_neutral",
        metadata: {
          version: 1,
          billingOwner: "PROVIDER_NEUTRAL",
          provider: "STRIPE",
          providerAccountId: account.id,
          initialPaymentId: initialPayment.id,
          providerBookingRenewalIdentity: {
            version: 1,
            intentOwner: true,
            activationState: "PENDING_AUTHORITY",
            planKind: "MEMBERSHIP",
            locationId: location.id,
            currency: "eur",
            renewalAmountMinor: 14_000,
            benefitCredits: 8,
          },
          ...(plan.metadata || {}),
        },
      },
    })
    const agreement = await createVerifiedProviderBillingAgreement({
      studioId: studio.id,
      clientId: client.id,
      clientBookingPlanId: created.id,
      providerAccountId: account.id,
      providerCustomerRefId: customer.id,
      providerPaymentMethodRefId: method.id,
      storedPaymentMandateId: mandate.id,
      billingMode: "CURRENT_SCHEDULED",
      effectiveFrom: new Date(now.getTime() - 40 * DAY),
      currentPeriodStart: plan.currentIntervalStart,
      currentPeriodEnd: plan.currentIntervalEnd,
      metadata: { source: "membership_pause_e2e" },
    })
    const current =
      plan.status === "active"
        ? await db.clientBookingPlan.findUniqueOrThrow({ where: { id: created.id } })
        : await db.clientBookingPlan.update({ where: { id: created.id }, data: { status: plan.status } })
    return { plan: current, agreement, initialPayment }
  }

  // 1. End pause now: restart today, pay once, fresh period from today.
  const pausedFrom = new Date(now.getTime() - 11 * DAY)
  const pausedUntil = new Date(pausedFrom.getTime() + 28 * DAY)
  const paused = await renewingMembership("paused", {
    status: "active",
    currentIntervalStart: pausedFrom,
    currentIntervalEnd: pausedUntil,
    nextChargeAt: pausedUntil,
    creditsUsedInInterval: 8,
    metadata: {
      providerMembershipPauseApplied: {
        version: 1,
        intervalStart: pausedFrom.toISOString(),
        intervalEnd: pausedUntil.toISOString(),
        appliedAt: pausedFrom.toISOString(),
        providerCallAttempted: false,
      },
    },
  })
  assert.deepEqual(resolveMembershipPauseStatus(paused.plan, now).state, "in_progress")
  // During the pause the member booked a class for after the pause, on next-period credit,
  // that falls beyond the period a restart today pays for: the restart releases it.
  const teacherUser = await db.user.create({ data: { email: `teacher-${runId}@current.test`, password: "x", firstName: "Tess", lastName: "Teacher", role: "TEACHER" } })
  const teacher = await db.teacher.create({ data: { studioId: studio.id, userId: teacherUser.id, specialties: ["Reformer"] } })
  const reformer = await db.classType.create({ data: { studioId: studio.id, name: "Reformer", price: 20, capacity: 8 } })
  const farClassStart = new Date(pausedUntil.getTime() + 20 * DAY)
  const farClass = await db.classSession.create({
    data: { studioId: studio.id, classTypeId: reformer.id, teacherId: teacher.id, locationId: location.id, startTime: farClassStart, endTime: new Date(farClassStart.getTime() + 60 * 60_000), timezone: "Europe/Dublin", capacity: 8 },
  })
  const farBooking = await db.booking.create({ data: { studioId: studio.id, clientId: client.id, classSessionId: farClass.id, status: "CONFIRMED" } })
  await db.clientCreditLedger.create({
    data: { studioId: studio.id, clientId: client.id, bookingId: farBooking.id, clientBookingPlanId: paused.plan.id, locationId: location.id, delta: 0, balanceAfter: 0, reason: "membership_future_booking", source: "e2e" },
  })
  const chargesBefore = provider.charges.length
  const restart = await endMembershipPauseNow({ studioId: studio.id, clientId: client.id, planId: paused.plan.id, actor: staff })
  assert.equal(restart.ok, true, JSON.stringify(restart))
  assert.ok(restart.ok && restart.outcome === "paid", `restart should be paid: ${JSON.stringify(restart)}`)
  assert.equal(provider.charges.length, chargesBefore + 1, "ending the pause takes exactly one payment")
  assert.equal(provider.charges.at(-1)?.amountMinor, 14_000)
  const restarted = await db.clientBookingPlan.findUniqueOrThrow({ where: { id: paused.plan.id } })
  assert.equal(restarted.status, "active")
  const restartedAt = new Date((restart as { restartedAt: string }).restartedAt)
  assert.equal(restarted.currentIntervalStart?.getTime(), restartedAt.getTime(), "the new period starts at the restart")
  assert.equal(restarted.nextChargeAt?.getTime(), restartedAt.getTime() + 28 * DAY, "next payment is one period (4 weeks) after the restart")
  assert.equal(resolveMembershipPauseStatus(restarted, new Date()).state, "none")
  const restartGrant = await db.clientCreditGrant.findFirstOrThrow({ where: { clientBookingPlanId: paused.plan.id, kind: "MEMBERSHIP" } })
  assert.equal(restartGrant.totalCredits, 8, "the usual 8 classes for the new period")
  const again = await endMembershipPauseNow({ studioId: studio.id, clientId: client.id, planId: paused.plan.id, actor: member })
  assert.ok(again.ok && again.alreadyEnded, "pressing it again does nothing")
  assert.equal(provider.charges.length, chargesBefore + 1, "a repeat never charges again")
  assert.equal(await db.clientCreditGrant.count({ where: { clientBookingPlanId: paused.plan.id, kind: "MEMBERSHIP" } }), 1, "a repeat never adds classes")
  assert.equal(await db.clientNote.count({ where: { clientId: client.id, content: { contains: "Pause ended early" } } }), 1)
  assert.equal((await db.booking.findUniqueOrThrow({ where: { id: farBooking.id } })).status, "CANCELLED", "a class booked beyond the new period is released at restart")

  // The renewal payment has a receipt with the new period on it.
  const renewalPayment = await db.payment.findFirstOrThrow({
    where: { clientId: client.id, id: { not: paused.initialPayment.id }, membershipBillingAttempt: { clientBookingPlanId: paused.plan.id } },
  })
  const receipt = await loadPaymentReceiptView(renewalPayment.id)
  assert.ok(receipt)
  assert.equal(receipt.amountLabel, "€140.00")
  assert.ok(receipt.details.some((detail) => detail.startsWith("Membership period")))
  assert.equal(receipt.methodLabel, "Visa ending 4242, saved card")
  const token = createPaymentReceiptToken(renewalPayment.id)
  assert.equal(readPaymentReceiptToken(token), renewalPayment.id)
  assert.equal(readPaymentReceiptToken(`${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`), null, "a changed link is refused")

  // 2. Staff pause, then cancel the planned pause.
  const active = await renewingMembership("active", {
    status: "active",
    currentIntervalStart: new Date(now.getTime() - 10 * DAY),
    currentIntervalEnd: new Date(now.getTime() + 18 * DAY),
    nextChargeAt: new Date(now.getTime() + 18 * DAY),
  })
  const pause = await pauseMembershipForMember({ studioId: studio.id, clientId: client.id, planId: active.plan.id, periodOffset: 0, actor: staff })
  assert.equal(pause.ok, true)
  const withPause = await db.clientBookingPlan.findUniqueOrThrow({ where: { id: active.plan.id } })
  assert.equal(resolveMembershipPauseStatus(withPause, now).state, "scheduled")
  const cancelled = await cancelScheduledMembershipPause({ studioId: studio.id, clientId: client.id, planId: active.plan.id, actor: member })
  assert.ok(cancelled.ok && !cancelled.alreadyDone)
  const withoutPause = await db.clientBookingPlan.findUniqueOrThrow({ where: { id: active.plan.id } })
  assert.equal(resolveMembershipPauseStatus(withoutPause, now).state, "none")
  assert.equal(withoutPause.nextChargeAt?.getTime(), active.plan.nextChargeAt?.getTime(), "cancelling a planned pause keeps the renewal date")
  const cancelledAgain = await cancelScheduledMembershipPause({ studioId: studio.id, clientId: client.id, planId: active.plan.id, actor: member })
  assert.ok(cancelledAgain.ok && cancelledAgain.alreadyDone)

  // 3. Retry payment now, blocked while a payment link for it is open.
  const declinedPeriodStart = new Date(now.getTime() - 2 * DAY)
  const declinedPeriodEnd = new Date(declinedPeriodStart.getTime() + 28 * DAY)
  const secondTry = new Date(declinedPeriodStart.getTime() + 3 * DAY)
  const declined = await renewingMembership("declined", {
    status: "pending_payment",
    currentIntervalStart: new Date(declinedPeriodStart.getTime() - 28 * DAY),
    currentIntervalEnd: declinedPeriodStart,
    nextChargeAt: secondTry,
  })
  await db.membershipBillingAttempt.create({
    data: {
      studioId: studio.id,
      clientId: client.id,
      clientBookingPlanId: declined.plan.id,
      providerBillingAgreementId: declined.agreement.id,
      billingPeriodStart: declinedPeriodStart,
      billingPeriodEnd: declinedPeriodEnd,
      attemptNumber: 1,
      scheduledFor: declinedPeriodStart,
      attemptedAt: declinedPeriodStart,
      completedAt: declinedPeriodStart,
      status: "FAILED",
      failureBucket: "SOFT",
      retryDecision: "RETRY_SCHEDULED",
      errorCode: "card_declined",
      declineCode: "insufficient_funds",
    },
  })
  await db.membershipBillingAttempt.create({
    data: {
      studioId: studio.id,
      clientId: client.id,
      clientBookingPlanId: declined.plan.id,
      providerBillingAgreementId: declined.agreement.id,
      billingPeriodStart: declinedPeriodStart,
      billingPeriodEnd: declinedPeriodEnd,
      attemptNumber: 2,
      scheduledFor: secondTry,
      status: "SCHEDULED",
    },
  })
  const retryState = await loadMembershipRenewalRetryState({ studioId: studio.id, clientId: client.id, planId: declined.plan.id })
  assert.equal(retryState?.kind, "retry_scheduled")
  assert.equal(retryState?.reason, "not enough funds on the card")
  assert.equal(retryState?.canRetryNow, true)
  const classType = reformer
  const link = await db.membershipArrangement.create({
    data: {
      studioId: studio.id,
      clientId: client.id,
      locationId: location.id,
      classTypeId: classType.id,
      existingPlanId: declined.plan.id,
      status: "OPENED",
      action: "RESTART_MEMBERSHIP",
      tokenHash: createHash("sha256").update(`link-${runId}`).digest("hex"),
      tokenLastFour: "abcd",
      offerId: "offer_8",
      offerLabel: "8 Class Membership",
      currency: "eur",
      membershipAmountMinor: 14_000,
      totalAmountMinor: 14_000,
      creditsPerInterval: 8,
      billingInterval: "week",
      billingIntervalCount: 4,
      startsAt: now,
      intervalEndsAt: new Date(now.getTime() + 28 * DAY),
      nextChargeAt: new Date(now.getTime() + 28 * DAY),
      offerSnapshot: {},
      expiresAt: new Date(now.getTime() + 7 * DAY),
    },
  })
  const blocked = await retryMembershipRenewalNow({ studioId: studio.id, clientId: client.id, planId: declined.plan.id, actor: staff })
  assert.ok(!blocked.ok && blocked.code === "payment_link_open", "no retry while a payment link for the same membership is open")
  // Paid through the link but held for a studio check: still no retry, or the member pays twice.
  const linkPayment = await db.payment.create({
    data: { studioId: studio.id, clientId: client.id, amount: 14_000, amountMinor: 14_000, currency: "eur", status: "SUCCEEDED", origin: "MEMBERSHIP", description: "8 Class Membership (link)", settledAt: now },
  })
  await db.membershipArrangement.update({ where: { id: link.id }, data: { status: "MANUAL_REVIEW", paymentId: linkPayment.id } })
  const blockedByReview = await retryMembershipRenewalNow({ studioId: studio.id, clientId: client.id, planId: declined.plan.id, actor: staff })
  assert.ok(!blockedByReview.ok && blockedByReview.code === "payment_link_open", "no retry while a paid link waits for a studio check")
  await db.membershipArrangement.update({ where: { id: link.id }, data: { status: "CANCELLED", cancelledAt: now, paymentId: null } })
  await db.payment.update({ where: { id: linkPayment.id }, data: { status: "REFUNDED" } })
  const retryCharges = provider.charges.length
  const retried = await retryMembershipRenewalNow({ studioId: studio.id, clientId: client.id, planId: declined.plan.id, actor: staff })
  assert.ok(retried.ok && retried.outcome === "paid", `retry should be paid: ${JSON.stringify(retried)}`)
  assert.equal(provider.charges.length, retryCharges + 1, "retry now takes exactly one payment")
  const renewed = await db.clientBookingPlan.findUniqueOrThrow({ where: { id: declined.plan.id } })
  assert.equal(renewed.status, "active")
  assert.equal(renewed.currentIntervalStart?.getTime(), declinedPeriodStart.getTime(), "the declined period is the one that got paid")
  assert.equal(renewed.nextChargeAt?.getTime(), declinedPeriodEnd.getTime())
  const retriedAgain = await retryMembershipRenewalNow({ studioId: studio.id, clientId: client.id, planId: declined.plan.id, actor: staff })
  assert.ok(!retriedAgain.ok && retriedAgain.code === "not_waiting", "nothing left to retry once paid")
  assert.equal(provider.charges.length, retryCharges + 1)

  // 4. A membership whose replacement link is being paid is not renewed meanwhile.
  const due = await renewingMembership("due", {
    status: "active",
    currentIntervalStart: new Date(now.getTime() - 28 * DAY),
    currentIntervalEnd: new Date(now.getTime() - 60_000),
    nextChargeAt: new Date(now.getTime() - 60_000),
  })
  await db.membershipArrangement.create({
    data: {
      studioId: studio.id,
      clientId: client.id,
      locationId: location.id,
      classTypeId: classType.id,
      existingPlanId: due.plan.id,
      status: "PROCESSING",
      action: "RESTART_MEMBERSHIP",
      tokenHash: createHash("sha256").update(`link-due-${runId}`).digest("hex"),
      tokenLastFour: "wxyz",
      offerId: "offer_8",
      offerLabel: "8 Class Membership",
      currency: "eur",
      membershipAmountMinor: 14_000,
      totalAmountMinor: 14_000,
      creditsPerInterval: 8,
      billingInterval: "week",
      billingIntervalCount: 4,
      startsAt: now,
      intervalEndsAt: new Date(now.getTime() + 28 * DAY),
      nextChargeAt: new Date(now.getTime() + 28 * DAY),
      offerSnapshot: {},
      expiresAt: new Date(now.getTime() + 7 * DAY),
    },
  })
  const guardCharges = provider.charges.length
  const guarded = await processDueProviderNeutralMembershipRebilling(5, { planId: due.plan.id, maxProviderCallsPerRun: 1 })
  assert.equal(guarded.claimed, 0, "the renewal waits while its replacement link is being paid")
  assert.equal(provider.charges.length, guardCharges)
  const dueLink = await db.membershipArrangement.findFirstOrThrow({ where: { existingPlanId: due.plan.id } })
  const dueLinkPayment = await db.payment.create({
    data: { studioId: studio.id, clientId: client.id, amount: 14_000, amountMinor: 14_000, currency: "eur", status: "SUCCEEDED", origin: "MEMBERSHIP", description: "8 Class Membership (link, in review)", settledAt: now },
  })
  await db.membershipArrangement.update({ where: { id: dueLink.id }, data: { status: "MANUAL_REVIEW", paymentId: dueLinkPayment.id } })
  const guardedReview = await processDueProviderNeutralMembershipRebilling(5, { planId: due.plan.id, maxProviderCallsPerRun: 1 })
  assert.equal(guardedReview.claimed, 0, "a paid link waiting for a studio check also holds the renewal")
  assert.equal(provider.charges.length, guardCharges)
  await db.membershipArrangement.update({ where: { id: dueLink.id }, data: { status: "CANCELLED", paymentId: null } })
  await db.payment.update({ where: { id: dueLinkPayment.id }, data: { status: "REFUNDED" } })
  const released = await processDueProviderNeutralMembershipRebilling(5, { planId: due.plan.id, maxProviderCallsPerRun: 1 })
  assert.equal(released.claimed, 1, "once no link holds it, the renewal goes ahead (the guard is not blocking everything)")
  assert.equal(provider.charges.length, guardCharges + 1)

  // 5. Automatic receipts: once each, from when the switch went on, not for cash.
  await db.payment.create({
    data: {
      studioId: studio.id,
      clientId: client.id,
      amount: 2_100,
      amountMinor: 2_100,
      currency: "eur",
      status: "SUCCEEDED",
      origin: "BOOKING",
      collectionMethod: "EXTERNAL",
      description: "Cash drop-in",
      settledAt: now,
    },
  })
  await db.studioFeatureSetting.create({
    data: { studioId: studio.id, key: "memberships.autoReceiptEmails", value: true, updatedById: owner.id },
  })
  await db.studioFeatureSetting.updateMany({
    where: { studioId: studio.id, key: "memberships.autoReceiptEmails" },
    data: { updatedAt: new Date(now.getTime() - 60 * 60_000) },
  })
  const firstRun = await processAutomaticPaymentReceipts({ now: new Date(), limit: 100 })
  const ourReceipts = await db.paymentReceipt.findMany({ where: { studioId: studio.id } })
  assert.equal(ourReceipts.length, 3, "the three renewal payments since the switch went on get receipts; cash, refunded and older ones don't")
  assert.ok(ourReceipts.every((row) => row.status === "SENT" && row.autoSentAt && row.sendCount === 1))
  assert.ok(firstRun.sent >= 3)
  await processAutomaticPaymentReceipts({ now: new Date(), limit: 100 })
  const afterSecondRun = await db.paymentReceipt.findMany({ where: { studioId: studio.id } })
  assert.ok(afterSecondRun.every((row) => row.sendCount === 1), "a second run sends nothing again")

  console.log("PASS: end pause now charges once and restarts the period; planned pauses cancel cleanly; retry now charges once and waits for open links; renewals wait while a replacement link is paid; automatic receipts send once")
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    resetPaymentProviderAccountRuntimeForTests()
    await db.$disconnect()
  })
