import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import {
  loadNextPeriodMembershipCreditSettings,
  resolveFailedPaymentGraceCutoff,
} from "@/lib/next-period-membership-credits"
import type Stripe from "stripe"
import { db } from "@/lib/db"
import { resyncMembershipExpiringAutomationJobsForClient, scheduleAutomationJobsForBookingCancelled } from "@/lib/automation-jobs"
import { resolveAccountScopedStripeCustomerId } from "@/lib/stripe-customer-logic"
import {
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntime,
  isBackupStripeMasterEnabled,
  isBackupStripeRequestedForStudio,
  isStripeProcessorChargeEnabledForStudio,
  normalizeStripeProcessor,
  STRIPE_PROCESSOR_BACKUP,
  STRIPE_PROCESSOR_PRIMARY,
  verifyStripeProcessorCanCharge,
  type StripeProcessor,
} from "@/lib/stripe-payment-processor"
import {
  BACKUP_ONE_TIME_PLAN_MESSAGE,
  resolvePaymentBackedPlanRenewalPolicy,
} from "@/lib/payment-backed-plan-renewal-policy"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { sendSystemTemplateEmail } from "@/lib/email"
import {
  classifyMembershipPaymentFailure,
  decideMembershipFailureAction,
  MEMBERSHIP_BILLING_MAX_RETRIES,
  MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS,
  MEMBERSHIP_RETRY_WINDOW_HOURS,
  resolveMembershipBillingPeriodEnd,
  membershipRenewalFailureIsMemberSide,
  membershipRetryScheduledAt,
  resolveMembershipRetrySweep,
  type MembershipBillingAttemptNumber,
  type MembershipFailureClassification,
} from "@/lib/membership-dunning"
import {
  assessLegacyMembershipRebillingSafety,
  LEGACY_MEMBERSHIP_REBILLING_QUARANTINE_MESSAGE,
  sameLegacyMembershipRebillingChargeIdentity,
  type LegacyMembershipRebillingSafety,
} from "@/lib/legacy-membership-rebilling-safety"
import {
  buildLegacyPackRenewalClaim,
  legacyPackRenewalPaymentMatchesClaim,
  parseLegacyPackRenewalClaim,
  sameLegacyPackRenewalClaim,
  type LegacyPackRenewalClaim,
} from "@/lib/legacy-pack-renewal-safety"
import {
  decrementClientCredits,
  expireClientCreditGrants,
  findAutoRenewPackPlanForCreditBalance,
  getClientCreditBalance,
  grantClientCredits,
  reverseClientCreditDebitForBooking,
  usesLocationScopedCredits,
} from "@/lib/location-scoped-credits"
import type {
  PaymentProviderName,
  ProviderPaymentResult,
} from "@/lib/payments/provider-types"
import { boundedRecurringBillingProviderCallBudget } from "@/lib/payments/recurring-billing-provider-call-budget"
import {
  cancelProviderManagedBookingPlanSubscription,
  ProviderBookingPlanSubscriptionCancellationError,
} from "@/lib/payments/provider-booking-plan-subscription-cancellation"
import { resolveSingleProviderBillingAuthority } from "@/lib/payments/provider-billing-authority"
import { providerNeutralFutureMembershipRenewalIsRunnable } from "@/lib/payments/provider-future-membership-reservation"
import { providerPaymentInfrastructureEnabled } from "@/lib/payments/provider-infrastructure-rollout"
import { paymentLocationScopeKey } from "@/lib/payments/payment-routing"
import { providerAccountSettlementTransition } from "@/lib/payments/provider-switch-safety"
import { providerMembershipRenewalBlocksCancellation } from "@/lib/payments/provider-recurring-billing-safety"
import { getAppBaseUrl } from "@/lib/studio-links"

export type MembershipBookingTx = Pick<
  Prisma.TransactionClient,
  "$queryRaw" | "booking" | "clientBookingPlan" | "clientCreditGrant" | "clientCreditLedger" | "clientLocationCreditBalance" | "client" | "payment" | "paymentRefund" | "studio" | "studioAppConfig"
>

type BookingPlanWriteTx = Pick<
  Prisma.TransactionClient,
  "$queryRaw" | "clientBookingPlan"
>

type BookingPlanUpsertOptions = {
  tx?: BookingPlanWriteTx
}

type BookingPlanOfferIdentityCandidate = {
  id: string
  metadata: Prisma.JsonValue | null
}

function selectExistingClientBookingPlanByOfferIdentity<
  T extends BookingPlanOfferIdentityCandidate,
>(input: {
  candidates: T[]
  offerId?: string | null
  identityLabel: string
  isLegacyCompatible: (candidate: T) => boolean
}) {
  const requestedOfferId = input.offerId?.trim() || null
  const storedOfferId = (candidate: T) => {
    if (!candidate.metadata || typeof candidate.metadata !== "object" || Array.isArray(candidate.metadata)) {
      return null
    }
    const value = candidate.metadata.offerId
    return typeof value === "string" && value.trim() ? value.trim() : null
  }

  if (requestedOfferId) {
    const exactOffer = input.candidates.find(
      (candidate) => storedOfferId(candidate) === requestedOfferId
    )
    if (exactOffer) return exactOffer
  }

  const compatibleFallbackPlans = input.candidates.filter(
    (candidate) =>
      (!requestedOfferId || !storedOfferId(candidate)) &&
      input.isLegacyCompatible(candidate)
  )
  if (compatibleFallbackPlans.length > 1) {
    throw new Error(
      `Multiple compatible active ${input.identityLabel} plans cannot be distinguished by offer ID. Refusing to overwrite one or create another plan.`
    )
  }
  return compatibleFallbackPlans[0] || null
}

function mergeBookingPlanOfferMetadata(
  metadata: Prisma.JsonValue | null | undefined,
  input: { offerId?: string | null; expiresAfterDays?: number | null }
) {
  const merged = (
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? { ...metadata }
      : {}
  ) as Record<string, Prisma.JsonValue>
  const offerId = input.offerId?.trim()
  if (offerId) merged.offerId = offerId
  if (
    typeof input.expiresAfterDays === "number" &&
    Number.isFinite(input.expiresAfterDays) &&
    input.expiresAfterDays > 0
  ) {
    merged.expiresAfterDays = Math.round(input.expiresAfterDays)
  }
  return Object.keys(merged).length > 0
    ? (merged as Prisma.InputJsonObject)
    : undefined
}

function bookingPlanTextMatches(left: string | null, right: string) {
  return (left || "").trim().toLowerCase() === right.trim().toLowerCase()
}

function bookingPlanMoneyMatches(
  candidate: { pricePerCycle: number | null; currency: string },
  input: { pricePerCycle: number; currency: string }
) {
  return (
    normalizeCurrencyCode(candidate.currency) === normalizeCurrencyCode(input.currency) &&
    typeof candidate.pricePerCycle === "number" &&
    Number.isFinite(candidate.pricePerCycle) &&
    toMinorCurrencyAmount(candidate.pricePerCycle, candidate.currency) ===
      toMinorCurrencyAmount(input.pricePerCycle, input.currency)
  )
}

function legacyPackPlanMatchesOffer(
  candidate: {
    creditsPerRenewal: number | null
    pricePerCycle: number | null
    currency: string
    classTypeName: string | null
    metadata: Prisma.JsonValue | null
  },
  input: UpsertPackPlanInput
) {
  if (
    candidate.creditsPerRenewal !== input.creditsPerRenewal ||
    !bookingPlanTextMatches(candidate.classTypeName, input.classTypeName) ||
    !bookingPlanMoneyMatches(candidate, input)
  ) {
    return false
  }

  const requestedOfferId = input.offerId?.trim() || null
  if (!requestedOfferId) return true
  const metadata =
    candidate.metadata && typeof candidate.metadata === "object" && !Array.isArray(candidate.metadata)
      ? candidate.metadata
      : null
  const storedExpiryValue = metadata?.expiresAfterDays
  const hasStoredExpiry = storedExpiryValue !== undefined && storedExpiryValue !== null
  const storedExpiry = Number(storedExpiryValue)
  const requestedExpiry = Number(input.expiresAfterDays)

  if (
    typeof input.expiresAfterDays === "number" &&
    Number.isFinite(requestedExpiry) &&
    requestedExpiry > 0
  ) {
    return !hasStoredExpiry ||
      (Number.isFinite(storedExpiry) && Math.round(storedExpiry) === Math.round(requestedExpiry))
  }

  return !hasStoredExpiry
}

function legacyRecurringPlanMatchesOffer(
  candidate: {
    creditsPerInterval: number | null
    pricePerCycle: number | null
    currency: string
    billingInterval: string | null
    billingIntervalCount: number | null
    classTypeName: string | null
  },
  input: UpsertRecurringPlanInput
) {
  return (
    candidate.creditsPerInterval === input.creditsPerInterval &&
    candidate.billingInterval === input.billingInterval &&
    candidate.billingIntervalCount === input.billingIntervalCount &&
    bookingPlanTextMatches(candidate.classTypeName, input.classTypeName) &&
    bookingPlanMoneyMatches(candidate, input)
  )
}

function bookingPlanProcessorIdentitySql(processor: StripeProcessor) {
  return processor === STRIPE_PROCESSOR_BACKUP
    ? Prisma.sql`"stripeProcessor" = ${STRIPE_PROCESSOR_BACKUP}`
    : Prisma.sql`("stripeProcessor" = ${STRIPE_PROCESSOR_PRIMARY} OR "stripeProcessor" IS NULL)`
}

type BillingInterval = "week" | "month"

const MEMBERSHIP_REBILL_MAX_RETRIES = MEMBERSHIP_BILLING_MAX_RETRIES

type UpsertPackPlanInput = {
  studioId: string
  clientId: string
  classTypeName: string
  teacherName: string
  locationName: string
  creditsPerRenewal: number
  pricePerCycle: number
  currency: string
  stripePaymentMethodId: string
  stripeConnectedAccountId?: string | null
  stripeCustomerId?: string | null
  stripeProcessor?: StripeProcessor
  locationId?: string | null
  expiresAfterDays?: number | null
  offerId?: string | null
}

type UpsertRecurringPlanInput = {
  studioId: string
  clientId: string
  classTypeName: string
  teacherName: string
  locationName: string
  pricePerCycle: number
  currency: string
  stripePaymentMethodId?: string | null
  stripeConnectedAccountId?: string | null
  stripeCustomerId?: string | null
  stripeProcessor?: StripeProcessor
  nextChargeAt: Date | null
  locationId?: string | null
  title: string
  description: string
  billingInterval: BillingInterval
  billingIntervalCount: number
  creditsPerInterval: number
  currentIntervalStart: Date
  currentIntervalEnd: Date
  offerId?: string | null
}

function parseDisabledBillingStudios() {
  const configured = process.env.INTERNAL_REBILLING_DISABLED_STUDIOS
  const source = configured === undefined ? "reformed" : configured
  return new Set(
    source
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  )
}

function parseConfiguredBillingStudios(value: string | undefined) {
  return new Set(
    String(value || "")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  )
}

function positiveIntegerEnvironmentValue(name: string, fallback: number, maximum: number) {
  const parsed = Number(process.env[name])
  return Number.isSafeInteger(parsed) && parsed > 0
    ? Math.min(parsed, maximum)
    : fallback
}

export function internalRebillingSafetyConfig() {
  return {
    allowAllStudios: process.env.INTERNAL_REBILLING_ALLOW_ALL_STUDIOS === "true",
    allowedStudios: parseConfiguredBillingStudios(
      process.env.INTERNAL_REBILLING_ALLOWED_STUDIOS
    ),
    initialDueWindowHours: positiveIntegerEnvironmentValue(
      "INTERNAL_REBILLING_INITIAL_DUE_WINDOW_HOURS",
      24,
      24
    ),
    maxProviderCallsPerRun: positiveIntegerEnvironmentValue(
      "INTERNAL_REBILLING_MAX_PROVIDER_CALLS_PER_RUN",
      5,
      50
    ),
    maxAmountMinor: positiveIntegerEnvironmentValue(
      "INTERNAL_REBILLING_MAX_AMOUNT_MINOR",
      25_000,
      10_000_000
    ),
  }
}

export function resolveInternalRebillingAccess(studio: { id: string; subdomain?: string | null }) {
  if (process.env.INTERNAL_REBILLING_ENABLED !== "true") {
    return { ok: false as const, reason: "internal_rebilling_disabled" as const }
  }

  const disabledStudios = parseDisabledBillingStudios()
  if (disabledStudios.has(studio.id.toLowerCase()) || (studio.subdomain && disabledStudios.has(studio.subdomain.toLowerCase()))) {
    return { ok: false as const, reason: "studio_rebilling_disabled" as const }
  }

  const safety = internalRebillingSafetyConfig()
  if (
    !safety.allowAllStudios &&
    !safety.allowedStudios.has(studio.id.toLowerCase()) &&
    !(studio.subdomain && safety.allowedStudios.has(studio.subdomain.toLowerCase()))
  ) {
    return { ok: false as const, reason: "studio_rebilling_not_allowlisted" as const }
  }

  return { ok: true as const }
}

function addBillingInterval(start: Date, interval: string | null | undefined, count: number | null | undefined) {
  const next = new Date(start)
  const intervalCount = Number.isFinite(Number(count)) && Number(count) > 0 ? Math.round(Number(count)) : 1
  if (interval === "month") {
    next.setMonth(next.getMonth() + intervalCount)
    return next
  }
  next.setDate(next.getDate() + intervalCount * 7)
  return next
}

function addDays(start: Date, days: number | null | undefined) {
  if (!days || !Number.isFinite(days) || days <= 0) return null
  const next = new Date(start)
  next.setDate(next.getDate() + Math.round(days))
  return next
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

type MembershipRebillingState = {
  intervalStart: string
  failedAttempts: number
  firstFailedAt: string
  lastFailedAt: string
  nextRetryAt: string | null
  finalFailureAt?: string | null
  lastFailureMessage?: string | null
}

export type MembershipPauseState = {
  intervalStart: string
  intervalEnd: string
  requestedAt: string
  periodOffset: number
  reason?: string | null
}

export function readMembershipPauseState(metadata: Prisma.JsonValue | null | undefined): MembershipPauseState | null {
  if (!isRecord(metadata) || !isRecord(metadata.membershipPause)) return null
  const state = metadata.membershipPause
  const intervalStart = typeof state.intervalStart === "string" ? state.intervalStart : null
  const intervalEnd = typeof state.intervalEnd === "string" ? state.intervalEnd : null
  if (!intervalStart || !intervalEnd) return null

  const intervalStartDate = new Date(intervalStart)
  const intervalEndDate = new Date(intervalEnd)
  if (Number.isNaN(intervalStartDate.getTime()) || Number.isNaN(intervalEndDate.getTime())) return null
  if (intervalEndDate <= intervalStartDate) return null

  const periodOffset = Number(state.periodOffset)
  return {
    intervalStart,
    intervalEnd,
    requestedAt: typeof state.requestedAt === "string" ? state.requestedAt : new Date(0).toISOString(),
    periodOffset: Number.isFinite(periodOffset) && periodOffset >= 0 ? Math.trunc(periodOffset) : 0,
    reason: typeof state.reason === "string" ? state.reason : null,
  }
}

function mergeMembershipPauseState(
  metadata: Prisma.JsonValue | null | undefined,
  state: MembershipPauseState | null
): Prisma.InputJsonValue {
  const base = isRecord(metadata) ? { ...metadata } : {}
  if (!state) {
    delete base.membershipPause
    return base as Prisma.InputJsonObject
  }
  return {
    ...base,
    membershipPause: state,
  } as Prisma.InputJsonObject
}

function isPauseForInterval(state: MembershipPauseState | null, intervalStart: Date, intervalEnd: Date) {
  if (!state) return false
  return new Date(state.intervalStart).getTime() === intervalStart.getTime() &&
    new Date(state.intervalEnd).getTime() === intervalEnd.getTime()
}

function readStoredMembershipRebillingState(
  metadata: Prisma.JsonValue | null | undefined
): MembershipRebillingState | null {
  if (!isRecord(metadata) || !isRecord(metadata.membershipRebilling)) return null
  const state = metadata.membershipRebilling
  const stateIntervalStart = typeof state.intervalStart === "string" ? state.intervalStart : null
  if (!stateIntervalStart || Number.isNaN(new Date(stateIntervalStart).getTime())) return null

  const failedAttempts = Number(state.failedAttempts)
  return {
    intervalStart: stateIntervalStart,
    failedAttempts: Number.isFinite(failedAttempts) && failedAttempts > 0 ? Math.trunc(failedAttempts) : 0,
    firstFailedAt: typeof state.firstFailedAt === "string" ? state.firstFailedAt : new Date(0).toISOString(),
    lastFailedAt: typeof state.lastFailedAt === "string" ? state.lastFailedAt : new Date(0).toISOString(),
    nextRetryAt: typeof state.nextRetryAt === "string" ? state.nextRetryAt : null,
    finalFailureAt: typeof state.finalFailureAt === "string" ? state.finalFailureAt : null,
    lastFailureMessage: typeof state.lastFailureMessage === "string" ? state.lastFailureMessage : null,
  }
}

function readMembershipRebillingState(
  metadata: Prisma.JsonValue | null | undefined,
  intervalStart: Date
): MembershipRebillingState | null {
  const state = readStoredMembershipRebillingState(metadata)
  return state?.intervalStart === intervalStart.toISOString() ? state : null
}

function mergeMembershipRebillingState(
  metadata: Prisma.JsonValue | null | undefined,
  state: MembershipRebillingState | null
): Prisma.InputJsonValue {
  const base = isRecord(metadata) ? { ...metadata } : {}
  if (!state) {
    delete base.membershipRebilling
    return base as Prisma.InputJsonObject
  }
  return {
    ...base,
    membershipRebilling: state,
  } as Prisma.InputJsonObject
}

export function resolveMembershipRebillingAttempt(input: {
  metadata?: Prisma.JsonValue | null
  intervalStart: Date
  now: Date
}) {
  const state = readMembershipRebillingState(input.metadata, input.intervalStart)
  const failedAttempts = state?.failedAttempts || 0
  return {
    attemptNumber: failedAttempts + 1,
    failedAttempts,
    retriesRemainingBeforeAttempt: Math.max(0, MEMBERSHIP_REBILL_MAX_RETRIES - failedAttempts),
    isRetry: failedAttempts > 0,
    isFinalRetryAttempt: failedAttempts === MEMBERSHIP_REBILL_MAX_RETRIES,
    nextRetryAt: state?.nextRetryAt ? new Date(state.nextRetryAt) : input.now,
    state,
  }
}

export function isMembershipRebillingDue(input: {
  status: string
  nextChargeAt: Date | null
  currentIntervalStart?: Date | null
  currentIntervalEnd?: Date | null
  failedBillingAt?: Date | null
  lastBillingAttemptAt?: Date | null
  metadata?: Prisma.JsonValue | null
  now: Date
  staleBillingCutoff: Date
  pendingRetryCutoff?: Date
  initialDueWindowHours?: number
}) {
  if (input.status === "billing") {
    if (
      input.lastBillingAttemptAt &&
      input.lastBillingAttemptAt >= input.staleBillingCutoff
    ) {
      return false
    }
  }
  if (
    input.status === "pending_payment" &&
    input.pendingRetryCutoff &&
    input.lastBillingAttemptAt &&
    input.lastBillingAttemptAt > input.pendingRetryCutoff
  ) {
    return false
  }

  return assessLegacyMembershipRebillingSafety({
    plan: input,
    now: input.now,
    initialDueWindowHours: input.initialDueWindowHours ?? 24,
  }).eligible
}

function resolveMembershipBillingAttemptInterval(plan: {
  status: string
  nextChargeAt: Date | null
  currentIntervalStart: Date | null
  currentIntervalEnd: Date | null
  failedBillingAt: Date | null
  billingInterval: string | null
  billingIntervalCount: number | null
  metadata?: Prisma.JsonValue | null
}) {
  const storedState = readStoredMembershipRebillingState(plan.metadata)
  const intervalStart =
    plan.status === "pending_payment"
      ? storedState
        ? new Date(storedState.intervalStart)
        : plan.failedBillingAt || plan.nextChargeAt || plan.currentIntervalStart
      : plan.nextChargeAt
  if (!intervalStart) return null

  // The current interval ends when the unpaid interval starts. Reusing it on a
  // retry would create a zero-length grant that expires as soon as it settles.
  // Derive the unpaid interval end from its original start and cadence; only
  // use a later persisted end as a legacy fallback when cadence is missing.
  const intervalEnd = resolveMembershipBillingPeriodEnd({
    billingPeriodStart: intervalStart,
    billingInterval: plan.billingInterval,
    billingIntervalCount: plan.billingIntervalCount,
    fallbackEnd: plan.status === "pending_payment" ? plan.currentIntervalEnd : null,
  })

  return { intervalStart, intervalEnd }
}

function buildMembershipFailureState(input: {
  metadata?: Prisma.JsonValue | null
  intervalStart: Date
  now: Date
  message: string
  attemptNumber: MembershipBillingAttemptNumber
  classification: MembershipFailureClassification
}) {
  const existing = readMembershipRebillingState(input.metadata, input.intervalStart)
  const failedAttempts = input.attemptNumber
  const firstFailedAt = existing?.firstFailedAt && existing.firstFailedAt !== new Date(0).toISOString()
    ? existing.firstFailedAt
    : input.now.toISOString()
  const action = decideMembershipFailureAction({
    classification: input.classification,
    attemptNumber: input.attemptNumber,
    originalFailureAt: new Date(firstFailedAt),
  })
  const finalFailure = action.nextRetryAt === null

  return {
    finalFailure,
    action,
    state: {
      intervalStart: input.intervalStart.toISOString(),
      failedAttempts,
      firstFailedAt,
      lastFailedAt: input.now.toISOString(),
      nextRetryAt: action.nextRetryAt?.toISOString() || null,
      finalFailureAt: finalFailure ? input.now.toISOString() : null,
      lastFailureMessage: input.message,
    } satisfies MembershipRebillingState,
  }
}

function extractMembershipPaymentFailure(
  paymentIntent: Stripe.PaymentIntent,
  outcomeTypeOverride?: string | null
) {
  const paymentError = paymentIntent.last_payment_error
  const outcomeCharge =
    paymentError?.charge && typeof paymentError.charge !== "string"
      ? paymentError.charge
      : paymentIntent.latest_charge && typeof paymentIntent.latest_charge !== "string"
        ? paymentIntent.latest_charge
        : null
  const classification = classifyMembershipPaymentFailure({
    declineCode: paymentError?.decline_code || null,
    errorCode:
      paymentError?.code ||
      (paymentIntent.status === "requires_action" ? "authentication_required" : null),
    outcomeType: outcomeTypeOverride || outcomeCharge?.outcome?.type || null,
    warn: (message, context) => console.warn(message, {
      paymentIntentId: paymentIntent.id,
      ...context,
    }),
  })
  return {
    classification,
    stripePaymentIntentId: paymentIntent.id,
    stripeChargeId: outcomeCharge?.id || null,
    message: paymentError?.message || `Membership renewal requires action (${paymentIntent.status}).`,
  }
}

function extractPaymentIntentFromStripeError(error: unknown) {
  if (!isRecord(error) || !isRecord(error.raw)) return null
  const paymentIntent = error.raw.payment_intent
  if (!paymentIntent || typeof paymentIntent !== "object") return null
  return paymentIntent as Stripe.PaymentIntent
}

export async function sendMembershipDunningMemberNotification(billingAttemptId: string) {
  const attempt = await db.membershipBillingAttempt.findUnique({
    where: { id: billingAttemptId },
    include: {
      client: { select: { email: true, firstName: true, lastName: true } },
      studio: { select: { name: true, subdomain: true } },
      clientBookingPlan: {
        select: { title: true, pricePerCycle: true, currency: true },
      },
      payment: { select: { failureMessage: true } },
    },
  })
  if (
    !attempt ||
    attempt.memberNotificationSentAt ||
    !attempt.retryDecision ||
    ![
      "PAYMENT_METHOD_REQUIRED",
      "AUTHENTICATION_REQUIRED",
      "SUBSCRIPTION_PAUSED",
      "MANUAL_REVIEW_REQUIRED",
    ].includes(attempt.retryDecision)
  ) {
    return
  }

  const failureReason =
    attempt.retryDecision === "AUTHENTICATION_REQUIRED"
      ? "Your bank needs you to confirm the payment, or the saved card needs replacing."
      : attempt.retryDecision === "SUBSCRIPTION_PAUSED"
        ? "We tried a few times but couldn't take the payment, so automatic renewal is paused for now."
        : attempt.retryDecision === "MANUAL_REVIEW_REQUIRED"
          ? membershipRenewalFailureIsMemberSide(attempt)
            ? "Your saved payment method was declined for this renewal. Please add a new payment method to keep your membership."
            : "Automatic renewal is on hold until the studio checks your membership. Nothing extra was charged."
        : "Your saved card can't be used for this membership any more."
  const baseUrl = getAppBaseUrl()
  const updatePaymentUrl = `${baseUrl}/${encodeURIComponent(attempt.studio.subdomain)}/account?tab=subscriptions&billingAction=${encodeURIComponent(attempt.clientBookingPlanId)}`
  const price = attempt.clientBookingPlan.pricePerCycle
  // "€60.00" (a dash when the plan has no price on record).
  const amount = typeof price === "number"
    ? new Intl.NumberFormat("en-IE", {
        style: "currency",
        currency: normalizeCurrencyCode(attempt.clientBookingPlan.currency).toUpperCase(),
      }).format(price)
    : "—"
  const result = await sendSystemTemplateEmail({
    studioId: attempt.studioId,
    templateType: "PAYMENT_FAILED",
    to: attempt.client.email,
    variables: {
      firstName: attempt.client.firstName,
      lastName: attempt.client.lastName,
      amount,
      failureReason,
      updatePaymentUrl,
      studioName: attempt.studio.name,
    },
    idempotencyKey: `membership-dunning:${attempt.id}:${attempt.retryDecision}`,
  })
  if (!result.success) {
    console.error("Failed to send membership dunning action email", {
      billingAttemptId: attempt.id,
      decision: attempt.retryDecision,
      error: result.error,
    })
    return
  }
  await db.membershipBillingAttempt.updateMany({
    where: { id: attempt.id, memberNotificationSentAt: null },
    data: {
      memberNotificationSentAt: new Date(),
      memberNotificationMessageId: result.messageId || null,
    },
  })
}

function resolveNextMembershipInterval(plan: {
  nextChargeAt: Date | null
  billingInterval: string | null
  billingIntervalCount: number | null
}) {
  if (!plan.nextChargeAt || !plan.billingInterval || !plan.billingIntervalCount) return null
  const intervalStart = plan.nextChargeAt
  return {
    intervalStart,
    intervalEnd: addBillingInterval(intervalStart, plan.billingInterval, plan.billingIntervalCount),
  }
}

type FutureMembershipReservation = {
  planId: string
  planTitle: string
  intervalStart: Date
  intervalEnd: Date
  creditsPerInterval: number
  reservedCredits: number
  remainingFutureCredits: number
}

type FutureMembershipReservationStudio = {
  id: string
  subdomain?: string | null
  backupStripeEnabled?: boolean | null
  stripeChargesEnabled?: boolean | null
  locationScopedCreditsEnabled?: boolean | null
}

type FutureMembershipPlanPreview = FutureMembershipReservation & {
  locationId: string | null
  locationName: string | null
  currentIntervalEnd: Date | null
}

export const FUTURE_MEMBERSHIP_CURRENT_REALLOCATION_REASON =
  "membership_future_booking_reallocated_current"
export const FUTURE_MEMBERSHIP_CURRENT_REALLOCATION_SOURCE =
  "future_membership_current_first_reallocation_v1"

export type FutureMembershipCurrentReallocationResult =
  | {
      kind: "REALLOCATED"
      bookingId: string
      balanceAfter: number
    }
  | {
      kind: "ALREADY_REALLOCATED"
      bookingId: string | null
    }

function futureMembershipOffSessionRouteLockKey(input: {
  studioId: string
  environment: "LIVE" | "SANDBOX"
  locationId: string | null
  currency: string
}) {
  return [
    input.studioId,
    input.environment,
    paymentLocationScopeKey(input.locationId),
    normalizeCurrencyCode(input.currency),
    "OFF_SESSION",
  ].join(":")
}

const futureMembershipProviderAuthoritySelect = {
  id: true,
  version: true,
  studioId: true,
  clientBookingPlanId: true,
  vaultSubscriberId: true,
  vaultBundleSubscriptionId: true,
  providerAccountId: true,
  providerCustomerId: true,
  providerPaymentMethodId: true,
  storedPaymentMandateId: true,
  billingMode: true,
  externalSubscriptionId: true,
  status: true,
  effectiveFrom: true,
  effectiveUntil: true,
  currentPeriodStart: true,
  currentPeriodEnd: true,
  cancelAtPeriodEnd: true,
  canceledAt: true,
  providerAccount: {
    select: {
      id: true,
      studioId: true,
      provider: true,
      environment: true,
      externalMerchantAccountId: true,
      ownership: true,
      connectionType: true,
      status: true,
      acceptsNewPayments: true,
      defaultCurrency: true,
      supportedCurrencies: true,
      metadata: true,
      disabledAt: true,
      credentialVersions: {
        select: {
          id: true,
          providerAccountId: true,
          authScheme: true,
          status: true,
          validFrom: true,
          expiresAt: true,
          revokedAt: true,
        },
      },
      capabilities: {
        select: { capability: true, status: true },
      },
      routes: {
        where: { purpose: "OFF_SESSION" },
        select: {
          id: true,
          studioId: true,
          providerAccountId: true,
          locationId: true,
          locationScopeKey: true,
          currency: true,
          purpose: true,
          environment: true,
          version: true,
          status: true,
          requiredCapabilities: true,
          effectiveFrom: true,
          effectiveUntil: true,
        },
      },
    },
  },
  providerCustomer: {
    select: {
      id: true,
      providerAccountId: true,
      studioId: true,
      clientId: true,
      externalCustomerId: true,
      status: true,
    },
  },
  providerPaymentMethod: {
    select: {
      id: true,
      providerAccountId: true,
      providerCustomerId: true,
      studioId: true,
      clientId: true,
      externalPaymentMethodId: true,
      status: true,
      reusable: true,
      revokedAt: true,
      deletedAt: true,
    },
  },
  storedPaymentMandate: {
    select: {
      id: true,
      providerAccountId: true,
      providerCustomerId: true,
      providerPaymentMethodId: true,
      studioId: true,
      clientId: true,
      usage: true,
      status: true,
      consentVersion: true,
      termsTextHash: true,
      consentedAt: true,
      expiresAt: true,
      revokedAt: true,
      supersededById: true,
      initialPaymentId: true,
      initialProviderTransactionId: true,
      setupPaymentOperationId: true,
      initialPayment: {
        select: {
          id: true,
          studioId: true,
          clientId: true,
          status: true,
          provider: true,
          providerAccountId: true,
          providerTransactionId: true,
          providerCustomerRefId: true,
          providerPaymentMethodRefId: true,
          refunds: {
            where: { status: { notIn: ["FAILED", "CANCELED"] } },
            select: { id: true },
          },
          paymentOperations: {
            where: {
              type: "CREATE_PAYMENT",
              status: "SUCCEEDED",
              credentialVersionId: { not: null },
            },
            select: {
              id: true,
              studioId: true,
              providerAccountId: true,
              providerResourceId: true,
              credentialVersion: {
                select: { providerAccountId: true },
              },
            },
          },
        },
      },
      setupPaymentOperation: {
        select: {
          id: true,
          type: true,
          status: true,
          studioId: true,
          providerAccountId: true,
          providerResourceId: true,
          requestMetadata: true,
          responseMetadata: true,
          credentialVersion: {
            select: { providerAccountId: true },
          },
        },
      },
    },
  },
} satisfies Prisma.ProviderBillingAgreementSelect

function hasRunnableMembershipRenewalDetails(
  plan: {
    id: string
    studioId: string
    clientId: string
    kind: string
    stripeProcessor: string
    stripeSubscriptionId: string | null
    pricePerCycle: number | null
    stripePaymentMethodId: string | null
    stripeConnectedAccountId: string | null
    stripeCustomerId: string | null
    currency: string
    locationId: string | null
    currentIntervalStart: Date | null
    currentIntervalEnd: Date | null
    nextChargeAt: Date | null
    billingInterval: string | null
    billingIntervalCount: number | null
    providerBillingAgreements: Prisma.ProviderBillingAgreementGetPayload<{
      select: typeof futureMembershipProviderAuthoritySelect
    }>[]
  },
  input: {
    studio: FutureMembershipReservationStudio
    reservationIntervalStart: Date
    checkedAt: Date
  }
) {
  const priceMinor =
    typeof plan.pricePerCycle === "number" &&
    Number.isFinite(plan.pricePerCycle)
      ? toMinorCurrencyAmount(plan.pricePerCycle, plan.currency)
      : null
  const hasValidTerms = Boolean(
    input.reservationIntervalStart > input.checkedAt &&
      priceMinor &&
      priceMinor > 0 &&
      priceMinor <= internalRebillingSafetyConfig().maxAmountMinor &&
      plan.pricePerCycle &&
      plan.pricePerCycle > 0 &&
      (plan.billingInterval === "week" || plan.billingInterval === "month") &&
      plan.billingIntervalCount &&
      plan.billingIntervalCount > 0
  )
  if (!hasValidTerms) return false

  const legacyPrimaryStripe =
    plan.stripeProcessor === STRIPE_PROCESSOR_PRIMARY &&
    plan.stripeSubscriptionId === null &&
    plan.providerBillingAgreements.length === 0 &&
    plan.stripePaymentMethodId?.startsWith("pm_") &&
    plan.stripeConnectedAccountId?.startsWith("acct_") &&
    isStripeProcessorChargeEnabledForStudio(
      STRIPE_PROCESSOR_PRIMARY,
      {
        backupStripeEnabled: input.studio.backupStripeEnabled === true,
        stripeChargesEnabled: input.studio.stripeChargesEnabled,
      }
    )
  if (legacyPrimaryStripe) return true

  if (!providerPaymentInfrastructureEnabled()) return false

  return providerNeutralFutureMembershipRenewalIsRunnable({
    plan,
    reservationIntervalStart: input.reservationIntervalStart,
    checkedAt: input.checkedAt,
  })
}

export function canOfferFutureMembershipReservations(
  studio: FutureMembershipReservationStudio
) {
  return (
    providerPaymentInfrastructureEnabled() &&
    resolveInternalRebillingAccess(studio).ok
  )
}

async function countFutureMembershipReservations(
  tx: Pick<Prisma.TransactionClient, "clientCreditLedger">,
  input: {
    studioId: string
    clientId: string
    planId: string
    intervalStart: Date
    intervalEnd?: Date | null
  }
) {
  return tx.clientCreditLedger.count({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      clientBookingPlanId: input.planId,
      reason: "membership_future_booking",
      booking: {
        status: { not: "CANCELLED" },
        classSession: {
          startTime: {
            gte: input.intervalStart,
            ...(input.intervalEnd ? { lt: input.intervalEnd } : {}),
          },
        },
      },
    },
  })
}

export async function listAvailableFutureMembershipCreditPlans(
  tx: Pick<Prisma.TransactionClient, "clientBookingPlan" | "clientCreditLedger" | "studioAppConfig">,
  input: {
    studio: FutureMembershipReservationStudio
    studioId: string
    clientId: string
    locationId?: string | null
    now?: Date
  }
): Promise<FutureMembershipPlanPreview[]> {
  const now = input.now || new Date()
  if (!canOfferFutureMembershipReservations(input.studio)) return []
  const settings = await loadNextPeriodMembershipCreditSettings(tx, input.studioId)
  if (!settings.enabled) return []

  const locationScoped = usesLocationScopedCredits(input.studio)

  const plans = await tx.clientBookingPlan.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      kind: "MEMBERSHIP",
      status: "active",
      autoRenew: true,
      creditsPerInterval: { gt: 0 },
      nextChargeAt: { gt: now },
      stripeSubscriptionId: null,
      pricePerCycle: { gt: 0 },
      billingInterval: { in: ["week", "month"] },
      billingIntervalCount: { gt: 0 },
      OR: [
        {
          stripeProcessor: STRIPE_PROCESSOR_PRIMARY,
          stripePaymentMethodId: { not: null },
          stripeConnectedAccountId: { not: null },
          providerBillingAgreements: { none: {} },
        },
        {
          stripeProcessor: "PROVIDER_NEUTRAL",
          stripePaymentMethodId: null,
          stripeConnectedAccountId: null,
          stripeCustomerId: null,
          providerBillingAgreements: { some: {} },
        },
      ],
      ...(locationScoped && input.locationId ? { locationId: input.locationId } : {}),
    },
    orderBy: { nextChargeAt: "asc" },
    select: {
      id: true,
      studioId: true,
      clientId: true,
      kind: true,
      title: true,
      locationId: true,
      locationName: true,
      creditsPerInterval: true,
      currentIntervalEnd: true,
      nextChargeAt: true,
      billingInterval: true,
      billingIntervalCount: true,
      pricePerCycle: true,
      currency: true,
      stripeProcessor: true,
      stripeSubscriptionId: true,
      stripePaymentMethodId: true,
      stripeConnectedAccountId: true,
      stripeCustomerId: true,
      currentIntervalStart: true,
      metadata: true,
      providerBillingAgreements: {
        orderBy: [
          { version: "desc" },
          { createdAt: "desc" },
          { id: "desc" },
        ],
        select: futureMembershipProviderAuthoritySelect,
      },
    },
  })

  const availablePlans: FutureMembershipPlanPreview[] = []
  for (const plan of plans) {
    const interval = resolveNextMembershipInterval(plan)
    if (!interval || !plan.creditsPerInterval) continue
    if (
      !hasRunnableMembershipRenewalDetails(plan, {
        studio: input.studio,
        reservationIntervalStart: interval.intervalStart,
        checkedAt: now,
      })
    ) {
      continue
    }
    if (
      isPauseForInterval(
        readMembershipPauseState(plan.metadata),
        interval.intervalStart,
        interval.intervalEnd
      )
    ) {
      continue
    }

    const reservedCredits = await countFutureMembershipReservations(tx, {
      studioId: input.studioId,
      clientId: input.clientId,
      planId: plan.id,
      intervalStart: interval.intervalStart,
      intervalEnd: interval.intervalEnd,
    })
    const remainingFutureCredits = plan.creditsPerInterval - reservedCredits
    if (remainingFutureCredits <= 0) continue

    availablePlans.push({
      planId: plan.id,
      planTitle: plan.title,
      locationId: plan.locationId,
      locationName: plan.locationName,
      currentIntervalEnd: plan.currentIntervalEnd,
      intervalStart: interval.intervalStart,
      intervalEnd: interval.intervalEnd,
      creditsPerInterval: plan.creditsPerInterval,
      reservedCredits,
      remainingFutureCredits,
    })
  }

  return availablePlans
}

export async function resolveFutureMembershipBookingReservation(
  tx: Pick<Prisma.TransactionClient, "clientBookingPlan" | "clientCreditLedger" | "studioAppConfig">,
  input: {
    studio: FutureMembershipReservationStudio
    studioId: string
    clientId: string
    locationId?: string | null
    classStartTime: Date
    now?: Date
  }
): Promise<FutureMembershipReservation | null> {
  if (usesLocationScopedCredits(input.studio) && !input.locationId) return null
  const plans = await listAvailableFutureMembershipCreditPlans(tx, input)

  for (const plan of plans) {
    if (
      input.classStartTime < plan.intervalStart ||
      input.classStartTime >= plan.intervalEnd
    ) {
      continue
    }

    return {
      planId: plan.planId,
      planTitle: plan.planTitle,
      intervalStart: plan.intervalStart,
      intervalEnd: plan.intervalEnd,
      creditsPerInterval: plan.creditsPerInterval,
      reservedCredits: plan.reservedCredits,
      remainingFutureCredits: plan.remainingFutureCredits,
    }
  }

  return null
}

export async function createFutureMembershipBookingReservations(
  tx: MembershipBookingTx,
  input: {
    studio: FutureMembershipReservationStudio
    studioId: string
    clientId: string
    locationId?: string | null
    bookingIds: string[]
    reservation: FutureMembershipReservation
    source: string
  }
) {
  const bookingIds = [...new Set(input.bookingIds.filter(Boolean))]
  if (bookingIds.length === 0) return

  // The resolver runs before the booking transaction reaches this point. Lock
  // and re-read the exact plan so a concurrent full refund cannot cancel the
  // plan and then have a stale checkout insert a new unpaid reservation after
  // post-commit cleanup has already taken its snapshot.
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.reservation.planId} AND "studioId" = ${input.studioId} AND "clientId" = ${input.clientId} FOR UPDATE`
  )
  const lockedPlanRouteIdentity = await tx.clientBookingPlan.findFirst({
    where: {
      id: input.reservation.planId,
      studioId: input.studioId,
      clientId: input.clientId,
    },
    select: { locationId: true, currency: true },
  })
  if (!lockedPlanRouteIdentity) {
    throw new Error("This membership is no longer available for future bookings")
  }
  // Route activation and retirement take this exact advisory key. Holding both
  // possible runtime-environment keys means the final authority re-read cannot
  // race a server-side account reroute between checking it and reserving the
  // member's future credit.
  for (const environment of ["LIVE", "SANDBOX"] as const) {
    const routeScopeLock = futureMembershipOffSessionRouteLockKey({
      studioId: input.studioId,
      environment,
      locationId: lockedPlanRouteIdentity.locationId,
      currency: lockedPlanRouteIdentity.currency,
    })
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${routeScopeLock}, 0))::text AS "lock"`
    )
  }
  const currentStudio = await tx.studio.findUnique({
    where: { id: input.studioId },
    select: {
      id: true,
      subdomain: true,
      backupStripeEnabled: true,
      stripeChargesEnabled: true,
      locationScopedCreditsEnabled: true,
    },
  })
  if (
    !currentStudio ||
    !canOfferFutureMembershipReservations(currentStudio)
  ) {
    throw new Error("This membership is no longer available for future bookings")
  }
  const authorityCheckedAt = new Date()
  const currentPlan = await tx.clientBookingPlan.findFirst({
    where: {
      id: input.reservation.planId,
      studioId: input.studioId,
      clientId: input.clientId,
      kind: "MEMBERSHIP",
      status: "active",
      autoRenew: true,
      creditsPerInterval: input.reservation.creditsPerInterval,
      nextChargeAt: input.reservation.intervalStart,
      stripeSubscriptionId: null,
      pricePerCycle: { gt: 0 },
      billingInterval: { in: ["week", "month"] },
      billingIntervalCount: { gt: 0 },
      OR: [
        {
          stripeProcessor: STRIPE_PROCESSOR_PRIMARY,
          stripePaymentMethodId: { not: null },
          stripeConnectedAccountId: { not: null },
          providerBillingAgreements: { none: {} },
        },
        {
          stripeProcessor: "PROVIDER_NEUTRAL",
          stripePaymentMethodId: null,
          stripeConnectedAccountId: null,
          stripeCustomerId: null,
          providerBillingAgreements: { some: {} },
        },
      ],
      ...(usesLocationScopedCredits(currentStudio)
        ? { locationId: input.locationId || null }
        : {}),
    },
    select: {
      id: true,
      studioId: true,
      clientId: true,
      kind: true,
      pricePerCycle: true,
      currency: true,
      locationId: true,
      currentIntervalStart: true,
      currentIntervalEnd: true,
      nextChargeAt: true,
      stripeProcessor: true,
      stripeSubscriptionId: true,
      stripePaymentMethodId: true,
      stripeConnectedAccountId: true,
      stripeCustomerId: true,
      billingInterval: true,
      billingIntervalCount: true,
      metadata: true,
      providerBillingAgreements: {
        orderBy: [
          { version: "desc" },
          { createdAt: "desc" },
          { id: "desc" },
        ],
        select: futureMembershipProviderAuthoritySelect,
      },
    },
  })
  if (
    !currentPlan ||
    !hasRunnableMembershipRenewalDetails(currentPlan, {
      studio: currentStudio,
      reservationIntervalStart: input.reservation.intervalStart,
      checkedAt: authorityCheckedAt,
    }) ||
    isPauseForInterval(
      readMembershipPauseState(currentPlan.metadata),
      input.reservation.intervalStart,
      input.reservation.intervalEnd
    )
  ) {
    throw new Error("This membership is no longer available for future bookings")
  }

  const bookedClasses = await tx.booking.findMany({
    where: { id: { in: bookingIds } },
    select: {
      id: true,
      studioId: true,
      clientId: true,
      classSession: {
        select: {
          locationId: true,
          startTime: true,
        },
      },
    },
  })
  if (
    bookedClasses.length !== bookingIds.length ||
    bookedClasses.some(
      (bookedClass) =>
        bookedClass.studioId !== input.studioId ||
        bookedClass.clientId !== input.clientId ||
        bookedClass.classSession.locationId !== (input.locationId || null) ||
        bookedClass.classSession.startTime < input.reservation.intervalStart ||
        bookedClass.classSession.startTime >= input.reservation.intervalEnd
    )
  ) {
    throw new Error("This class is outside the reserved membership period")
  }

  const reservedCredits = await countFutureMembershipReservations(tx, {
    studioId: input.studioId,
    clientId: input.clientId,
    planId: input.reservation.planId,
    intervalStart: input.reservation.intervalStart,
    intervalEnd: input.reservation.intervalEnd,
  })
  if (reservedCredits + bookingIds.length > input.reservation.creditsPerInterval) {
    throw new Error("No future membership credits available")
  }

  const balanceAfter = await getClientCreditBalance(tx, {
    studio: currentStudio,
    studioId: input.studioId,
    clientId: input.clientId,
    locationId: input.locationId,
  })

  const reservedAt = new Date().toISOString()
  await tx.clientCreditLedger.createMany({
    data: bookingIds.map((bookingId) => ({
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId || null,
      delta: 0,
      balanceAfter,
      reason: "membership_future_booking",
      source: input.source,
      bookingId,
      clientBookingPlanId: input.reservation.planId,
      metadata: {
        kind: "future_membership_booking",
        planTitle: input.reservation.planTitle,
        intervalStart: input.reservation.intervalStart.toISOString(),
        intervalEnd: input.reservation.intervalEnd.toISOString(),
        reservedAt,
      },
    })),
  })
}

export async function createFutureMembershipBookingReservation(
  tx: MembershipBookingTx,
  input: {
    studio: FutureMembershipReservationStudio
    studioId: string
    clientId: string
    locationId?: string | null
    bookingId: string
    reservation: FutureMembershipReservation
    source: string
  }
) {
  return createFutureMembershipBookingReservations(tx, {
    ...input,
    bookingIds: [input.bookingId],
  })
}

/**
 * Convert one still-live, unpaid future membership reservation into a normal
 * current-credit debit. The zero-value reservation row is retained with a new
 * reason so the audit trail remains intact while renewal settlement and
 * renewal-failure cleanup stop treating it as a future reservation.
 *
 * Call this inside a database transaction. Every safety condition is re-read
 * after locking the booking so a concurrent renewal, cancellation or other
 * repair cannot cause a double debit.
 */
export async function reallocateFutureMembershipReservationToCurrentCredit(
  tx: MembershipBookingTx,
  input: {
    reservationLedgerId: string
    studioId: string
    now?: Date
  }
): Promise<FutureMembershipCurrentReallocationResult> {
  const now = input.now || new Date()
  const initialReservation = await tx.clientCreditLedger.findFirst({
    where: {
      id: input.reservationLedgerId,
      studioId: input.studioId,
    },
    select: {
      reason: true,
      bookingId: true,
    },
  })
  if (!initialReservation) {
    throw new Error("Future membership reservation ledger was not found")
  }
  if (initialReservation.reason === FUTURE_MEMBERSHIP_CURRENT_REALLOCATION_REASON) {
    return {
      kind: "ALREADY_REALLOCATED",
      bookingId: initialReservation.bookingId,
    }
  }
  if (
    initialReservation.reason !== "membership_future_booking" ||
    !initialReservation.bookingId
  ) {
    throw new Error("Ledger is not an active future membership reservation")
  }

  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "Booking" WHERE id = ${initialReservation.bookingId} FOR UPDATE`
  )

  const reservation = await tx.clientCreditLedger.findFirst({
    where: {
      id: input.reservationLedgerId,
      studioId: input.studioId,
    },
    select: {
      id: true,
      delta: true,
      balanceAfter: true,
      reason: true,
      metadata: true,
      studioId: true,
      clientId: true,
      locationId: true,
      bookingId: true,
      clientBookingPlanId: true,
      studio: {
        select: {
          id: true,
          locationScopedCreditsEnabled: true,
        },
      },
      clientBookingPlan: {
        select: {
          id: true,
          kind: true,
          status: true,
          nextChargeAt: true,
        },
      },
      booking: {
        select: {
          id: true,
          studioId: true,
          clientId: true,
          status: true,
          paymentId: true,
          classSession: {
            select: {
              locationId: true,
              startTime: true,
            },
          },
          creditLedger: {
            where: { delta: { lt: 0 } },
            select: { id: true },
          },
        },
      },
    },
  })
  if (reservation?.reason === FUTURE_MEMBERSHIP_CURRENT_REALLOCATION_REASON) {
    return {
      kind: "ALREADY_REALLOCATED",
      bookingId: reservation.bookingId,
    }
  }
  if (
    !reservation ||
    reservation.reason !== "membership_future_booking" ||
    reservation.delta !== 0 ||
    reservation.balanceAfter <= 0 ||
    !reservation.booking ||
    !reservation.bookingId ||
    !reservation.clientBookingPlan ||
    !reservation.clientBookingPlanId
  ) {
    throw new Error("Future membership reservation is not safe to reallocate")
  }

  const booking = reservation.booking
  const plan = reservation.clientBookingPlan
  const metadata =
    reservation.metadata &&
    typeof reservation.metadata === "object" &&
    !Array.isArray(reservation.metadata)
      ? reservation.metadata
      : null
  const intervalStart =
    metadata && typeof metadata.intervalStart === "string"
      ? new Date(metadata.intervalStart)
      : null
  const intervalEnd =
    metadata && typeof metadata.intervalEnd === "string"
      ? new Date(metadata.intervalEnd)
      : null
  const validReservationInterval = Boolean(
    intervalStart &&
      intervalEnd &&
      Number.isFinite(intervalStart.getTime()) &&
      Number.isFinite(intervalEnd.getTime()) &&
      booking.classSession.startTime >= intervalStart &&
      booking.classSession.startTime < intervalEnd
  )
  if (
    booking.studioId !== reservation.studioId ||
    booking.clientId !== reservation.clientId ||
    !["PENDING", "CONFIRMED"].includes(booking.status) ||
    booking.paymentId !== null ||
    booking.classSession.startTime <= now ||
    booking.classSession.locationId !== (reservation.locationId || null) ||
    booking.creditLedger.length > 0 ||
    plan.kind !== "MEMBERSHIP" ||
    plan.status !== "active" ||
    !plan.nextChargeAt ||
    plan.nextChargeAt <= now ||
    booking.classSession.startTime < plan.nextChargeAt ||
    !validReservationInterval
  ) {
    throw new Error("Future membership reservation changed or is no longer safe to reallocate")
  }

  const currentCredits = await getClientCreditBalance(tx, {
    studio: reservation.studio,
    studioId: reservation.studioId,
    clientId: reservation.clientId,
    locationId: reservation.locationId,
  })
  if (currentCredits <= 0) {
    throw new Error("No usable current credit remains for this reservation")
  }
  if (currentCredits === 1) {
    const autoRenewPack = await findAutoRenewPackPlanForCreditBalance(tx, {
      studio: reservation.studio,
      studioId: reservation.studioId,
      clientId: reservation.clientId,
      locationId: reservation.locationId,
    })
    if (autoRenewPack) {
      throw new Error(
        "Current credit would trigger an automatic pack renewal and requires manual review"
      )
    }
  }

  const debit = await decrementClientCredits(tx, {
    studio: reservation.studio,
    studioId: reservation.studioId,
    clientId: reservation.clientId,
    locationId: reservation.locationId,
    debits: [
      {
        ledger: {
          reason: "booking",
          source: FUTURE_MEMBERSHIP_CURRENT_REALLOCATION_SOURCE,
          bookingId: booking.id,
          metadata: {
            reallocatedFromFutureReservationLedgerId: reservation.id,
            originalFutureMembershipPlanId: plan.id,
          },
        },
      },
    ],
  })
  if (!debit.ok) {
    throw new Error("Unable to debit the customer's current credit")
  }

  const originalMetadata = (metadata ? { ...metadata } : {}) as Record<
    string,
    Prisma.JsonValue
  >
  const updated = await tx.clientCreditLedger.updateMany({
    where: {
      id: reservation.id,
      studioId: reservation.studioId,
      clientId: reservation.clientId,
      bookingId: booking.id,
      clientBookingPlanId: plan.id,
      delta: 0,
      reason: "membership_future_booking",
    },
    data: {
      reason: FUTURE_MEMBERSHIP_CURRENT_REALLOCATION_REASON,
      metadata: {
        ...originalMetadata,
        originalReason: "membership_future_booking",
        reallocatedToCurrentCreditAt: now.toISOString(),
        reallocationSource: FUTURE_MEMBERSHIP_CURRENT_REALLOCATION_SOURCE,
      } as Prisma.InputJsonObject,
    },
  })
  if (updated.count !== 1) {
    throw new Error("Future membership reservation changed before reallocation completed")
  }

  return {
    kind: "REALLOCATED",
    bookingId: booking.id,
    balanceAfter: debit.balanceAfter,
  }
}

async function settleFutureMembershipReservations(
  tx: MembershipBookingTx,
  input: {
    studio: { locationScopedCreditsEnabled?: boolean | null }
    studioId: string
    clientId: string
    locationId?: string | null
    planId: string
    grantId: string
    paymentId: string
    intervalStart: Date
    intervalEnd: Date
    lockedBookingIds: string[]
  }
) {
  const activeBookings = await tx.booking.findMany({
    where: {
      id: { in: input.lockedBookingIds },
      studioId: input.studioId,
      clientId: input.clientId,
      status: { not: "CANCELLED" },
      classSession: {
        startTime: {
          gte: input.intervalStart,
          lt: input.intervalEnd,
        },
      },
      creditLedger: {
        some: {
          studioId: input.studioId,
          clientId: input.clientId,
          clientBookingPlanId: input.planId,
          reason: "membership_future_booking",
          delta: 0,
        },
      },
    },
    select: { id: true },
  })
  const activeBookingIds = activeBookings.map((booking) => booking.id)
  if (activeBookingIds.length === 0) return 0

  const settledRows = await tx.clientCreditLedger.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      clientBookingPlanId: input.planId,
      bookingId: { in: activeBookingIds },
      reason: "membership_future_booking_settled",
    },
    select: {
      bookingId: true,
      paymentId: true,
      clientCreditGrantId: true,
      delta: true,
    },
  })
  if (
    settledRows.some(
      (row) =>
        row.paymentId !== input.paymentId ||
        row.clientCreditGrantId !== input.grantId ||
        row.delta >= 0
    )
  ) {
    throw new Error(
      "Future membership booking was settled by a different payment or credit grant"
    )
  }
  const settledBookingIds = new Set(
    settledRows
      .map((row) => row.bookingId)
      .filter((bookingId): bookingId is string => Boolean(bookingId))
  )
  if (settledBookingIds.size !== settledRows.length) {
    throw new Error("Future membership booking has duplicate settlement debits")
  }
  const unsettledBookingIds = activeBookingIds.filter(
    (bookingId) => !settledBookingIds.has(bookingId)
  )
  if (unsettledBookingIds.length > 0) {
    const debit = await decrementClientCredits(tx, {
      studio: input.studio,
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId,
      debits: unsettledBookingIds.map((bookingId) => ({
        grantId: input.grantId,
        ledger: {
        reason: "membership_future_booking_settled",
        source: "membership_rebill",
        bookingId,
        paymentId: input.paymentId,
        clientBookingPlanId: input.planId,
        metadata: {
          originalReservation: true,
          intervalStart: input.intervalStart.toISOString(),
          intervalEnd: input.intervalEnd.toISOString(),
        },
        },
      })),
    })
    if (!debit.ok) {
      throw new Error("Unable to settle future membership booking reservation")
    }
  }
  return activeBookingIds.length
}

async function lockFutureMembershipReservationBookings(
  tx: MembershipBookingTx,
  input: {
    studioId: string
    clientId: string
    planId: string
    intervalStart: Date
    intervalEnd: Date
  }
) {
  const reservationRows = await tx.clientCreditLedger.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      clientBookingPlanId: input.planId,
      reason: "membership_future_booking",
      bookingId: { not: null },
      booking: {
        status: { not: "CANCELLED" },
        classSession: {
          startTime: {
            gte: input.intervalStart,
            lt: input.intervalEnd,
          },
        },
      },
    },
    select: { bookingId: true },
  })
  const bookingIds = Array.from(
    new Set(
      reservationRows
        .map((row) => row.bookingId)
        .filter((id): id is string => Boolean(id))
    )
  ).sort()

  for (const bookingId of bookingIds) {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`
    )
  }
  return bookingIds
}

export async function cancelFutureMembershipReservationBookings(
  tx: MembershipBookingTx,
  input: {
    studio: { locationScopedCreditsEnabled?: boolean | null }
    studioId: string
    clientId: string
    planId: string
    intervalStart: Date
    intervalEnd?: Date | null
    reason: string
    source: string
    // Set when the renewal payment failed: the studio's grace setting keeps held
    // bookings that start within N days of the failure, releasing only later ones.
    failedPaymentAt?: Date | null
  }
) {
  const graceCutoff = input.failedPaymentAt
    ? resolveFailedPaymentGraceCutoff({
        failedAt: input.failedPaymentAt,
        graceDays: (await loadNextPeriodMembershipCreditSettings(tx, input.studioId)).failedPaymentGraceDays,
      })
    : null
  const releaseFrom =
    graceCutoff && graceCutoff > input.intervalStart ? graceCutoff : input.intervalStart
  const reservationRows = await tx.clientCreditLedger.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      clientBookingPlanId: input.planId,
      reason: "membership_future_booking",
      bookingId: { not: null },
      booking: {
        status: { in: ["PENDING", "CONFIRMED"] },
        classSession: {
          startTime: {
            gte: releaseFrom,
            ...(input.intervalEnd ? { lt: input.intervalEnd } : {}),
          },
        },
      },
    },
    select: { bookingId: true },
  })
  const bookingIds = Array.from(
    new Set(
      reservationRows
        .map((row) => row.bookingId)
        .filter((id): id is string => Boolean(id))
    )
  ).sort()
  if (bookingIds.length === 0) return []

  // Settlement and cancellation both lock reservation bookings in the same
  // deterministic order before touching their grants. If settlement won the
  // race, these locks make its debit visible to the authoritative re-read
  // below; if cancellation won, settlement re-reads CANCELLED and skips it.
  for (const bookingId of bookingIds) {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`
    )
  }

  const lockedReservations = await tx.clientCreditLedger.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      clientBookingPlanId: input.planId,
      reason: "membership_future_booking",
      bookingId: { in: bookingIds },
      booking: {
        status: { in: ["PENDING", "CONFIRMED"] },
        classSession: {
          startTime: {
            gte: releaseFrom,
            ...(input.intervalEnd ? { lt: input.intervalEnd } : {}),
          },
        },
      },
    },
    select: { bookingId: true },
  })
  const cancellableBookingIds = Array.from(
    new Set(
      lockedReservations
        .map((row) => row.bookingId)
        .filter((id): id is string => Boolean(id))
    )
  ).sort()
  if (cancellableBookingIds.length === 0) return []

  const cancelledAt = new Date()
  const cancellationReason = `Membership renewal did not complete; future membership booking released. ${input.reason}`

  for (const bookingId of cancellableBookingIds) {
    const settledDebit = await tx.clientCreditLedger.findFirst({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        clientBookingPlanId: input.planId,
        bookingId,
        reason: "membership_future_booking_settled",
        delta: { lt: 0 },
      },
      select: { id: true },
    })
    if (settledDebit) {
      const reversal = await reverseClientCreditDebitForBooking(tx, {
        studio: input.studio,
        studioId: input.studioId,
        clientId: input.clientId,
        bookingId,
        source: input.source,
        metadata: {
          cancellation: "future_membership_reservation_release",
          clientBookingPlanId: input.planId,
          settlementLedgerId: settledDebit.id,
          reason: input.reason,
        },
        now: cancelledAt,
      })
      if (reversal.kind === "NO_DEBIT") {
        throw new Error(
          "A settled future membership booking could not be reversed before cancellation"
        )
      }
    }

    const cancelled = await tx.booking.updateMany({
      where: {
        id: bookingId,
        studioId: input.studioId,
        clientId: input.clientId,
        status: { in: ["PENDING", "CONFIRMED"] },
      },
      data: {
        status: "CANCELLED",
        cancelledAt,
        cancellationReason,
      },
    })
    if (cancelled.count !== 1) {
      throw new Error(
        "A locked future membership booking changed before cancellation completed"
      )
    }

    await tx.clientCreditLedger.create({
      data: {
        studioId: input.studioId,
        clientId: input.clientId,
        delta: 0,
        balanceAfter: 0,
        reason: "membership_future_booking_voided",
        source: input.source,
        bookingId,
        clientBookingPlanId: input.planId,
        metadata: {
          intervalStart: input.intervalStart.toISOString(),
          intervalEnd: input.intervalEnd?.toISOString() || null,
          reason: input.reason,
        },
      },
    })
  }

  return cancellableBookingIds
}

export function scheduleCancelledReservationJobs(bookingIds: string[]) {
  for (const bookingId of bookingIds) {
    void scheduleAutomationJobsForBookingCancelled(bookingId).catch((automationError) => {
      console.error("[BOOKING] Failed to schedule future membership cancellation automations:", automationError)
    })
  }
}

export async function releaseUnpaidFutureMembershipReservationBookings(input: {
  studioId: string
  clientId: string
  planId: string
  intervalStart: Date
  intervalEnd?: Date | null
  reason: string
  source: string
  /**
   * Supplying the caller's transaction keeps an authority-loss state change
   * and its reservation cleanup atomic. Cancellation automation jobs must be
   * scheduled by that caller only after the outer transaction commits.
   */
  tx?: MembershipBookingTx
}) {
  const client = input.tx || db
  const plan = await client.clientBookingPlan.findFirst({
    where: {
      id: input.planId,
      studioId: input.studioId,
      clientId: input.clientId,
      kind: "MEMBERSHIP",
    },
    select: {
      studio: { select: { locationScopedCreditsEnabled: true } },
    },
  })
  if (!plan) return []
  const release = (tx: MembershipBookingTx) =>
    cancelFutureMembershipReservationBookings(tx, {
      studio: plan.studio,
      studioId: input.studioId,
      clientId: input.clientId,
      planId: input.planId,
      intervalStart: input.intervalStart,
      intervalEnd: input.intervalEnd,
      reason: input.reason,
      source: input.source,
    })

  if (input.tx) return release(input.tx)

  const bookingIds = await db.$transaction(release)
  scheduleCancelledReservationJobs(bookingIds)
  return bookingIds
}

export function getMembershipIntervalEnd(args: {
  start: Date
  billingInterval: BillingInterval | string | null
  billingIntervalCount: number | null
}) {
  return addBillingInterval(args.start, args.billingInterval || "week", args.billingIntervalCount || 1)
}

export function resolveMembershipPauseWindow(args: {
  nextChargeAt: Date | string | null
  billingInterval: BillingInterval | string | null
  billingIntervalCount: number | null
  periodOffset?: number
}) {
  const nextChargeAt = args.nextChargeAt ? new Date(args.nextChargeAt) : null
  if (!nextChargeAt || Number.isNaN(nextChargeAt.getTime())) return null
  const offset = Math.max(0, Math.min(1, Math.trunc(args.periodOffset || 0)))
  let intervalStart = nextChargeAt
  for (let i = 0; i < offset; i += 1) {
    intervalStart = addBillingInterval(intervalStart, args.billingInterval, args.billingIntervalCount)
  }
  const intervalEnd = addBillingInterval(intervalStart, args.billingInterval, args.billingIntervalCount)
  return { intervalStart, intervalEnd, periodOffset: offset }
}

async function withClientBookingPlanIdentityLock<T>(
  input: { studioId: string; clientId: string },
  options: BookingPlanUpsertOptions | undefined,
  write: (tx: BookingPlanWriteTx) => Promise<T>
) {
  const execute = async (tx: BookingPlanWriteTx) => {
    const lockedClient = await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM "Client" WHERE id = ${input.clientId} AND "studioId" = ${input.studioId} FOR UPDATE`
    )
    if (lockedClient.length === 0) {
      throw new Error("Client not found while creating booking plan")
    }
    return write(tx)
  }

  if (options?.tx) {
    return execute(options.tx)
  }

  return db.$transaction(execute, { maxWait: 10_000, timeout: 30_000 })
}

export async function resyncClientBookingPlanAutomationsForClient(
  studioId: string,
  clientId: string
) {
  await resyncMembershipExpiringAutomationJobsForClient(studioId, clientId)
}

export async function upsertClientPackAutoRenewPlan(
  input: UpsertPackPlanInput,
  options?: BookingPlanUpsertOptions
) {
  const renewalPolicy = resolvePaymentBackedPlanRenewalPolicy({
    stripeProcessor: input.stripeProcessor,
    kind: "PACK",
    nextChargeAt: null,
  })
  const { stripeProcessor } = renewalPolicy
  const planMetadata = mergeBookingPlanOfferMetadata(null, input)
  const payload = {
    status: renewalPolicy.status,
    title: `${input.creditsPerRenewal} Class Pack`,
    description: renewalPolicy.isEmergencyBackup
      ? `One-time emergency purchase of ${input.creditsPerRenewal} credits. This pack does not auto-renew.`
      : `Adds ${input.creditsPerRenewal} credits whenever the pack is refilled.`,
    autoRenew: renewalPolicy.autoRenew,
    creditsPerRenewal: input.creditsPerRenewal,
    creditsPerInterval: null,
    creditsUsedInInterval: 0,
    pricePerCycle: input.pricePerCycle,
    currency: input.currency,
    nextChargeAt: renewalPolicy.nextChargeAt,
    stripePaymentMethodId: input.stripePaymentMethodId,
    stripeConnectedAccountId: input.stripeConnectedAccountId || null,
    stripeCustomerId: input.stripeCustomerId || null,
    stripeProcessor,
    source: renewalPolicy.source,
    locationId: input.locationId || null,
    classTypeName: input.classTypeName,
    teacherName: input.teacherName,
    locationName: input.locationName,
    lastRenewedAt: new Date(),
    cancelledAt: null,
    ...(renewalPolicy.isEmergencyBackup
      ? {
          stripeSubscriptionId: null,
          billingFailureMessage: BACKUP_ONE_TIME_PLAN_MESSAGE,
        }
      : {}),
  }

  const plan = await withClientBookingPlanIdentityLock(input, options, async (tx) => {
    const processorIdentity = bookingPlanProcessorIdentitySql(stripeProcessor)
    const locationIdentity = input.locationId
      ? Prisma.sql`AND "locationId" = ${input.locationId}`
      : Prisma.empty
    const candidates = await tx.$queryRaw<
      Array<{
        id: string
        stripeSubscriptionId: string | null
        metadata: Prisma.JsonValue | null
        creditsPerRenewal: number | null
        pricePerCycle: number | null
        currency: string
        classTypeName: string | null
      }>
    >(
      Prisma.sql`
        SELECT id,
               "stripeSubscriptionId",
               metadata,
               "creditsPerRenewal",
               "pricePerCycle",
               currency,
               "classTypeName"
        FROM "ClientBookingPlan"
        WHERE "studioId" = ${input.studioId}
          AND "clientId" = ${input.clientId}
          AND kind = 'PACK'
          AND status IN ('active', 'billing', 'pending_payment', 'payment_method_required', 'authentication_required', 'paused', 'manual_review', 'ending')
          AND ${processorIdentity}
          ${locationIdentity}
        ORDER BY "createdAt" ASC, id ASC
        FOR UPDATE
      `
    )
    const existing = selectExistingClientBookingPlanByOfferIdentity({
      candidates,
      offerId: input.offerId,
      identityLabel: "pack",
      isLegacyCompatible: (candidate) => legacyPackPlanMatchesOffer(candidate, input),
    })

    if (renewalPolicy.isEmergencyBackup && existing?.stripeSubscriptionId) {
      throw new Error(
        "Backup Stripe plan synchronization stopped because provider-managed billing is still attached."
      )
    }

    return existing
      ? tx.clientBookingPlan.update({
          where: { id: existing.id },
          data: {
            ...payload,
            metadata: mergeBookingPlanOfferMetadata(existing.metadata, input),
          },
        })
      : tx.clientBookingPlan.create({
          data: {
            studioId: input.studioId,
            clientId: input.clientId,
            kind: "PACK",
            ...payload,
            ...(planMetadata ? { metadata: planMetadata } : {}),
          },
        })
  })

  if (!options?.tx) {
    await resyncClientBookingPlanAutomationsForClient(input.studioId, input.clientId)
  }
  return plan
}

export async function upsertClientRecurringBookingPlan(
  input: UpsertRecurringPlanInput,
  options?: BookingPlanUpsertOptions
) {
  const renewalPolicy = resolvePaymentBackedPlanRenewalPolicy({
    stripeProcessor: input.stripeProcessor,
    kind: "MEMBERSHIP",
    nextChargeAt: input.nextChargeAt,
  })
  const { stripeProcessor } = renewalPolicy
  const planMetadata = mergeBookingPlanOfferMetadata(null, input)
  const payload = {
    status: renewalPolicy.status,
    title: input.title,
    description: renewalPolicy.isEmergencyBackup
      ? `${input.creditsPerInterval} one-time membership credits processed through emergency backup payments. This plan does not auto-renew.`
      : input.description,
    autoRenew: renewalPolicy.autoRenew,
    creditsPerRenewal: null,
    creditsPerInterval: input.creditsPerInterval,
    creditsUsedInInterval: 0,
    pricePerCycle: input.pricePerCycle,
    currency: input.currency,
    billingInterval: input.billingInterval,
    billingIntervalCount: input.billingIntervalCount,
    currentIntervalStart: input.currentIntervalStart,
    currentIntervalEnd: input.currentIntervalEnd,
    nextChargeAt: renewalPolicy.nextChargeAt,
    stripeSubscriptionId: null,
    stripePaymentMethodId: input.stripePaymentMethodId || null,
    stripeConnectedAccountId: input.stripeConnectedAccountId || null,
    stripeCustomerId: input.stripeCustomerId || null,
    stripeProcessor,
    source: renewalPolicy.source,
    locationId: input.locationId || null,
    classTypeName: input.classTypeName,
    teacherName: input.teacherName,
    locationName: input.locationName,
    lastRenewedAt: new Date(),
    cancelledAt: renewalPolicy.isEmergencyBackup ? new Date() : null,
    ...(renewalPolicy.isEmergencyBackup
      ? { billingFailureMessage: BACKUP_ONE_TIME_PLAN_MESSAGE }
      : {}),
  }

  const plan = await withClientBookingPlanIdentityLock(input, options, async (tx) => {
    const processorIdentity = bookingPlanProcessorIdentitySql(stripeProcessor)
    const candidates = await tx.$queryRaw<
      Array<{
        id: string
        stripeSubscriptionId: string | null
        metadata: Prisma.JsonValue | null
        creditsPerInterval: number | null
        pricePerCycle: number | null
        currency: string
        billingInterval: string | null
        billingIntervalCount: number | null
        classTypeName: string | null
      }>
    >(
      Prisma.sql`
        SELECT id,
               "stripeSubscriptionId",
               metadata,
               "creditsPerInterval",
               "pricePerCycle",
               currency,
               "billingInterval",
               "billingIntervalCount",
               "classTypeName"
        FROM "ClientBookingPlan"
        WHERE "studioId" = ${input.studioId}
          AND "clientId" = ${input.clientId}
          AND kind = 'MEMBERSHIP'
          AND title = ${input.title}
          AND "locationId" IS NOT DISTINCT FROM ${input.locationId || null}
          AND status IN ('active', 'pending_payment', 'payment_method_required', 'authentication_required', 'paused', 'manual_review', 'ending')
          AND ${processorIdentity}
        ORDER BY "createdAt" ASC, id ASC
        FOR UPDATE
      `
    )
    const existing = selectExistingClientBookingPlanByOfferIdentity({
      candidates,
      offerId: input.offerId,
      identityLabel: "membership",
      isLegacyCompatible: (candidate) => legacyRecurringPlanMatchesOffer(candidate, input),
    })

    if (renewalPolicy.isEmergencyBackup && existing?.stripeSubscriptionId) {
      throw new Error(
        "Backup Stripe membership synchronization stopped because provider-managed billing is still attached."
      )
    }

    return existing
      ? tx.clientBookingPlan.update({
          where: { id: existing.id },
          data: {
            ...payload,
            metadata: mergeBookingPlanOfferMetadata(existing.metadata, input),
          },
        })
      : tx.clientBookingPlan.create({
          data: {
            studioId: input.studioId,
            clientId: input.clientId,
            kind: "MEMBERSHIP",
            startDate: input.currentIntervalStart,
            ...payload,
            ...(planMetadata ? { metadata: planMetadata } : {}),
          },
        })
  })

  if (!options?.tx) {
    await resyncClientBookingPlanAutomationsForClient(input.studioId, input.clientId)
  }
  return plan
}

async function resolveBillingCustomer(plan: {
  clientId: string
  stripeCustomerId: string | null
  stripeConnectedAccountId: string | null
  studio: { stripeAccountId: string | null }
  client: { stripeCustomerId: string | null }
}) {
  if (!plan.stripeConnectedAccountId) return null
  if (plan.stripeCustomerId) return plan.stripeCustomerId

  const mappedCustomer = await db.clientStripeCustomer.findUnique({
    where: {
      clientId_stripeConnectedAccountId: {
        clientId: plan.clientId,
        stripeConnectedAccountId: plan.stripeConnectedAccountId,
      },
    },
    select: { stripeCustomerId: true },
  })

  return resolveAccountScopedStripeCustomerId({
    mappedCustomerId: mappedCustomer?.stripeCustomerId,
    legacyCustomerId: plan.client.stripeCustomerId,
    connectedAccountId: plan.stripeConnectedAccountId,
    legacyStudioStripeAccountId: plan.studio.stripeAccountId,
  })
}

type RenewalPaymentWriteGuardInput = {
  paymentId: string
  studioId: string
  clientId: string
  planId: string
  planKind: "PACK" | "MEMBERSHIP"
  expectedPaymentIntentId?: string | null
}

type RenewalPaymentWriteGuardResult =
  | {
      kind: "READY"
      payment: {
        id: string
        status: string
        stripePaymentIntentId: string | null
      }
    }
  | {
      kind: "REFUND_CONFLICT" | "PAYMENT_MISSING" | "PAYMENT_MISMATCH"
    }

const RENEWAL_REFUND_CONFLICT_MESSAGE =
  "Automatic renewal stopped because this payment has a refund or unresolved refund request."
const RENEWAL_SETTLEMENT_FAILURE_MESSAGE =
  "The Stripe payment succeeded but credits could not be settled automatically. Automatic renewal was stopped for manual review."
const RENEWAL_PROVIDER_OUTCOME_UNKNOWN_MESSAGE =
  "Stripe may have accepted this renewal, but its final outcome could not be verified. Automatic renewal was stopped for manual review."

async function lockAndReadRenewalPaymentForWrite(
  tx: Prisma.TransactionClient,
  input: RenewalPaymentWriteGuardInput
): Promise<RenewalPaymentWriteGuardResult> {
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "Payment" WHERE id = ${input.paymentId} FOR UPDATE`
  )

  const payment = await tx.payment.findFirst({
    where: {
      id: input.paymentId,
      studioId: input.studioId,
      clientId: input.clientId,
    },
    select: {
      id: true,
      status: true,
      stripePaymentIntentId: true,
    },
  })
  if (!payment) return { kind: "PAYMENT_MISSING" }

  const refunds = await tx.paymentRefund.findMany({
    where: { paymentId: payment.id },
    orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
    select: { status: true },
  })
  if (
    payment.status === "REFUNDED" ||
    payment.status === "PARTIALLY_REFUNDED" ||
    refunds.some((refund) => refund.status !== "FAILED" && refund.status !== "CANCELED")
  ) {
    return { kind: "REFUND_CONFLICT" }
  }

  if (
    input.expectedPaymentIntentId &&
    payment.stripePaymentIntentId &&
    payment.stripePaymentIntentId !== input.expectedPaymentIntentId
  ) {
    return { kind: "PAYMENT_MISMATCH" }
  }

  return { kind: "READY", payment }
}

async function stopRenewalPlanAfterUnsafePayment(
  tx: Prisma.TransactionClient,
  input: RenewalPaymentWriteGuardInput,
  message: string
) {
  await tx.clientBookingPlan.updateMany({
    where: {
      id: input.planId,
      studioId: input.studioId,
      clientId: input.clientId,
      autoRenew: true,
    },
    data:
      input.planKind === "MEMBERSHIP"
        ? {
            status: "ending",
            autoRenew: false,
            nextChargeAt: null,
            cancelledAt: new Date(),
            failedBillingAt: new Date(),
            billingFailureMessage: message,
          }
        : {
            status: "manual_review",
            autoRenew: false,
            nextChargeAt: null,
            failedBillingAt: new Date(),
            billingFailureMessage: message,
          },
  })
}

async function runGuardedRenewalPaymentWrite(
  input: RenewalPaymentWriteGuardInput,
  write: (
    tx: Prisma.TransactionClient,
    payment: Extract<RenewalPaymentWriteGuardResult, { kind: "READY" }>["payment"]
  ) => Promise<void>
) {
  return db.$transaction(async (tx) => {
    const guard = await lockAndReadRenewalPaymentForWrite(tx, input)
    if (guard.kind !== "READY") {
      await stopRenewalPlanAfterUnsafePayment(
        tx,
        input,
        guard.kind === "REFUND_CONFLICT"
          ? RENEWAL_REFUND_CONFLICT_MESSAGE
          : "Automatic renewal stopped because its payment record could not be verified."
      )
      return guard
    }

    await write(tx, guard.payment)
    return { kind: "WRITTEN" as const }
  }, { maxWait: 10_000, timeout: 30_000 })
}

async function hasSettledRenewalPaymentGrant(
  tx: Prisma.TransactionClient,
  input: {
    paymentId: string
    planId: string
    planKind: "PACK" | "MEMBERSHIP"
  }
) {
  const grant = await tx.clientCreditGrant.findFirst({
    where: {
      paymentId: input.paymentId,
      clientBookingPlanId: input.planId,
      kind:
        input.planKind === "PACK"
          ? ClientCreditGrantKind.PACK
          : ClientCreditGrantKind.MEMBERSHIP,
    },
    select: { id: true },
  })
  if (!grant) return false

  const ledger = await tx.clientCreditLedger.findFirst({
    where: {
      paymentId: input.paymentId,
      clientBookingPlanId: input.planId,
      clientCreditGrantId: grant.id,
      delta: { gt: 0 },
    },
    select: { id: true },
  })
  return Boolean(ledger)
}

function requireSucceededRenewalPaymentIntentIdentity(
  paymentIntent: Stripe.PaymentIntent,
  input: {
    paymentId: string
    planId: string
    studioId: string
    clientId: string
    amountMinor: number
    currency: string
  }
) {
  const stripeChargeId =
    typeof paymentIntent.latest_charge === "string"
      ? paymentIntent.latest_charge
      : paymentIntent.latest_charge?.id || null
  const metadataPaymentId =
    paymentIntent.metadata?.paymentId || paymentIntent.metadata?.current_payment_id || null

  if (!stripeChargeId) {
    throw new Error("Stripe renewal payment is missing its charge identity")
  }

  if (
    paymentIntent.status !== "succeeded" ||
    paymentIntent.amount !== input.amountMinor ||
    normalizeCurrencyCode(paymentIntent.currency) !== normalizeCurrencyCode(input.currency) ||
    paymentIntent.metadata?.bookingPlanId !== input.planId ||
    paymentIntent.metadata?.studioId !== input.studioId ||
    paymentIntent.metadata?.clientId !== input.clientId ||
    (metadataPaymentId && metadataPaymentId !== input.paymentId)
  ) {
    throw new Error("Stripe renewal payment identity does not match the local payment")
  }

  return {
    id: paymentIntent.id,
    stripeChargeId,
  }
}

async function persistSucceededRenewalPaymentIdentity(
  input: RenewalPaymentWriteGuardInput & {
    paymentIntentId: string
    stripeChargeId: string
    stripeConnectedAccountId: string
    stripeProcessor: StripeProcessor
  }
) {
  return runGuardedRenewalPaymentWrite(
    {
      paymentId: input.paymentId,
      studioId: input.studioId,
      clientId: input.clientId,
      planId: input.planId,
      planKind: input.planKind,
      expectedPaymentIntentId: input.paymentIntentId,
    },
    async (tx) => {
      await tx.payment.update({
        where: { id: input.paymentId },
        data: {
          status: "SUCCEEDED",
          stripePaymentIntentId: input.paymentIntentId,
          stripeChargeId: input.stripeChargeId,
          stripeConnectedAccountId: input.stripeConnectedAccountId,
          stripeProcessor: input.stripeProcessor,
          failureMessage: null,
        },
      })
      if (input.planKind === "PACK") {
        const alreadyGranted = await hasSettledRenewalPaymentGrant(tx, input)
        if (alreadyGranted) return
        const currentPlan = await lockAndReadRenewalPlanForSettlement(tx, {
          planId: input.planId,
          studioId: input.studioId,
          clientId: input.clientId,
          planKind: "PACK",
        })
        if (
          currentPlan.autoRenew &&
          currentPlan.status !== "ending" &&
          currentPlan.status !== "cancelled"
        ) {
          await tx.clientBookingPlan.update({
            where: { id: currentPlan.id },
            data: {
              status: "billing",
              lastBillingAttemptAt: new Date(),
              billingFailureMessage: "Pack payment succeeded; credit settlement is in progress.",
            },
          })
        }
      }
    }
  )
}

async function recordAmbiguousRenewalProviderOutcome(
  input: RenewalPaymentWriteGuardInput & {
    paymentIntentId?: string | null
    stripeChargeId?: string | null
    stripeConnectedAccountId: string
    stripeProcessor: StripeProcessor
  }
) {
  return runGuardedRenewalPaymentWrite(
    {
      paymentId: input.paymentId,
      studioId: input.studioId,
      clientId: input.clientId,
      planId: input.planId,
      planKind: input.planKind,
      expectedPaymentIntentId: input.paymentIntentId,
    },
    async (tx, currentPayment) => {
      if (
        currentPayment.status === "SUCCEEDED" &&
        (await hasSettledRenewalPaymentGrant(tx, input))
      ) {
        return
      }
      await tx.payment.update({
        where: { id: input.paymentId },
        data: {
          ...(currentPayment.status === "SUCCEEDED"
            ? {}
            : { status: "PROCESSING" as const }),
          ...(input.paymentIntentId
            ? { stripePaymentIntentId: input.paymentIntentId }
            : {}),
          ...(input.stripeChargeId
            ? { stripeChargeId: input.stripeChargeId }
            : {}),
          stripeConnectedAccountId: input.stripeConnectedAccountId,
          stripeProcessor: input.stripeProcessor,
          failureMessage: RENEWAL_PROVIDER_OUTCOME_UNKNOWN_MESSAGE,
        },
      })
      await stopRenewalPlanAfterUnsafePayment(
        tx,
        input,
        RENEWAL_PROVIDER_OUTCOME_UNKNOWN_MESSAGE
      )
    }
  )
}

async function lockAndReadRenewalPlanForSettlement(
  tx: Prisma.TransactionClient,
  input: {
    planId: string
    studioId: string
    clientId: string
    planKind: "PACK" | "MEMBERSHIP"
  }
) {
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} AND "studioId" = ${input.studioId} AND "clientId" = ${input.clientId} FOR UPDATE`
  )
  const plan = await tx.clientBookingPlan.findFirst({
    where: {
      id: input.planId,
      studioId: input.studioId,
      clientId: input.clientId,
      kind: input.planKind,
    },
    select: {
      id: true,
      kind: true,
      status: true,
      autoRenew: true,
      cancelledAt: true,
      metadata: true,
      studioId: true,
      clientId: true,
      locationId: true,
      title: true,
      creditsPerInterval: true,
      pricePerCycle: true,
      currency: true,
      billingInterval: true,
      billingIntervalCount: true,
      currentIntervalStart: true,
      currentIntervalEnd: true,
      nextChargeAt: true,
      lastRenewedAt: true,
      lastBillingAttemptAt: true,
    },
  })
  if (!plan) throw new Error("Renewal plan disappeared during payment settlement")
  return plan
}

export type SucceededRenewalPaymentRecoveryResult =
  | { handled: false }
  | {
      handled: true
      kind:
        | "SETTLED"
        | "ALREADY_SETTLED"
        | "REFUND_CONFLICT"
        | "IDENTITY_MISMATCH"
      paymentId?: string
      planId?: string
    }

function parsePositiveRenewalMetadataInteger(value: string | undefined) {
  if (!value || !/^\d+$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

function parseExactRenewalMetadataDate(value: string | undefined) {
  if (!value) return null
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== value) return null
  return parsed
}

/**
 * Recovers a PACK or MEMBERSHIP renewal that Stripe completed after the
 * initiating request returned an ambiguous result. This consumes an existing
 * succeeded PaymentIntent only; it never calls Stripe or creates a charge.
 */
async function markMembershipBillingAttemptSucceeded(
  tx: Prisma.TransactionClient,
  input: {
    planKind: "PACK" | "MEMBERSHIP"
    paymentId: string
    paymentIntentId: string
    stripeChargeId: string
    completedAt: Date
    metadata?: Prisma.InputJsonValue
  }
) {
  if (input.planKind !== "MEMBERSHIP") return
  await tx.membershipBillingAttempt.updateMany({
    where: { paymentId: input.paymentId, status: { not: "SUCCEEDED" } },
    data: {
      status: "SUCCEEDED",
      completedAt: input.completedAt,
      stripePaymentIntentId: input.paymentIntentId,
      stripeChargeId: input.stripeChargeId,
      retryDecision: "PAID",
      resolvedAt: input.completedAt,
      ...(input.metadata ? { metadata: input.metadata } : {}),
    },
  })
}

export type ProviderNeutralMembershipRenewalSettlementResult = {
  kind:
    | "SETTLED"
    | "ALREADY_SETTLED"
    | "REFUND_CONFLICT"
    | "IDENTITY_MISMATCH"
  paymentId: string
  planId: string
}

const PROVIDER_NEUTRAL_RENEWAL_SETTLEMENT_FAILURE_MESSAGE =
  "The payment provider confirmed this renewal, but its credits could not be verified. Automatic renewal was stopped for manual review."

function providerRenewalRequestMetadataMatches(
  metadata: Prisma.JsonValue | null,
  input: {
    intervalStart: Date
    intervalEnd: Date
    attemptNumber: number
  }
) {
  if (!isRecord(metadata)) return false
  return (
    metadata.periodStart === input.intervalStart.toISOString() &&
    metadata.periodEnd === input.intervalEnd.toISOString() &&
    Number(metadata.attemptNumber) === input.attemptNumber
  )
}

function exactNullableDate(left: Date | null, right: Date | null) {
  return left?.getTime() === right?.getTime()
}

function providerMembershipPlanMatchesSettlement(
  plan: {
    kind: string
    studioId: string
    clientId: string
    locationId: string | null
    creditsPerInterval: number | null
    pricePerCycle: number | null
    currency: string
    billingInterval: string | null
    billingIntervalCount: number | null
  },
  input: {
    studioId: string
    clientId: string
    locationId: string | null
    credits: number
    amountMinor: number
    currency: string
    intervalStart: Date
    intervalEnd: Date
  }
) {
  return (
    plan.kind === "MEMBERSHIP" &&
    plan.studioId === input.studioId &&
    plan.clientId === input.clientId &&
    plan.locationId === input.locationId &&
    plan.creditsPerInterval === input.credits &&
    typeof plan.pricePerCycle === "number" &&
    plan.pricePerCycle > 0 &&
    normalizeCurrencyCode(plan.currency) === normalizeCurrencyCode(input.currency) &&
    toMinorCurrencyAmount(plan.pricePerCycle, plan.currency) === input.amountMinor &&
    (plan.billingInterval === "week" || plan.billingInterval === "month") &&
    Boolean(plan.billingIntervalCount && plan.billingIntervalCount > 0) &&
    addBillingInterval(
      input.intervalStart,
      plan.billingInterval,
      plan.billingIntervalCount
    ).getTime() === input.intervalEnd.getTime()
  )
}

/**
 * Settles a CURRENT-scheduled provider-neutral membership renewal after the
 * provider result has already been written to the exact Payment and
 * PaymentOperation. The entitlement side is one transaction and follows the
 * same Booking -> Payment -> Grant -> Plan lock order as the legacy Stripe
 * recovery path.
 */
export async function settleSucceededProviderNeutralMembershipRenewal(input: {
  studioId: string
  clientId: string
  planId: string
  paymentId: string
  paymentOperationId: string
  membershipBillingAttemptId: string
  providerBillingAgreementId: string
  providerAccountId: string
  provider: PaymentProviderName
  result: ProviderPaymentResult
  amountMinor: number
  currency: string
  credits: number
  intervalStart: Date
  intervalEnd: Date
  attemptNumber: number
  completedAt?: Date
}): Promise<ProviderNeutralMembershipRenewalSettlementResult> {
  const completedAt = input.completedAt || new Date()
  if (
    input.result.status !== "SUCCEEDED" ||
    input.result.provider !== input.provider ||
    !input.result.providerPaymentId ||
    input.result.amountMinor !== input.amountMinor ||
    normalizeCurrencyCode(input.result.currency) !==
      normalizeCurrencyCode(input.currency) ||
    !Number.isSafeInteger(input.amountMinor) ||
    input.amountMinor <= 0 ||
    !Number.isSafeInteger(input.credits) ||
    input.credits <= 0 ||
    !Number.isSafeInteger(input.attemptNumber) ||
    input.attemptNumber <= 0 ||
    Number.isNaN(input.intervalStart.getTime()) ||
    Number.isNaN(input.intervalEnd.getTime()) ||
    input.intervalEnd <= input.intervalStart ||
    Number.isNaN(completedAt.getTime())
  ) {
    throw new Error("Provider-neutral membership settlement input is invalid")
  }

  return db.$transaction(async (tx) => {
    // Serialize successful entitlement settlement with both account switches
    // and payment-method recovery. Whichever transaction wins determines the
    // state the other must preserve; neither may silently revive old billing
    // authority after the provider has already taken the money.
    const recoveryLockKey = `plan-payment-recovery:${input.planId}`
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${recoveryLockKey}, 0))::text AS "lock"`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentProviderAccount" WHERE id = ${input.providerAccountId} AND "studioId" = ${input.studioId} FOR UPDATE`
    )
    const lockedFutureBookingIds =
      await lockFutureMembershipReservationBookings(tx, {
        studioId: input.studioId,
        clientId: input.clientId,
        planId: input.planId,
        intervalStart: input.intervalStart,
        intervalEnd: input.intervalEnd,
      })
    const guardInput: RenewalPaymentWriteGuardInput = {
      paymentId: input.paymentId,
      studioId: input.studioId,
      clientId: input.clientId,
      planId: input.planId,
      planKind: "MEMBERSHIP",
    }
    const guard = await lockAndReadRenewalPaymentForWrite(tx, guardInput)
    if (guard.kind !== "READY") {
      await stopRenewalPlanAfterUnsafePayment(
        tx,
        guardInput,
        guard.kind === "REFUND_CONFLICT"
          ? RENEWAL_REFUND_CONFLICT_MESSAGE
          : PROVIDER_NEUTRAL_RENEWAL_SETTLEMENT_FAILURE_MESSAGE
      )
      return {
        kind:
          guard.kind === "REFUND_CONFLICT"
            ? "REFUND_CONFLICT"
            : "IDENTITY_MISMATCH",
        paymentId: input.paymentId,
        planId: input.planId,
      }
    }

    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.paymentOperationId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "MembershipBillingAttempt" WHERE id = ${input.membershipBillingAttemptId} FOR UPDATE`
    )

    const [
      payment,
      operation,
      billingAttempt,
      providerAccount,
      agreement,
      plan,
    ] = await Promise.all([
      tx.payment.findUnique({
        where: { id: input.paymentId },
        select: {
          id: true,
          studioId: true,
          clientId: true,
          locationId: true,
          amount: true,
          amountMinor: true,
          currency: true,
          status: true,
          origin: true,
          provider: true,
          providerAccountId: true,
          providerTransactionId: true,
          providerChargeId: true,
        },
      }),
      tx.paymentOperation.findUnique({
        where: { id: input.paymentOperationId },
        select: {
          id: true,
          studioId: true,
          providerAccountId: true,
          providerBillingAgreementId: true,
          paymentId: true,
          type: true,
          status: true,
          providerResourceId: true,
          amountMinor: true,
          currency: true,
          completedAt: true,
          requestMetadata: true,
        },
      }),
      tx.membershipBillingAttempt.findUnique({
        where: { id: input.membershipBillingAttemptId },
        select: {
          id: true,
          studioId: true,
          clientId: true,
          clientBookingPlanId: true,
          providerBillingAgreementId: true,
          paymentId: true,
          paymentOperationId: true,
          billingPeriodStart: true,
          billingPeriodEnd: true,
          attemptNumber: true,
          status: true,
          metadata: true,
        },
      }),
      tx.paymentProviderAccount.findUnique({
        where: { id: input.providerAccountId },
        select: {
          id: true,
          studioId: true,
          provider: true,
          ownership: true,
          externalMerchantAccountId: true,
        },
      }),
      tx.providerBillingAgreement.findUnique({
        where: { id: input.providerBillingAgreementId },
        select: {
          id: true,
          studioId: true,
          clientBookingPlanId: true,
          providerAccountId: true,
          billingMode: true,
          status: true,
          metadata: true,
        },
      }),
      tx.clientBookingPlan.findUnique({
        where: { id: input.planId },
        include: {
          studio: { select: { id: true, locationScopedCreditsEnabled: true } },
        },
      }),
    ])

    const identityMatches =
      payment?.studioId === input.studioId &&
      payment.clientId === input.clientId &&
      payment.locationId === (plan?.locationId || null) &&
      payment.status === "SUCCEEDED" &&
      String(payment.origin) === "MEMBERSHIP" &&
      payment.provider === input.provider &&
      payment.providerAccountId === input.providerAccountId &&
      payment.providerTransactionId === input.result.providerPaymentId &&
      (payment.providerChargeId || null) ===
        (input.result.providerChargeId || null) &&
      payment.amount === input.amountMinor &&
      payment.amountMinor === input.amountMinor &&
      normalizeCurrencyCode(payment.currency) ===
        normalizeCurrencyCode(input.currency) &&
      operation?.studioId === input.studioId &&
      operation.providerAccountId === input.providerAccountId &&
      operation.providerBillingAgreementId === input.providerBillingAgreementId &&
      operation.paymentId === input.paymentId &&
      operation.type === "CHARGE_SAVED_METHOD" &&
      operation.status === "SUCCEEDED" &&
      operation.providerResourceId === input.result.providerPaymentId &&
      operation.amountMinor === input.amountMinor &&
      Boolean(operation.currency) &&
      normalizeCurrencyCode(operation.currency || "") ===
        normalizeCurrencyCode(input.currency) &&
      Boolean(operation.completedAt) &&
      providerRenewalRequestMetadataMatches(operation.requestMetadata, {
        intervalStart: input.intervalStart,
        intervalEnd: input.intervalEnd,
        attemptNumber: input.attemptNumber,
      }) &&
      providerAccount?.studioId === input.studioId &&
      providerAccount.provider === input.provider &&
      providerAccount.ownership === "STUDIO_OWNED" &&
      providerAccount.externalMerchantAccountId === input.result.accountScopeId &&
      agreement?.studioId === input.studioId &&
      agreement.clientBookingPlanId === input.planId &&
      agreement.providerAccountId === input.providerAccountId &&
      agreement.billingMode === "CURRENT_SCHEDULED" &&
      billingAttempt?.studioId === input.studioId &&
      billingAttempt.clientId === input.clientId &&
      billingAttempt.clientBookingPlanId === input.planId &&
      billingAttempt.providerBillingAgreementId ===
        input.providerBillingAgreementId &&
      billingAttempt.paymentId === input.paymentId &&
      billingAttempt.paymentOperationId === input.paymentOperationId &&
      billingAttempt.billingPeriodStart.getTime() ===
        input.intervalStart.getTime() &&
      exactNullableDate(billingAttempt.billingPeriodEnd, input.intervalEnd) &&
      billingAttempt.attemptNumber === input.attemptNumber &&
      (billingAttempt.status === "PROCESSING" ||
        billingAttempt.status === "SUCCEEDED") &&
      Boolean(plan) &&
      providerMembershipPlanMatchesSettlement(plan!, {
        studioId: input.studioId,
        clientId: input.clientId,
        locationId: plan!.locationId,
        credits: input.credits,
        amountMinor: input.amountMinor,
        currency: input.currency,
        intervalStart: input.intervalStart,
        intervalEnd: input.intervalEnd,
      })
    if (
      !identityMatches ||
      !payment ||
      !operation ||
      !billingAttempt ||
      !agreement ||
      !plan
    ) {
      await stopRenewalPlanAfterUnsafePayment(
        tx,
        guardInput,
        PROVIDER_NEUTRAL_RENEWAL_SETTLEMENT_FAILURE_MESSAGE
      )
      return {
        kind: "IDENTITY_MISMATCH",
        paymentId: input.paymentId,
        planId: input.planId,
      }
    }

    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE "paymentId" = ${input.paymentId} ORDER BY id FOR UPDATE`
    )
    const [paymentGrants, paymentCreditLedger] = await Promise.all([
      tx.clientCreditGrant.findMany({
        where: { paymentId: input.paymentId },
        orderBy: { id: "asc" },
        select: {
          id: true,
          kind: true,
          studioId: true,
          clientId: true,
          locationId: true,
          clientBookingPlanId: true,
          totalCredits: true,
          startsAt: true,
          expiresAt: true,
        },
      }),
      tx.clientCreditLedger.findMany({
        where: { paymentId: input.paymentId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          delta: true,
          reason: true,
          bookingId: true,
          clientBookingPlanId: true,
          clientCreditGrantId: true,
        },
      }),
    ])
    if (paymentGrants.length > 1) {
      await stopRenewalPlanAfterUnsafePayment(
        tx,
        guardInput,
        PROVIDER_NEUTRAL_RENEWAL_SETTLEMENT_FAILURE_MESSAGE
      )
      return {
        kind: "IDENTITY_MISMATCH",
        paymentId: input.paymentId,
        planId: input.planId,
      }
    }

    const existingGrant = paymentGrants[0]
    if (existingGrant) {
      const matchingGrantLedger = paymentCreditLedger.filter(
        (entry) =>
          entry.delta === input.credits &&
          entry.reason === "membership_renewal" &&
          entry.clientCreditGrantId === existingGrant.id &&
          entry.clientBookingPlanId === input.planId
      )
      const exactGrant =
        existingGrant.kind === ClientCreditGrantKind.MEMBERSHIP &&
        existingGrant.studioId === input.studioId &&
        existingGrant.clientId === input.clientId &&
        existingGrant.locationId === plan.locationId &&
        existingGrant.clientBookingPlanId === input.planId &&
        existingGrant.totalCredits === input.credits &&
        existingGrant.startsAt.getTime() === input.intervalStart.getTime() &&
        existingGrant.expiresAt?.getTime() === input.intervalEnd.getTime() &&
        matchingGrantLedger.length === 1 &&
        paymentCreditLedger.every(
          (entry) =>
            entry.clientCreditGrantId === existingGrant.id &&
            entry.clientBookingPlanId === input.planId &&
            (entry.id === matchingGrantLedger[0]?.id ||
              (entry.reason === "membership_future_booking_settled" &&
                entry.delta < 0 &&
                Boolean(entry.bookingId)) ||
              (entry.reason === "booking_credit_debit_reversal" &&
                entry.delta >= 0 &&
                Boolean(entry.bookingId)))
        )
      const settledBookingIds = new Set(
        paymentCreditLedger
          .filter(
            (entry) =>
              entry.reason === "membership_future_booking_settled" &&
              entry.delta < 0
          )
          .map((entry) => entry.bookingId)
          .filter((bookingId): bookingId is string => Boolean(bookingId))
      )
      const settledBookingRowCount = paymentCreditLedger.filter(
        (entry) =>
          entry.reason === "membership_future_booking_settled" &&
          entry.delta < 0
      ).length
      const exactAttemptAndPlan =
        billingAttempt.status === "SUCCEEDED" &&
        plan.currentIntervalStart?.getTime() === input.intervalStart.getTime() &&
        plan.currentIntervalEnd?.getTime() === input.intervalEnd.getTime() &&
        ((!plan.autoRenew || plan.status === "ending" || plan.status === "cancelled")
          ? plan.nextChargeAt === null ||
            plan.nextChargeAt.getTime() === input.intervalEnd.getTime()
          : plan.nextChargeAt?.getTime() === input.intervalEnd.getTime())
      const exactReservationLineage =
        settledBookingIds.size === settledBookingRowCount &&
        lockedFutureBookingIds.every((bookingId) => settledBookingIds.has(bookingId))
      const laterSettledPeriod =
        billingAttempt.status === "SUCCEEDED" &&
        Boolean(
          plan.currentIntervalStart &&
            plan.currentIntervalStart.getTime() > input.intervalStart.getTime() &&
            plan.currentIntervalEnd &&
            plan.currentIntervalEnd.getTime() > input.intervalEnd.getTime()
        )
      if (
        !exactGrant ||
        !exactReservationLineage ||
        (!exactAttemptAndPlan && !laterSettledPeriod)
      ) {
        await stopRenewalPlanAfterUnsafePayment(
          tx,
          guardInput,
          PROVIDER_NEUTRAL_RENEWAL_SETTLEMENT_FAILURE_MESSAGE
        )
        return {
          kind: "IDENTITY_MISMATCH",
          paymentId: input.paymentId,
          planId: input.planId,
        }
      }
      return {
        kind: "ALREADY_SETTLED",
        paymentId: input.paymentId,
        planId: input.planId,
      }
    }

    if (paymentCreditLedger.length > 0 || billingAttempt.status === "SUCCEEDED") {
      await stopRenewalPlanAfterUnsafePayment(
        tx,
        guardInput,
        PROVIDER_NEUTRAL_RENEWAL_SETTLEMENT_FAILURE_MESSAGE
      )
      return {
        kind: "IDENTITY_MISMATCH",
        paymentId: input.paymentId,
        planId: input.planId,
      }
    }

    const conflictingCycleGrant = await tx.clientCreditGrant.findFirst({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        clientBookingPlanId: input.planId,
        kind: ClientCreditGrantKind.MEMBERSHIP,
        startsAt: input.intervalStart,
        paymentId: { not: input.paymentId },
      },
      select: { id: true },
    })
    if (conflictingCycleGrant) {
      await stopRenewalPlanAfterUnsafePayment(
        tx,
        guardInput,
        PROVIDER_NEUTRAL_RENEWAL_SETTLEMENT_FAILURE_MESSAGE
      )
      return {
        kind: "IDENTITY_MISMATCH",
        paymentId: input.paymentId,
        planId: input.planId,
      }
    }

    await expireClientCreditGrants(tx, {
      studio: plan.studio,
      studioId: input.studioId,
      clientId: input.clientId,
      now: completedAt,
    })
    const grant = await grantClientCredits(tx, {
      studio: plan.studio,
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: plan.locationId,
      amount: input.credits,
      ledger: {
        reason: "membership_renewal",
        source: "provider_membership_rebill",
        paymentId: input.paymentId,
        clientBookingPlanId: input.planId,
      },
      grant: {
        kind: ClientCreditGrantKind.MEMBERSHIP,
        title: plan.title,
        startsAt: input.intervalStart,
        expiresAt: input.intervalEnd,
        amountPaid: plan.pricePerCycle,
        currency: plan.currency,
        metadata: {
          provider: input.provider,
          providerAccountId: input.providerAccountId,
          providerTransactionId: input.result.providerPaymentId,
          paymentOperationId: input.paymentOperationId,
          providerBillingAgreementId: input.providerBillingAgreementId,
        },
      },
    })
    if (!grant.grantId) {
      throw new Error("Provider-neutral membership credit grant was not created")
    }

    const settledFutureBookings = await settleFutureMembershipReservations(tx, {
      studio: plan.studio,
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: plan.locationId,
      planId: input.planId,
      grantId: grant.grantId,
      paymentId: input.paymentId,
      intervalStart: input.intervalStart,
      intervalEnd: input.intervalEnd,
      lockedBookingIds: lockedFutureBookingIds,
    })
    const lockedPlan = await lockAndReadRenewalPlanForSettlement(tx, {
      planId: input.planId,
      studioId: input.studioId,
      clientId: input.clientId,
      planKind: "MEMBERSHIP",
    })
    if (
      !providerMembershipPlanMatchesSettlement(lockedPlan, {
        studioId: input.studioId,
        clientId: input.clientId,
        locationId: plan.locationId,
        credits: input.credits,
        amountMinor: input.amountMinor,
        currency: input.currency,
        intervalStart: input.intervalStart,
        intervalEnd: input.intervalEnd,
      })
    ) {
      throw new Error("Membership changed while its provider payment was settling")
    }

    const accountTransition = providerAccountSettlementTransition({
      agreementStatus: agreement.status,
      agreementMetadata: agreement.metadata,
    })
    const settledLifecycle = accountTransition
      ? settledRenewalPlanLifecycleAfterProviderTransition(
          lockedPlan,
          completedAt
        )
      : settledRenewalPlanLifecycle(lockedPlan, "MEMBERSHIP", completedAt)

    await tx.membershipBillingAttempt.update({
      where: { id: input.membershipBillingAttemptId },
      data: {
        status: "SUCCEEDED",
        completedAt,
        retryDecision: "PAID",
        resolvedAt: completedAt,
        metadata: {
          ...(isRecord(billingAttempt.metadata) ? billingAttempt.metadata : {}),
          providerSettlement: {
            provider: input.provider,
            providerAccountId: input.providerAccountId,
            providerTransactionId: input.result.providerPaymentId,
            providerChargeId: input.result.providerChargeId || null,
            paymentOperationId: input.paymentOperationId,
            settledAt: completedAt.toISOString(),
          },
        },
      },
    })
    await tx.clientBookingPlan.update({
      where: { id: input.planId },
      data: {
        currentIntervalStart: input.intervalStart,
        currentIntervalEnd: input.intervalEnd,
        creditsUsedInInterval: settledFutureBookings,
        lastRenewedAt: completedAt,
        lastBillingAttemptAt: completedAt,
        failedBillingAt: null,
        metadata: mergeMembershipRebillingState(lockedPlan.metadata, null),
        ...(accountTransition ? {} : { billingFailureMessage: null }),
        ...(accountTransition
          ? settledLifecycle
          : { nextChargeAt: input.intervalEnd, ...settledLifecycle }),
      },
    })
    await tx.providerBillingAgreement.update({
      where: { id: input.providerBillingAgreementId },
      data: {
        currentPeriodStart: input.intervalStart,
        currentPeriodEnd: input.intervalEnd,
      },
    })
    return {
      kind: "SETTLED",
      paymentId: input.paymentId,
      planId: input.planId,
    }
  }, { maxWait: 10_000, timeout: 30_000 })
}

export async function recoverSucceededClientBookingPlanRenewalPayment(
  paymentIntent: Stripe.PaymentIntent,
  context: {
    processor: StripeProcessor
    accountScopeId: string | null
  }
): Promise<SucceededRenewalPaymentRecoveryResult> {
  const renewalType = paymentIntent.metadata?.type
  const planKind =
    renewalType === "class_pack_auto_renew"
      ? "PACK"
      : renewalType === "class_credit_membership_rebill"
        ? "MEMBERSHIP"
        : null
  if (!planKind) return { handled: false }

  const paymentId = paymentIntent.metadata?.paymentId
  const currentPaymentId = paymentIntent.metadata?.current_payment_id
  const planId = paymentIntent.metadata?.bookingPlanId
  const studioId = paymentIntent.metadata?.studioId
  const clientId = paymentIntent.metadata?.clientId
  const stripeChargeId =
    typeof paymentIntent.latest_charge === "string"
      ? paymentIntent.latest_charge
      : paymentIntent.latest_charge?.id || null
  const expectedProcessorMetadata =
    context.processor === STRIPE_PROCESSOR_BACKUP ? "backup" : "primary"

  if (
    !paymentId ||
    !currentPaymentId ||
    paymentId !== currentPaymentId ||
    !planId ||
    !studioId ||
    !clientId ||
    !context.accountScopeId ||
    !stripeChargeId ||
    paymentIntent.status !== "succeeded" ||
    !Number.isSafeInteger(paymentIntent.amount) ||
    paymentIntent.amount <= 0 ||
    paymentIntent.amount_received !== paymentIntent.amount ||
    (paymentIntent.metadata?.currentStripeProcessor &&
      paymentIntent.metadata.currentStripeProcessor !== expectedProcessorMetadata)
  ) {
    return { handled: true, kind: "IDENTITY_MISMATCH", paymentId, planId }
  }

  const credits = parsePositiveRenewalMetadataInteger(
    planKind === "PACK"
      ? paymentIntent.metadata?.creditsPurchased
      : paymentIntent.metadata?.creditsGranted
  )
  if (!credits) {
    return { handled: true, kind: "IDENTITY_MISMATCH", paymentId, planId }
  }

  const legacyPackCycleAnchor =
    planKind === "PACK"
      ? paymentIntent.metadata?.cycleAnchor
      : undefined
  const legacyPackClaimHash =
    planKind === "PACK"
      ? paymentIntent.metadata?.legacyPackClaimHash
      : undefined
  const legacyPackCycleHash =
    planKind === "PACK"
      ? paymentIntent.metadata?.legacyPackCycleHash
      : undefined
  const parsedLegacyPackCycleAnchor = legacyPackCycleAnchor
    ? parseExactRenewalMetadataDate(legacyPackCycleAnchor)
    : null
  const hasLegacyPackClaimIdentity = Boolean(
    legacyPackCycleAnchor || legacyPackCycleHash || legacyPackClaimHash
  )
  if (
    planKind === "PACK" &&
    hasLegacyPackClaimIdentity &&
    (!parsedLegacyPackCycleAnchor ||
      !legacyPackCycleHash ||
      !/^[a-f0-9]{64}$/.test(legacyPackCycleHash) ||
      !legacyPackClaimHash ||
      !/^[a-f0-9]{64}$/.test(legacyPackClaimHash) ||
      paymentId !==
        `legacy_pack_refill_${legacyPackCycleHash.slice(0, 32)}`)
  ) {
    return { handled: true, kind: "IDENTITY_MISMATCH", paymentId, planId }
  }

  const intervalStart =
    planKind === "MEMBERSHIP"
      ? parseExactRenewalMetadataDate(paymentIntent.metadata?.intervalStart)
      : null
  const intervalEnd =
    planKind === "MEMBERSHIP"
      ? parseExactRenewalMetadataDate(paymentIntent.metadata?.intervalEnd)
      : null
  const attemptNumber =
    planKind === "MEMBERSHIP"
      ? parsePositiveRenewalMetadataInteger(paymentIntent.metadata?.attemptNumber)
      : null
  if (
    planKind === "MEMBERSHIP" &&
    (!intervalStart ||
      !intervalEnd ||
      intervalEnd <= intervalStart ||
      !attemptNumber ||
      paymentId !==
        `membership_rebill_${planId}_${intervalStart.getTime()}_attempt_${attemptNumber}`)
  ) {
    return { handled: true, kind: "IDENTITY_MISMATCH", paymentId, planId }
  }

  const plan = await db.clientBookingPlan.findUnique({
    where: { id: planId },
    include: {
      studio: {
        select: {
          id: true,
          locationScopedCreditsEnabled: true,
        },
      },
    },
  })
  const storedLegacyPackClaim = legacyPackRenewalClaimFromMetadata(plan?.metadata)
  if (
    !plan ||
    plan.kind !== planKind ||
    plan.studioId !== studioId ||
    plan.clientId !== clientId ||
    plan.stripeProcessor !== context.processor ||
    plan.stripeConnectedAccountId !== context.accountScopeId ||
    !plan.pricePerCycle ||
    normalizeCurrencyCode(plan.currency) !==
      normalizeCurrencyCode(paymentIntent.currency) ||
    toMinorCurrencyAmount(plan.pricePerCycle, plan.currency) !== paymentIntent.amount ||
    (planKind === "PACK" &&
      (plan.creditsPerRenewal !== credits ||
        (hasLegacyPackClaimIdentity &&
          (!storedLegacyPackClaim ||
            storedLegacyPackClaim.claimHash !== legacyPackClaimHash ||
            storedLegacyPackClaim.cycleHash !== legacyPackCycleHash ||
            storedLegacyPackClaim.cycleAnchor !== legacyPackCycleAnchor ||
            storedLegacyPackClaim.paymentId !== paymentId)))) ||
    (planKind === "MEMBERSHIP" &&
      (plan.creditsPerInterval !== credits ||
        !plan.billingInterval ||
        !plan.billingIntervalCount ||
        !intervalStart ||
        !intervalEnd ||
        addBillingInterval(
          intervalStart,
          plan.billingInterval,
          plan.billingIntervalCount
        ).getTime() !== intervalEnd.getTime()))
  ) {
    return { handled: true, kind: "IDENTITY_MISMATCH", paymentId, planId }
  }

  const settlementTime = new Date(paymentIntent.created * 1000)
  if (Number.isNaN(settlementTime.getTime())) {
    return { handled: true, kind: "IDENTITY_MISMATCH", paymentId, planId }
  }

  return db.$transaction(async (tx) => {
    const lockedFutureBookingIds =
      planKind === "MEMBERSHIP" && intervalStart && intervalEnd
        ? await lockFutureMembershipReservationBookings(tx, {
            studioId,
            clientId,
            planId,
            intervalStart,
            intervalEnd,
          })
        : []

    const guardInput: RenewalPaymentWriteGuardInput = {
      paymentId,
      studioId,
      clientId,
      planId,
      planKind,
      expectedPaymentIntentId: paymentIntent.id,
    }
    const guard = await lockAndReadRenewalPaymentForWrite(tx, guardInput)
    if (guard.kind !== "READY") {
      if (guard.kind === "REFUND_CONFLICT") {
        await stopRenewalPlanAfterUnsafePayment(
          tx,
          guardInput,
          RENEWAL_REFUND_CONFLICT_MESSAGE
        )
        return {
          handled: true,
          kind: "REFUND_CONFLICT",
          paymentId,
          planId,
        } as const
      }
      return {
        handled: true,
        kind: "IDENTITY_MISMATCH",
        paymentId,
        planId,
      } as const
    }

    if (
      planKind === "PACK" &&
      hasLegacyPackClaimIdentity &&
      legacyPackCycleAnchor
    ) {
      const cycleSettlementLockKey =
        `legacy-pack-settlement:${planId}:${legacyPackCycleAnchor}`
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${cycleSettlementLockKey}, 0))::text AS "lockAcquired"`
      )
    }

    const [currentPayment, currentPlan, paymentUsingProviderIntent] = await Promise.all([
      tx.payment.findUnique({
        where: { id: paymentId },
        select: {
          id: true,
          amount: true,
          currency: true,
          status: true,
          stripePaymentIntentId: true,
          stripeChargeId: true,
          stripeProcessor: true,
          stripeConnectedAccountId: true,
          studioId: true,
          clientId: true,
        },
      }),
      tx.clientBookingPlan.findUnique({
        where: { id: planId },
        select: {
          id: true,
          kind: true,
          studioId: true,
          clientId: true,
          title: true,
          locationId: true,
          pricePerCycle: true,
          currency: true,
          creditsPerRenewal: true,
          creditsPerInterval: true,
          billingInterval: true,
          billingIntervalCount: true,
          stripeProcessor: true,
          stripeConnectedAccountId: true,
          metadata: true,
        },
      }),
      tx.payment.findUnique({
        where: { stripePaymentIntentId: paymentIntent.id },
        select: { id: true },
      }),
    ])
    if (
      !currentPayment ||
      !currentPlan ||
      currentPayment.studioId !== studioId ||
      currentPayment.clientId !== clientId ||
      currentPayment.stripeProcessor !== context.processor ||
      currentPayment.stripeConnectedAccountId !== context.accountScopeId ||
      currentPayment.amount !== paymentIntent.amount ||
      normalizeCurrencyCode(currentPayment.currency) !==
        normalizeCurrencyCode(paymentIntent.currency) ||
      (currentPayment.stripePaymentIntentId &&
        currentPayment.stripePaymentIntentId !== paymentIntent.id) ||
      (currentPayment.stripeChargeId && currentPayment.stripeChargeId !== stripeChargeId) ||
      (paymentUsingProviderIntent && paymentUsingProviderIntent.id !== paymentId) ||
      currentPlan.kind !== planKind ||
      currentPlan.studioId !== studioId ||
      currentPlan.clientId !== clientId ||
      currentPlan.stripeProcessor !== context.processor ||
      currentPlan.stripeConnectedAccountId !== context.accountScopeId ||
      !currentPlan.pricePerCycle ||
      normalizeCurrencyCode(currentPlan.currency) !==
        normalizeCurrencyCode(paymentIntent.currency) ||
      toMinorCurrencyAmount(currentPlan.pricePerCycle, currentPlan.currency) !==
        paymentIntent.amount ||
      (planKind === "PACK" &&
        (currentPlan.creditsPerRenewal !== credits ||
          (hasLegacyPackClaimIdentity &&
            (() => {
              const currentClaim = legacyPackRenewalClaimFromMetadata(
                currentPlan.metadata
              )
              return (
                !currentClaim ||
                currentClaim.claimHash !== legacyPackClaimHash ||
                currentClaim.cycleHash !== legacyPackCycleHash ||
                currentClaim.cycleAnchor !== legacyPackCycleAnchor ||
                currentClaim.paymentId !== paymentId
              )
            })()))) ||
      (planKind === "MEMBERSHIP" &&
        (currentPlan.creditsPerInterval !== credits ||
          !currentPlan.billingInterval ||
          !currentPlan.billingIntervalCount ||
          !intervalStart ||
          !intervalEnd ||
          addBillingInterval(
            intervalStart,
            currentPlan.billingInterval,
            currentPlan.billingIntervalCount
          ).getTime() !== intervalEnd.getTime()))
    ) {
      return {
        handled: true,
        kind: "IDENTITY_MISMATCH",
        paymentId,
        planId,
      } as const
    }

    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE "paymentId" = ${paymentId} ORDER BY id FOR UPDATE`
    )
    const [paymentGrants, paymentCreditLedger] = await Promise.all([
      tx.clientCreditGrant.findMany({
        where: { paymentId },
        orderBy: { id: "asc" },
        select: {
          id: true,
          kind: true,
          studioId: true,
          clientId: true,
          locationId: true,
          clientBookingPlanId: true,
          totalCredits: true,
          startsAt: true,
          expiresAt: true,
        },
      }),
      tx.clientCreditLedger.findMany({
        where: { paymentId },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          delta: true,
          clientBookingPlanId: true,
          clientCreditGrantId: true,
        },
      }),
    ])

    if (paymentGrants.length > 1) {
      return {
        handled: true,
        kind: "IDENTITY_MISMATCH",
        paymentId,
        planId,
      } as const
    }
    const existingGrant = paymentGrants[0]
    if (existingGrant) {
      const matchingGrantLedger = paymentCreditLedger.filter(
        (entry) =>
          entry.delta === credits &&
          entry.clientCreditGrantId === existingGrant.id &&
          entry.clientBookingPlanId === planId
      )
      const exactGrant =
        existingGrant.kind ===
          (planKind === "PACK"
            ? ClientCreditGrantKind.PACK
            : ClientCreditGrantKind.MEMBERSHIP) &&
        existingGrant.studioId === studioId &&
        existingGrant.clientId === clientId &&
        existingGrant.locationId === currentPlan.locationId &&
        existingGrant.clientBookingPlanId === planId &&
        existingGrant.totalCredits === credits &&
        (planKind === "PACK" ||
          (intervalStart &&
            intervalEnd &&
            existingGrant.startsAt.getTime() === intervalStart.getTime() &&
            existingGrant.expiresAt?.getTime() === intervalEnd.getTime())) &&
        matchingGrantLedger.length === 1
      if (!exactGrant) {
        return {
          handled: true,
          kind: "IDENTITY_MISMATCH",
          paymentId,
          planId,
        } as const
      }

      await tx.payment.update({
        where: { id: paymentId },
        data: {
          status: "SUCCEEDED",
          stripePaymentIntentId: paymentIntent.id,
          stripeChargeId,
          stripeConnectedAccountId: context.accountScopeId,
          stripeProcessor: context.processor,
          failureMessage: null,
        },
      })
      await markMembershipBillingAttemptSucceeded(tx, {
        planKind,
        paymentId,
        paymentIntentId: paymentIntent.id,
        stripeChargeId,
        completedAt: settlementTime,
      })
      return {
        handled: true,
        kind: "ALREADY_SETTLED",
        paymentId,
        planId,
      } as const
    }

    if (paymentCreditLedger.length > 0) {
      return {
        handled: true,
        kind: "IDENTITY_MISMATCH",
        paymentId,
        planId,
      } as const
    }

    if (planKind === "MEMBERSHIP" && intervalStart) {
      const conflictingCycleGrant = await tx.clientCreditGrant.findFirst({
        where: {
          studioId,
          clientId,
          clientBookingPlanId: planId,
          kind: ClientCreditGrantKind.MEMBERSHIP,
          startsAt: intervalStart,
          paymentId: { not: paymentId },
        },
        select: { id: true },
      })
      if (conflictingCycleGrant) {
        return {
          handled: true,
          kind: "IDENTITY_MISMATCH",
          paymentId,
          planId,
        } as const
      }
    }
    if (
      planKind === "PACK" &&
      hasLegacyPackClaimIdentity &&
      legacyPackCycleAnchor
    ) {
      const conflictingCycleGrant = await tx.clientCreditGrant.findFirst({
        where: {
          studioId,
          clientId,
          clientBookingPlanId: planId,
          kind: ClientCreditGrantKind.PACK,
          paymentId: { not: paymentId },
          metadata: {
            path: ["legacyPackCycleAnchor"],
            equals: legacyPackCycleAnchor,
          },
        },
        select: { id: true },
      })
      if (conflictingCycleGrant) {
        return {
          handled: true,
          kind: "IDENTITY_MISMATCH",
          paymentId,
          planId,
        } as const
      }
    }

    if (planKind === "MEMBERSHIP") {
      await expireClientCreditGrants(tx, {
        studio: plan.studio,
        studioId,
        clientId,
        now: settlementTime,
      })
    }
    await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: "SUCCEEDED",
        stripePaymentIntentId: paymentIntent.id,
        stripeChargeId,
        stripeConnectedAccountId: context.accountScopeId,
        stripeProcessor: context.processor,
        failureMessage: null,
      },
    })
    await markMembershipBillingAttemptSucceeded(tx, {
      planKind,
      paymentId,
      paymentIntentId: paymentIntent.id,
      stripeChargeId,
      completedAt: settlementTime,
    })

    const grantResult = await grantClientCredits(tx, {
      studio: plan.studio,
      studioId,
      clientId,
      locationId: currentPlan.locationId,
      amount: credits,
      ledger: {
        reason: planKind === "PACK" ? "pack_auto_renew" : "membership_renewal",
        source: "stripe_webhook_recovery",
        paymentId,
        clientBookingPlanId: planId,
      },
      grant: {
        kind:
          planKind === "PACK"
            ? ClientCreditGrantKind.PACK
            : ClientCreditGrantKind.MEMBERSHIP,
        title: currentPlan.title,
        startsAt: planKind === "MEMBERSHIP" ? intervalStart : settlementTime,
        expiresAt:
          planKind === "MEMBERSHIP"
            ? intervalEnd
            : addDays(
                settlementTime,
                isRecord(currentPlan.metadata) &&
                  Number.isFinite(Number(currentPlan.metadata.expiresAfterDays))
                  ? Number(currentPlan.metadata.expiresAfterDays)
                  : null
              ),
        amountPaid: currentPlan.pricePerCycle,
        currency: currentPlan.currency,
        metadata: {
          recoveredFromSucceededPaymentIntent: paymentIntent.id,
          ...(planKind === "PACK" && hasLegacyPackClaimIdentity
            ? {
                legacyPackCycleAnchor,
                legacyPackCycleHash,
                legacyPackClaimHash,
              }
            : {}),
        },
      },
    })
    if (!grantResult.grantId) {
      throw new Error("Recovered renewal credit grant was not created")
    }

    let settledFutureBookings = 0
    if (planKind === "MEMBERSHIP" && intervalStart && intervalEnd) {
      settledFutureBookings = await settleFutureMembershipReservations(tx, {
        studio: plan.studio,
        studioId,
        clientId,
        locationId: currentPlan.locationId,
        planId,
        grantId: grantResult.grantId,
        paymentId,
        intervalStart,
        intervalEnd,
        lockedBookingIds: lockedFutureBookingIds,
      })
    }

    const lockedPlan = await lockAndReadRenewalPlanForSettlement(tx, {
      planId,
      studioId,
      clientId,
      planKind,
    })
    const packLifecycle =
      planKind === "PACK"
        ? settledRenewalPlanLifecycle(lockedPlan, "PACK", settlementTime)
        : null
    const recoveredPackClaim =
      planKind === "PACK" && hasLegacyPackClaimIdentity
        ? legacyPackRenewalClaimFromMetadata(lockedPlan.metadata)
        : null
    const recoveredAfterLaterPurchase = Boolean(
      planKind === "PACK" &&
        lockedPlan.lastRenewedAt &&
        lockedPlan.lastRenewedAt > settlementTime
    )
    await tx.clientBookingPlan.update({
      where: { id: planId },
      data:
        planKind === "PACK"
          ? {
              lastRenewedAt:
                lockedPlan.lastRenewedAt &&
                lockedPlan.lastRenewedAt > settlementTime
                  ? lockedPlan.lastRenewedAt
                  : settlementTime,
              lastBillingAttemptAt:
                lockedPlan.lastBillingAttemptAt &&
                lockedPlan.lastBillingAttemptAt > settlementTime
                  ? lockedPlan.lastBillingAttemptAt
                  : settlementTime,
              ...(packLifecycle?.status === "active" && packLifecycle.autoRenew
                ? { failedBillingAt: null, billingFailureMessage: null }
                : {}),
              ...(recoveredPackClaim?.claimHash === legacyPackClaimHash
                ? {
                    metadata: {
                      ...(isRecord(lockedPlan.metadata)
                        ? lockedPlan.metadata
                        : {}),
                      legacyPackRefill: {
                        version: 1,
                        state: recoveredAfterLaterPurchase
                          ? "SETTLED_AFTER_LATER_PURCHASE"
                          : "SETTLED",
                        claim: recoveredPackClaim,
                        settledAt: settlementTime.toISOString(),
                      },
                    },
                  }
                : {}),
              ...packLifecycle,
            }
          : {
              currentIntervalStart: intervalStart,
              currentIntervalEnd: intervalEnd,
              nextChargeAt: intervalEnd,
              creditsUsedInInterval: settledFutureBookings,
              lastRenewedAt: settlementTime,
              lastBillingAttemptAt: settlementTime,
              failedBillingAt: null,
              billingFailureMessage: null,
              metadata: mergeMembershipRebillingState(lockedPlan.metadata, null),
              ...settledRenewalPlanLifecycle(
                lockedPlan,
                "MEMBERSHIP",
                settlementTime
              ),
            },
    })

    return {
      handled: true,
      kind: "SETTLED",
      paymentId,
      planId,
    } as const
  }, { maxWait: 10_000, timeout: 30_000 })
}

function settledRenewalPlanLifecycle(
  plan: {
    status: string
    autoRenew: boolean
    cancelledAt: Date | null
  },
  planKind: "PACK" | "MEMBERSHIP",
  now: Date
) {
  const stopped =
    !plan.autoRenew || plan.status === "ending" || plan.status === "cancelled"
  if (!stopped) {
    return {
      status: "active",
      autoRenew: true,
      cancelledAt: null,
    }
  }

  const stoppedStatus =
    plan.status === "ending" || plan.status === "cancelled"
      ? plan.status
      : planKind === "MEMBERSHIP"
        ? "ending"
        : [
              "payment_method_required",
              "authentication_required",
              "paused",
              "manual_review",
            ].includes(plan.status)
          ? plan.status
          : "cancelled"
  return {
    status: stoppedStatus,
    autoRenew: false,
    nextChargeAt: null,
    ...((stoppedStatus === "ending" || stoppedStatus === "cancelled") && {
      cancelledAt: plan.cancelledAt || now,
    }),
  }
}

function settledRenewalPlanLifecycleAfterProviderTransition(
  plan: {
    status: string
    cancelledAt: Date | null
  },
  now: Date
) {
  if (plan.status === "ending" || plan.status === "cancelled") {
    return {
      status: plan.status,
      autoRenew: false,
      nextChargeAt: null,
      cancelledAt: plan.cancelledAt || now,
    }
  }
  return {
    status:
      plan.status === "active" || plan.status === "pending_payment"
        ? "payment_method_required"
        : plan.status,
    autoRenew: false,
    nextChargeAt: null,
  }
}

const LEGACY_PACK_RENEWAL_REVIEW_MESSAGE =
  "Automatic pack refill was stopped because its saved payment identity could not be verified. The studio must review it before billing resumes."

function legacyPackRenewalClaimFromMetadata(
  metadata: Prisma.JsonValue | null | undefined
) {
  if (!isRecord(metadata) || !isRecord(metadata.legacyPackRefill)) return null
  return parseLegacyPackRenewalClaim(metadata.legacyPackRefill.claim)
}

function pendingLegacyPackRenewalClaimFromMetadata(
  metadata: Prisma.JsonValue | null | undefined
) {
  if (
    !isRecord(metadata) ||
    !isRecord(metadata.legacyPackRefill) ||
    metadata.legacyPackRefill.state !== "RESERVED"
  ) {
    return null
  }
  return parseLegacyPackRenewalClaim(metadata.legacyPackRefill.claim)
}

function legacyPackExpiryDays(metadata: Prisma.JsonValue | null | undefined) {
  if (!isRecord(metadata)) return null
  const value = Number(metadata.expiresAfterDays)
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

function legacyPackCreditScopeKey(input: {
  studioId: string
  clientId: string
  locationId: string | null
  locationScopedCreditsEnabled?: boolean | null
}) {
  return [
    "credit-grant-transition",
    input.studioId,
    input.clientId,
    input.locationScopedCreditsEnabled
      ? input.locationId || "missing-location"
      : "global",
  ].join(":")
}

async function resolveLegacyPackStripeCustomer(
  tx: Prisma.TransactionClient,
  input: {
    clientId: string
    storedStripeCustomerId: string | null
    connectedAccountId: string
    studioStripeAccountId: string | null
    legacyClientStripeCustomerId: string | null
  }
) {
  if (input.storedStripeCustomerId) return input.storedStripeCustomerId
  const mappedCustomer = await tx.clientStripeCustomer.findUnique({
    where: {
      clientId_stripeConnectedAccountId: {
        clientId: input.clientId,
        stripeConnectedAccountId: input.connectedAccountId,
      },
    },
    select: { stripeCustomerId: true },
  })
  return resolveAccountScopedStripeCustomerId({
    mappedCustomerId: mappedCustomer?.stripeCustomerId,
    legacyCustomerId: input.legacyClientStripeCustomerId,
    connectedAccountId: input.connectedAccountId,
    legacyStudioStripeAccountId: input.studioStripeAccountId,
  })
}

async function markLegacyPackRenewalForReview(
  tx: Prisma.TransactionClient,
  input: {
    planId: string
    metadata: Prisma.JsonValue | null
    message: string
    claim?: LegacyPackRenewalClaim | null
  }
) {
  const metadata = isRecord(input.metadata) ? input.metadata : {}
  const previousRefill = isRecord(metadata.legacyPackRefill)
    ? metadata.legacyPackRefill
    : {}
  const now = new Date()
  await tx.clientBookingPlan.updateMany({
    where: {
      id: input.planId,
      kind: "PACK",
      autoRenew: true,
      status: { in: ["active", "billing"] },
    },
    data: {
      status: "manual_review",
      autoRenew: false,
      nextChargeAt: null,
      failedBillingAt: now,
      lastBillingAttemptAt: now,
      billingFailureMessage: input.message,
      metadata: {
        ...metadata,
        legacyPackRefill: {
          ...previousRefill,
          ...(input.claim ? { claim: input.claim } : {}),
          state: "MANUAL_REVIEW",
          stoppedAt: now.toISOString(),
        },
      },
    },
  })
}

async function claimLegacyStripePackRenewal(planId: string) {
  const rebillingSafety = internalRebillingSafetyConfig()
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${planId} FOR UPDATE`
    )
    const plan = await tx.clientBookingPlan.findUnique({
      where: { id: planId },
      include: {
        providerBillingAgreements: { select: { id: true } },
        client: { select: { id: true, stripeCustomerId: true } },
        studio: {
          select: {
            id: true,
            subdomain: true,
            stripeAccountId: true,
            stripeChargesEnabled: true,
            backupStripeEnabled: true,
            locationScopedCreditsEnabled: true,
          },
        },
      },
    })
    if (!plan || plan.kind !== "PACK") {
      return { kind: "SKIPPED" as const, reason: "plan_missing" as const }
    }

    const metadata = isRecord(plan.metadata) ? plan.metadata : {}
    const providerNeutralPack =
      plan.stripeProcessor === "PROVIDER_NEUTRAL" ||
      plan.source === "provider_neutral" ||
      plan.source === "provider_neutral_setup" ||
      metadata.billingOwner === "PROVIDER_NEUTRAL" ||
      plan.providerBillingAgreements.length > 0
    if (providerNeutralPack) {
      return { kind: "SKIPPED" as const, reason: "provider_neutral_plan" as const }
    }

    const existingClaim =
      plan.status === "billing"
        ? pendingLegacyPackRenewalClaimFromMetadata(plan.metadata)
        : null
    if (
      !plan.autoRenew ||
      (plan.status !== "active" &&
        !(plan.status === "billing" && existingClaim))
    ) {
      return { kind: "SKIPPED" as const, reason: "plan_not_eligible" as const }
    }

    const stripeProcessor = normalizeStripeProcessor(plan.stripeProcessor)
    if (stripeProcessor === STRIPE_PROCESSOR_BACKUP) {
      return { kind: "SKIPPED" as const, reason: "backup_plan_non_renewing" as const }
    }
    const rebillingAccess = resolveInternalRebillingAccess(plan.studio)
    if (!rebillingAccess.ok) {
      return { kind: "SKIPPED" as const, reason: rebillingAccess.reason }
    }

    const accountScopeId =
      plan.stripeConnectedAccountId || plan.studio.stripeAccountId
    if (
      !accountScopeId ||
      !isStripeProcessorChargeEnabledForStudio(stripeProcessor, plan.studio) ||
      !plan.stripePaymentMethodId ||
      !plan.lastRenewedAt ||
      !plan.pricePerCycle ||
      !plan.creditsPerRenewal
    ) {
      await markLegacyPackRenewalForReview(tx, {
        planId: plan.id,
        metadata: plan.metadata,
        message: LEGACY_PACK_RENEWAL_REVIEW_MESSAGE,
        claim: existingClaim,
      })
      return { kind: "UNSAFE" as const, reason: "payment_details_missing" as const }
    }

    const stripeCustomerId = await resolveLegacyPackStripeCustomer(tx, {
      clientId: plan.clientId,
      storedStripeCustomerId: plan.stripeCustomerId,
      connectedAccountId: accountScopeId,
      studioStripeAccountId: plan.studio.stripeAccountId,
      legacyClientStripeCustomerId: plan.client.stripeCustomerId,
    })
    if (!stripeCustomerId) {
      await markLegacyPackRenewalForReview(tx, {
        planId: plan.id,
        metadata: plan.metadata,
        message: LEGACY_PACK_RENEWAL_REVIEW_MESSAGE,
        claim: existingClaim,
      })
      return { kind: "UNSAFE" as const, reason: "payment_details_missing" as const }
    }

    const currency = normalizeCurrencyCode(plan.currency)
    const amountMinor = toMinorCurrencyAmount(plan.pricePerCycle, currency)
    if (
      !Number.isSafeInteger(amountMinor) ||
      amountMinor <= 0 ||
      amountMinor > rebillingSafety.maxAmountMinor
    ) {
      const message = `Pack refill amount exceeds the automatic charge safety cap of ${rebillingSafety.maxAmountMinor} minor units.`
      await markLegacyPackRenewalForReview(tx, {
        planId: plan.id,
        metadata: plan.metadata,
        message,
        claim: existingClaim,
      })
      return { kind: "UNSAFE" as const, reason: "amount_cap_exceeded" as const }
    }

    const claim = buildLegacyPackRenewalClaim({
      planId: plan.id,
      studioId: plan.studioId,
      clientId: plan.clientId,
      locationId: plan.locationId,
      cycleAnchor: plan.lastRenewedAt.toISOString(),
      amountMinor,
      pricePerCycle: plan.pricePerCycle,
      currency,
      credits: plan.creditsPerRenewal,
      expiresAfterDays: legacyPackExpiryDays(plan.metadata),
      stripeProcessor,
      stripeConnectedAccountId: accountScopeId,
      stripeCustomerId,
      stripePaymentMethodId: plan.stripePaymentMethodId,
    })
    if (existingClaim && !sameLegacyPackRenewalClaim(existingClaim, claim)) {
      await markLegacyPackRenewalForReview(tx, {
        planId: plan.id,
        metadata: plan.metadata,
        message: LEGACY_PACK_RENEWAL_REVIEW_MESSAGE,
        claim: existingClaim,
      })
      return { kind: "UNSAFE" as const, reason: "claim_identity_changed" as const }
    }

    const creditScopeKey = legacyPackCreditScopeKey({
      studioId: plan.studioId,
      clientId: plan.clientId,
      locationId: plan.locationId,
      locationScopedCreditsEnabled: plan.studio.locationScopedCreditsEnabled,
    })
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${creditScopeKey}, 0))::text AS "lockAcquired"`
    )
    const currentCredits = await getClientCreditBalance(tx, {
      studio: plan.studio,
      studioId: plan.studioId,
      clientId: plan.clientId,
      locationId: plan.locationId,
    })
    if (currentCredits > 0) {
      return { kind: "SKIPPED" as const, reason: "credits_remaining" as const }
    }

    const existingPayment = await tx.payment.findUnique({
      where: { id: claim.paymentId },
      select: {
        id: true,
        amount: true,
        currency: true,
        status: true,
        studioId: true,
        clientId: true,
        stripeConnectedAccountId: true,
        stripeProcessor: true,
        stripePaymentIntentId: true,
        origin: true,
        collectionMethod: true,
      },
    })
    if (
      existingPayment &&
      !legacyPackRenewalPaymentMatchesClaim(existingPayment, claim)
    ) {
      await markLegacyPackRenewalForReview(tx, {
        planId: plan.id,
        metadata: plan.metadata,
        message: LEGACY_PACK_RENEWAL_REVIEW_MESSAGE,
        claim,
      })
      return { kind: "UNSAFE" as const, reason: "payment_identity_mismatch" as const }
    }
    if (
      existingPayment &&
      ["FAILED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(
        existingPayment.status
      )
    ) {
      await markLegacyPackRenewalForReview(tx, {
        planId: plan.id,
        metadata: plan.metadata,
        message:
          "This pack refill cycle is already closed. Automatic refill remains stopped until the studio reviews it.",
        claim,
      })
      return { kind: "UNSAFE" as const, reason: "payment_cycle_closed" as const }
    }
    if (
      existingPayment &&
      (existingPayment.status !== "PENDING" ||
        Boolean(existingPayment.stripePaymentIntentId))
    ) {
      return {
        kind: "REPLAY" as const,
        reason:
          existingPayment.status === "SUCCEEDED"
            ? "payment_succeeded" as const
            : "payment_in_flight" as const,
      }
    }
    if (!existingPayment) {
      await tx.payment.create({
        data: {
          id: claim.paymentId,
          amount: claim.amountMinor,
          currency: claim.currency,
          status: "PENDING",
          description: `${plan.title} auto-renew`,
          origin: "CREDIT_PURCHASE",
          collectionMethod: "CARD_ON_FILE",
          stripeConnectedAccountId: claim.stripeConnectedAccountId,
          stripeProcessor: claim.stripeProcessor,
          studioId: claim.studioId,
          clientId: claim.clientId,
        },
      })
    }

    const now = new Date()
    await tx.clientBookingPlan.update({
      where: { id: plan.id },
      data: {
        status: "billing",
        lastBillingAttemptAt: now,
        failedBillingAt: null,
        billingFailureMessage: "Pack refill payment is being verified.",
        metadata: {
          ...metadata,
          legacyPackRefill: {
            version: 1,
            state: "RESERVED",
            claim,
            claimedAt: now.toISOString(),
          },
        },
      },
    })
    return {
      kind: "CLAIMED" as const,
      claim,
      title: plan.title,
      studio: plan.studio,
    }
  }, { maxWait: 10_000, timeout: 30_000 })
}

async function verifyLegacyStripePackProviderBoundary(
  claim: LegacyPackRenewalClaim
) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${claim.planId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${claim.paymentId} FOR UPDATE`
    )
    const plan = await tx.clientBookingPlan.findUnique({
      where: { id: claim.planId },
      include: {
        providerBillingAgreements: { select: { id: true } },
        client: { select: { stripeCustomerId: true } },
        studio: {
          select: {
            id: true,
            subdomain: true,
            stripeAccountId: true,
            stripeChargesEnabled: true,
            backupStripeEnabled: true,
            locationScopedCreditsEnabled: true,
          },
        },
      },
    })
    const payment = await tx.payment.findUnique({
      where: { id: claim.paymentId },
      select: {
        id: true,
        amount: true,
        currency: true,
        status: true,
        studioId: true,
        clientId: true,
        stripeConnectedAccountId: true,
        stripeProcessor: true,
        stripePaymentIntentId: true,
        origin: true,
        collectionMethod: true,
      },
    })
    const storedClaim = pendingLegacyPackRenewalClaimFromMetadata(plan?.metadata)
    let currentClaim: LegacyPackRenewalClaim | null = null
    if (
      plan &&
      plan.kind === "PACK" &&
      plan.lastRenewedAt &&
      plan.pricePerCycle &&
      plan.creditsPerRenewal &&
      plan.stripePaymentMethodId
    ) {
      const processor = normalizeStripeProcessor(plan.stripeProcessor)
      const accountScopeId =
        plan.stripeConnectedAccountId || plan.studio.stripeAccountId
      const stripeCustomerId = accountScopeId
        ? await resolveLegacyPackStripeCustomer(tx, {
            clientId: plan.clientId,
            storedStripeCustomerId: plan.stripeCustomerId,
            connectedAccountId: accountScopeId,
            studioStripeAccountId: plan.studio.stripeAccountId,
            legacyClientStripeCustomerId: plan.client.stripeCustomerId,
          })
        : null
      if (accountScopeId && stripeCustomerId) {
        currentClaim = buildLegacyPackRenewalClaim({
          planId: plan.id,
          studioId: plan.studioId,
          clientId: plan.clientId,
          locationId: plan.locationId,
          cycleAnchor: plan.lastRenewedAt.toISOString(),
          amountMinor: toMinorCurrencyAmount(plan.pricePerCycle, plan.currency),
          pricePerCycle: plan.pricePerCycle,
          currency: plan.currency,
          credits: plan.creditsPerRenewal,
          expiresAfterDays: legacyPackExpiryDays(plan.metadata),
          stripeProcessor: processor,
          stripeConnectedAccountId: accountScopeId,
          stripeCustomerId,
          stripePaymentMethodId: plan.stripePaymentMethodId,
        })
      }
    }
    const identityMatches = Boolean(
      plan &&
        payment &&
        storedClaim &&
        currentClaim &&
        sameLegacyPackRenewalClaim(storedClaim, claim) &&
        sameLegacyPackRenewalClaim(currentClaim, claim) &&
        plan.status === "billing" &&
        plan.autoRenew &&
        plan.stripeSubscriptionId === null &&
        plan.providerBillingAgreements.length === 0 &&
        claim.amountMinor <= internalRebillingSafetyConfig().maxAmountMinor &&
        normalizeStripeProcessor(plan.stripeProcessor) !==
          STRIPE_PROCESSOR_BACKUP &&
        resolveInternalRebillingAccess(plan.studio).ok &&
        !isBackupStripeRequestedForStudio(plan.studio) &&
        isStripeProcessorChargeEnabledForStudio(
          normalizeStripeProcessor(plan.stripeProcessor),
          plan.studio
        ) &&
        legacyPackRenewalPaymentMatchesClaim(payment, claim) &&
        payment.status === "PENDING" &&
        payment.stripePaymentIntentId === null
    )
    if (!identityMatches || !plan || !payment) {
      if (
        plan?.status === "billing" &&
        storedClaim &&
        sameLegacyPackRenewalClaim(storedClaim, claim)
      ) {
        await markLegacyPackRenewalForReview(tx, {
          planId: claim.planId,
          metadata: plan.metadata,
          message: LEGACY_PACK_RENEWAL_REVIEW_MESSAGE,
          claim,
        })
      }
      if (payment?.status === "PENDING" && !payment.stripePaymentIntentId) {
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: "FAILED",
            failureMessage: "Pack refill was stopped before contacting Stripe because its saved payment identity changed.",
          },
        })
      }
      return { kind: "UNSAFE" as const }
    }

    const refunds = await tx.paymentRefund.count({
      where: {
        paymentId: payment.id,
        status: { notIn: ["FAILED", "CANCELED"] },
      },
    })
    const creditScopeKey = legacyPackCreditScopeKey({
      studioId: plan.studioId,
      clientId: plan.clientId,
      locationId: plan.locationId,
      locationScopedCreditsEnabled: plan.studio.locationScopedCreditsEnabled,
    })
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${creditScopeKey}, 0))::text AS "lockAcquired"`
    )
    const currentCredits = await getClientCreditBalance(tx, {
      studio: plan.studio,
      studioId: plan.studioId,
      clientId: plan.clientId,
      locationId: plan.locationId,
    })
    if (refunds > 0 || currentCredits > 0) {
      await markLegacyPackRenewalForReview(tx, {
        planId: claim.planId,
        metadata: plan.metadata,
        message:
          refunds > 0
            ? RENEWAL_REFUND_CONFLICT_MESSAGE
            : "Pack refill stopped because credits changed before Stripe was contacted.",
        claim,
      })
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "FAILED",
          failureMessage:
            refunds > 0
              ? RENEWAL_REFUND_CONFLICT_MESSAGE
              : "Pack refill stopped because credits changed before Stripe was contacted.",
        },
      })
      return { kind: "UNSAFE" as const }
    }
    return { kind: "READY" as const }
  }, { maxWait: 10_000, timeout: 30_000 })
}

export async function triggerClientPackAutoRenew(planId: string) {
  const plan = await db.clientBookingPlan.findFirst({
    where: {
      id: planId,
      kind: "PACK",
      status: { in: ["active", "billing"] },
      autoRenew: true,
    },
    include: {
      providerBillingAgreements: {
        select: { id: true },
      },
      client: {
        select: {
          id: true,
          credits: true,
          stripeCustomerId: true,
        },
      },
      studio: {
        select: {
          id: true,
          subdomain: true,
          stripeAccountId: true,
          stripeChargesEnabled: true,
          backupStripeEnabled: true,
          locationScopedCreditsEnabled: true,
        },
      },
    },
  })

  if (!plan) return { renewed: false, reason: "plan_missing" as const }
  const packMetadata = isRecord(plan.metadata) ? plan.metadata : {}
  const providerNeutralPack =
    plan.stripeProcessor === "PROVIDER_NEUTRAL" ||
    plan.source === "provider_neutral" ||
    plan.source === "provider_neutral_setup" ||
    packMetadata.billingOwner === "PROVIDER_NEUTRAL" ||
    plan.providerBillingAgreements.length > 0
  if (providerNeutralPack) {
    // Provider-neutral packs must never fall through to the legacy Stripe
    // token fields, even if a switch or partial migration left those columns
    // populated. The dedicated service verifies the exact agreement, route,
    // saved authority, location, amount, and one refill operation per cycle.
    const { triggerProviderNeutralPackAutoRenew } = await import(
      "@/lib/payments/provider-pack-recurring-billing-service"
    )
    return triggerProviderNeutralPackAutoRenew(plan.id)
  }
  const claimed = await claimLegacyStripePackRenewal(plan.id)
  if (claimed.kind === "SKIPPED" || claimed.kind === "UNSAFE") {
    return { renewed: false, reason: claimed.reason }
  }
  if (claimed.kind === "REPLAY") {
    return { renewed: false, reason: claimed.reason }
  }

  const renewalClaim = claimed.claim
  const stripeProcessor = normalizeStripeProcessor(
    renewalClaim.stripeProcessor
  )
  const accountScopeId = renewalClaim.stripeConnectedAccountId
  const stripeCustomerId = renewalClaim.stripeCustomerId
  const creditsPerRenewal = renewalClaim.credits
  try {
    await verifyStripeProcessorCanCharge(stripeProcessor, accountScopeId)
  } catch (error) {
    console.error("Pack auto-renew Stripe ownership verification failed:", error)
    await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${renewalClaim.paymentId} FOR UPDATE`
      )
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${renewalClaim.planId} FOR UPDATE`
      )
      const currentPlan = await tx.clientBookingPlan.findUnique({
        where: { id: renewalClaim.planId },
        select: { status: true, metadata: true },
      })
      const currentClaim = pendingLegacyPackRenewalClaimFromMetadata(
        currentPlan?.metadata
      )
      if (
        currentPlan?.status === "billing" &&
        currentClaim &&
        sameLegacyPackRenewalClaim(currentClaim, renewalClaim)
      ) {
        await markLegacyPackRenewalForReview(tx, {
          planId: renewalClaim.planId,
          metadata: currentPlan.metadata,
          message: "Stripe account ownership could not be verified. Automatic pack refill is stopped for studio review.",
          claim: renewalClaim,
        })
      }
      await tx.payment.updateMany({
        where: {
          id: renewalClaim.paymentId,
          status: "PENDING",
          stripePaymentIntentId: null,
        },
        data: {
          status: "FAILED",
          failureMessage:
            "Pack refill stopped before charging because Stripe account ownership could not be verified.",
        },
      })
    }, { maxWait: 10_000, timeout: 30_000 })
    return { renewed: false, reason: "stripe_unavailable" as const }
  }
  const runtime = getStripeRuntime(stripeProcessor, accountScopeId)
  const providerBoundary =
    await verifyLegacyStripePackProviderBoundary(renewalClaim)
  if (providerBoundary.kind !== "READY") {
    return { renewed: false, reason: "claim_identity_changed" as const }
  }
  const currency = renewalClaim.currency
  const amountMinor = renewalClaim.amountMinor
  const payment = { id: renewalClaim.paymentId }

  let providerCallStarted = false
  let observedPaymentIntentId: string | null = null
  let observedStripeChargeId: string | null = null
  let succeededPaymentIntent: { id: string; stripeChargeId: string } | null = null

  try {
    providerCallStarted = true
    const paymentIntent = await runtime.stripe.paymentIntents.create(
      {
        amount: amountMinor,
        currency,
        customer: stripeCustomerId,
        payment_method: renewalClaim.stripePaymentMethodId,
        confirm: true,
        off_session: true,
        metadata: {
          type: "class_pack_auto_renew",
          clientId: renewalClaim.clientId,
          studioId: renewalClaim.studioId,
          bookingPlanId: renewalClaim.planId,
          paymentId: payment.id,
          current_payment_id: payment.id,
          creditsPurchased: String(creditsPerRenewal),
          cycleAnchor: renewalClaim.cycleAnchor,
          legacyPackCycleHash: renewalClaim.cycleHash,
          legacyPackClaimHash: renewalClaim.claimHash,
          ...getStripeMetadata(stripeProcessor),
        },
      },
      getStripeRequestOptions(runtime, {
        idempotencyKey: renewalClaim.stripeIdempotencyKey,
      })
    )
    observedPaymentIntentId = paymentIntent.id
    observedStripeChargeId =
      typeof paymentIntent.latest_charge === "string"
        ? paymentIntent.latest_charge
        : paymentIntent.latest_charge?.id || null
    const returnedCustomerId =
      typeof paymentIntent.customer === "string"
        ? paymentIntent.customer
        : paymentIntent.customer?.id || null
    const returnedPaymentMethodId =
      typeof paymentIntent.payment_method === "string"
        ? paymentIntent.payment_method
        : paymentIntent.payment_method?.id || null
    if (
      paymentIntent.amount !== renewalClaim.amountMinor ||
      normalizeCurrencyCode(paymentIntent.currency) !== renewalClaim.currency ||
      returnedCustomerId !== renewalClaim.stripeCustomerId ||
      returnedPaymentMethodId !== renewalClaim.stripePaymentMethodId ||
      paymentIntent.metadata?.bookingPlanId !== renewalClaim.planId ||
      paymentIntent.metadata?.studioId !== renewalClaim.studioId ||
      paymentIntent.metadata?.clientId !== renewalClaim.clientId ||
      paymentIntent.metadata?.paymentId !== renewalClaim.paymentId ||
      paymentIntent.metadata?.current_payment_id !== renewalClaim.paymentId ||
      paymentIntent.metadata?.cycleAnchor !== renewalClaim.cycleAnchor ||
      paymentIntent.metadata?.legacyPackCycleHash !== renewalClaim.cycleHash ||
      paymentIntent.metadata?.legacyPackClaimHash !== renewalClaim.claimHash
    ) {
      throw new Error(
        "Stripe pack refill identity does not match its durable plan-and-cycle claim"
      )
    }

    if (paymentIntent.status === "processing") {
      await recordAmbiguousRenewalProviderOutcome({
        paymentId: payment.id,
        studioId: renewalClaim.studioId,
        clientId: renewalClaim.clientId,
        planId: renewalClaim.planId,
        planKind: "PACK",
        paymentIntentId: paymentIntent.id,
        stripeChargeId: observedStripeChargeId,
        stripeConnectedAccountId: accountScopeId,
        stripeProcessor,
      })
      return { renewed: false, reason: "processing" as const }
    }

    if (paymentIntent.status !== "succeeded") {
      const failureWrite = await runGuardedRenewalPaymentWrite({
        paymentId: payment.id,
        studioId: renewalClaim.studioId,
        clientId: renewalClaim.clientId,
        planId: renewalClaim.planId,
        planKind: "PACK",
        expectedPaymentIntentId: paymentIntent.id,
      }, async (tx) => {
        const message = `Automatic pack refill stopped because Stripe requires action (${paymentIntent.status}).`
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: "FAILED",
            stripePaymentIntentId: paymentIntent.id,
            failureMessage: message,
          },
        })
        await stopRenewalPlanAfterUnsafePayment(
          tx,
          {
            paymentId: payment.id,
            studioId: renewalClaim.studioId,
            clientId: renewalClaim.clientId,
            planId: renewalClaim.planId,
            planKind: "PACK",
            expectedPaymentIntentId: paymentIntent.id,
          },
          message
        )
      })
      if (failureWrite.kind !== "WRITTEN") {
        return { renewed: false, reason: "refund_conflict" as const }
      }
      return { renewed: false, reason: "requires_action" as const }
    }

    succeededPaymentIntent = requireSucceededRenewalPaymentIntentIdentity(paymentIntent, {
      paymentId: payment.id,
      planId: renewalClaim.planId,
      studioId: renewalClaim.studioId,
      clientId: renewalClaim.clientId,
      amountMinor,
      currency,
    })
    const succeededStripeChargeId = succeededPaymentIntent.stripeChargeId
    const identityWrite = await persistSucceededRenewalPaymentIdentity({
      paymentId: payment.id,
      studioId: renewalClaim.studioId,
      clientId: renewalClaim.clientId,
      planId: renewalClaim.planId,
      planKind: "PACK",
      paymentIntentId: succeededPaymentIntent.id,
      stripeChargeId: succeededPaymentIntent.stripeChargeId,
      stripeConnectedAccountId: accountScopeId,
      stripeProcessor,
    })
    if (identityWrite.kind !== "WRITTEN") {
      return { renewed: false, reason: "refund_conflict" as const }
    }

    const expiresAfterDays = renewalClaim.expiresAfterDays
    const now = new Date()

    const settlement = await db.$transaction(async (tx) => {
      const guardInput: RenewalPaymentWriteGuardInput = {
        paymentId: payment.id,
        studioId: renewalClaim.studioId,
        clientId: renewalClaim.clientId,
        planId: renewalClaim.planId,
        planKind: "PACK",
        expectedPaymentIntentId: paymentIntent.id,
      }
      const guard = await lockAndReadRenewalPaymentForWrite(tx, guardInput)
      if (guard.kind !== "READY") {
        await stopRenewalPlanAfterUnsafePayment(
          tx,
          guardInput,
          guard.kind === "REFUND_CONFLICT"
            ? RENEWAL_REFUND_CONFLICT_MESSAGE
            : "Automatic renewal stopped because its payment record could not be verified."
        )
        return guard
      }

      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "SUCCEEDED",
          stripePaymentIntentId: paymentIntent.id,
          stripeChargeId: succeededStripeChargeId,
          stripeConnectedAccountId: accountScopeId,
          stripeProcessor,
        },
      })
      const cycleSettlementLockKey =
        `legacy-pack-settlement:${renewalClaim.planId}:${renewalClaim.cycleAnchor}`
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${cycleSettlementLockKey}, 0))::text AS "lockAcquired"`
      )
      const existingPaymentGrants = await tx.clientCreditGrant.findMany({
        where: { paymentId: payment.id },
        orderBy: { id: "asc" },
        select: {
          id: true,
          kind: true,
          studioId: true,
          clientId: true,
          locationId: true,
          clientBookingPlanId: true,
          totalCredits: true,
        },
      })
      if (existingPaymentGrants.length > 1) {
        throw new Error("Pack renewal payment has multiple credit grants")
      }
      const existingPaymentGrant = existingPaymentGrants[0]
      const existingGrantLedgerCount = existingPaymentGrant
        ? await tx.clientCreditLedger.count({
            where: {
              paymentId: payment.id,
              clientCreditGrantId: existingPaymentGrant.id,
              clientBookingPlanId: renewalClaim.planId,
              delta: creditsPerRenewal,
            },
          })
        : 0
      if (
        existingPaymentGrant &&
        (existingPaymentGrant.kind !== ClientCreditGrantKind.PACK ||
          existingPaymentGrant.studioId !== renewalClaim.studioId ||
          existingPaymentGrant.clientId !== renewalClaim.clientId ||
          existingPaymentGrant.locationId !== renewalClaim.locationId ||
          existingPaymentGrant.clientBookingPlanId !== renewalClaim.planId ||
          existingPaymentGrant.totalCredits !== creditsPerRenewal ||
          existingGrantLedgerCount !== 1)
      ) {
        throw new Error("Pack renewal payment credit grant identity is invalid")
      }
      if (!existingPaymentGrant) {
        const conflictingCycleGrant = await tx.clientCreditGrant.findFirst({
          where: {
            studioId: renewalClaim.studioId,
            clientId: renewalClaim.clientId,
            clientBookingPlanId: renewalClaim.planId,
            paymentId: { not: payment.id },
            metadata: {
              path: ["legacyPackCycleAnchor"],
              equals: renewalClaim.cycleAnchor,
            },
          },
          select: { id: true },
        })
        if (conflictingCycleGrant) {
          throw new Error("Pack refill cycle is already funded by another payment")
        }
        await grantClientCredits(tx, {
          studio: claimed.studio,
          studioId: renewalClaim.studioId,
          clientId: renewalClaim.clientId,
          locationId: renewalClaim.locationId,
          amount: creditsPerRenewal,
          ledger: {
            reason: "pack_auto_renew",
            source: "stripe",
            paymentId: payment.id,
            clientBookingPlanId: renewalClaim.planId,
          },
          grant: {
            kind: ClientCreditGrantKind.PACK,
            title: claimed.title,
            startsAt: now,
            expiresAt: addDays(now, expiresAfterDays),
            amountPaid: renewalClaim.pricePerCycle,
            currency,
            metadata: {
              legacyPackCycleAnchor: renewalClaim.cycleAnchor,
              legacyPackCycleHash: renewalClaim.cycleHash,
              legacyPackClaimHash: renewalClaim.claimHash,
            },
          },
        })
      }
      // Payment -> Grant -> Plan is the shared lifecycle lock order. If the
      // client cancelled while Stripe was confirming, the paid pack remains
      // granted but this re-read prevents settlement from reviving auto-renew.
      const currentPlan = await lockAndReadRenewalPlanForSettlement(tx, {
        planId: renewalClaim.planId,
        studioId: renewalClaim.studioId,
        clientId: renewalClaim.clientId,
        planKind: "PACK",
      })
      const packLifecycle = settledRenewalPlanLifecycle(
        currentPlan,
        "PACK",
        now
      )
      const settledAfterLaterPurchase = Boolean(
        currentPlan.lastRenewedAt && currentPlan.lastRenewedAt > now
      )
      await tx.clientBookingPlan.update({
        where: { id: renewalClaim.planId },
        data: {
          lastRenewedAt: settledAfterLaterPurchase
            ? currentPlan.lastRenewedAt
            : now,
          lastBillingAttemptAt:
            currentPlan.lastBillingAttemptAt &&
            currentPlan.lastBillingAttemptAt > now
              ? currentPlan.lastBillingAttemptAt
              : now,
          ...(packLifecycle.status === "active" && packLifecycle.autoRenew
            ? { failedBillingAt: null, billingFailureMessage: null }
            : {}),
          metadata: {
            ...(isRecord(currentPlan.metadata) ? currentPlan.metadata : {}),
            legacyPackRefill: {
              version: 1,
              state: settledAfterLaterPurchase
                ? "SETTLED_AFTER_LATER_PURCHASE"
                : "SETTLED",
              claim: renewalClaim,
              settledAt: now.toISOString(),
            },
          },
          ...packLifecycle,
        },
      })
      return { kind: "SETTLED" as const }
    }, { maxWait: 10_000, timeout: 30_000 })

    if (settlement.kind !== "SETTLED") {
      return { renewed: false, reason: "refund_conflict" as const }
    }

    return { renewed: true, reason: "succeeded" as const }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Auto-renew failed"
    const failedPaymentIntent = extractPaymentIntentFromStripeError(error)
    const failedIntentMatchesClaim = Boolean(
      failedPaymentIntent &&
        failedPaymentIntent.status !== "succeeded" &&
        failedPaymentIntent.amount === renewalClaim.amountMinor &&
        normalizeCurrencyCode(failedPaymentIntent.currency) ===
          renewalClaim.currency &&
        failedPaymentIntent.metadata?.bookingPlanId === renewalClaim.planId &&
        failedPaymentIntent.metadata?.studioId === renewalClaim.studioId &&
        failedPaymentIntent.metadata?.clientId === renewalClaim.clientId &&
        (failedPaymentIntent.metadata?.paymentId === renewalClaim.paymentId ||
          failedPaymentIntent.metadata?.current_payment_id ===
            renewalClaim.paymentId) &&
        failedPaymentIntent.metadata?.legacyPackCycleHash ===
          renewalClaim.cycleHash &&
        failedPaymentIntent.metadata?.legacyPackClaimHash ===
          renewalClaim.claimHash
    )
    if (providerCallStarted && failedPaymentIntent && failedIntentMatchesClaim) {
      const actionMessage = `Automatic pack refill stopped because Stripe requires action (${failedPaymentIntent.status}).`
      const failureWrite = await runGuardedRenewalPaymentWrite(
        {
          paymentId: payment.id,
          studioId: renewalClaim.studioId,
          clientId: renewalClaim.clientId,
          planId: renewalClaim.planId,
          planKind: "PACK",
          expectedPaymentIntentId: failedPaymentIntent.id,
        },
        async (tx) => {
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: "FAILED",
              stripePaymentIntentId: failedPaymentIntent.id,
              stripeChargeId:
                typeof failedPaymentIntent.latest_charge === "string"
                  ? failedPaymentIntent.latest_charge
                  : failedPaymentIntent.latest_charge?.id || null,
              stripeConnectedAccountId: accountScopeId,
              stripeProcessor,
              failureMessage: actionMessage,
            },
          })
          await stopRenewalPlanAfterUnsafePayment(
            tx,
            {
              paymentId: payment.id,
              studioId: renewalClaim.studioId,
              clientId: renewalClaim.clientId,
              planId: renewalClaim.planId,
              planKind: "PACK",
              expectedPaymentIntentId: failedPaymentIntent.id,
            },
            actionMessage
          )
        }
      )
      return {
        renewed: false,
        reason:
          failureWrite.kind === "WRITTEN"
            ? "requires_action" as const
            : "refund_conflict" as const,
        message: actionMessage,
      }
    }
    if (providerCallStarted && !succeededPaymentIntent) {
      await recordAmbiguousRenewalProviderOutcome({
        paymentId: payment.id,
        studioId: renewalClaim.studioId,
        clientId: renewalClaim.clientId,
        planId: renewalClaim.planId,
        planKind: "PACK",
        paymentIntentId: observedPaymentIntentId,
        stripeChargeId: observedStripeChargeId,
        stripeConnectedAccountId: accountScopeId,
        stripeProcessor,
      })
      return {
        renewed: false,
        reason: "provider_outcome_unknown" as const,
        message,
      }
    }
    const failureWrite = await runGuardedRenewalPaymentWrite({
      paymentId: payment.id,
      studioId: renewalClaim.studioId,
      clientId: renewalClaim.clientId,
      planId: renewalClaim.planId,
      planKind: "PACK",
      expectedPaymentIntentId: succeededPaymentIntent?.id,
    }, async (tx) => {
      if (
        succeededPaymentIntent &&
        (await hasSettledRenewalPaymentGrant(tx, {
          paymentId: payment.id,
          planId: renewalClaim.planId,
          planKind: "PACK",
        }))
      ) {
        return
      }
      await tx.payment.update({
        where: { id: payment.id },
        data: succeededPaymentIntent
          ? {
              status: "SUCCEEDED",
              stripePaymentIntentId: succeededPaymentIntent.id,
              stripeChargeId: succeededPaymentIntent.stripeChargeId,
              stripeConnectedAccountId: accountScopeId,
              stripeProcessor,
              failureMessage: RENEWAL_SETTLEMENT_FAILURE_MESSAGE,
            }
          : {
              status: "FAILED",
              failureMessage: message,
            },
      })
      if (succeededPaymentIntent) {
        await stopRenewalPlanAfterUnsafePayment(
          tx,
          {
            paymentId: payment.id,
            studioId: renewalClaim.studioId,
            clientId: renewalClaim.clientId,
            planId: renewalClaim.planId,
            planKind: "PACK",
            expectedPaymentIntentId: succeededPaymentIntent.id,
          },
          RENEWAL_SETTLEMENT_FAILURE_MESSAGE
        )
      } else {
        await stopRenewalPlanAfterUnsafePayment(
          tx,
          {
            paymentId: payment.id,
            studioId: renewalClaim.studioId,
            clientId: renewalClaim.clientId,
            planId: renewalClaim.planId,
            planKind: "PACK",
          },
          `Automatic pack refill failed before Stripe returned a payment result: ${message}`
        )
      }
    })
    if (failureWrite.kind !== "WRITTEN") {
      return { renewed: false, reason: "refund_conflict" as const, message }
    }
    return { renewed: false, reason: "failed" as const, message }
  }
}

export async function processDueClientMembershipRebilling(
  limit = 50,
  options: { now?: Date; maxProviderCallsPerRun?: number } = {}
) {
  const now = options.now || new Date()
  const configuredRebillingSafety = internalRebillingSafetyConfig()
  const rebillingSafety = {
    ...configuredRebillingSafety,
    maxProviderCallsPerRun: boundedRecurringBillingProviderCallBudget(
      configuredRebillingSafety.maxProviderCallsPerRun,
      options.maxProviderCallsPerRun
    ),
  }
  const allowedStudioKeys = [...rebillingSafety.allowedStudios]
  const disabledStudioKeys = [...parseDisabledBillingStudios()]
  const initialDueCutoff = new Date(
    now.getTime() - rebillingSafety.initialDueWindowHours * 60 * 60 * 1000
  )
  const retryDueCutoff = new Date(
    now.getTime() - MEMBERSHIP_RETRY_WINDOW_HOURS * 60 * 60 * 1000
  )
  const oldestBillingDueCutoff = new Date(
    Math.min(initialDueCutoff.getTime(), retryDueCutoff.getTime())
  )
  const staleBillingCutoff = new Date(now.getTime() - 30 * 60 * 1000)
  const pendingRetryQueryCutoff = new Date(now.getTime() - 23 * 60 * 60 * 1000)
  const legacyStripeMembershipScope = {
    kind: "MEMBERSHIP",
    autoRenew: true,
    // This worker is the historical Stripe path. Once a plan has any
    // provider-neutral billing agreement, it must never fall through and
    // charge a copied or stale Stripe token.
    providerBillingAgreements: { none: {} },
    stripeSubscriptionId: null,
    stripeProcessor: STRIPE_PROCESSOR_PRIMARY,
    studio: {
      ...(rebillingSafety.allowAllStudios
        ? {}
        : {
            OR: [
              { id: { in: allowedStudioKeys } },
              { subdomain: { in: allowedStudioKeys } },
            ],
          }),
      ...(disabledStudioKeys.length > 0
        ? {
            NOT: {
              OR: [
                { id: { in: disabledStudioKeys } },
                { subdomain: { in: disabledStudioKeys } },
              ],
            },
          }
        : {}),
    },
  } satisfies Prisma.ClientBookingPlanWhereInput
  const chargeableDueWindow = {
    OR: [
      {
        status: "active",
        nextChargeAt: { gte: initialDueCutoff, lte: now },
      },
      {
        status: "pending_payment",
        nextChargeAt: { gte: retryDueCutoff, lte: now },
        OR: [
          { lastBillingAttemptAt: null },
          { lastBillingAttemptAt: { lt: pendingRetryQueryCutoff } },
        ],
      },
      {
        status: "billing",
        nextChargeAt: { gte: oldestBillingDueCutoff, lte: now },
        OR: [
          { lastBillingAttemptAt: null },
          { lastBillingAttemptAt: { lt: staleBillingCutoff } },
        ],
      },
    ],
  } satisfies Prisma.ClientBookingPlanWhereInput

  // First remove unsafe backlog rows from automatic billing. This scan is
  // deliberately separate from the charge candidate query so an old row can
  // never become chargeable merely because a worker was enabled repeatedly.
  // The optimistic updatedAt predicate prevents quarantining a row that a
  // customer or studio changed after this safety assessment.
  const quarantineCandidateInclude = {
    studio: {
      select: { id: true, subdomain: true, backupStripeEnabled: true },
    },
  } satisfies Prisma.ClientBookingPlanInclude
  type LegacyMembershipQuarantineCandidate =
    Prisma.ClientBookingPlanGetPayload<{
      include: typeof quarantineCandidateInclude
    }>
  let quarantined = 0
  let quarantineScanned = 0
  let quarantineCursor: string | null = null
  while (true) {
    const quarantineCandidates: LegacyMembershipQuarantineCandidate[] =
      await db.clientBookingPlan.findMany({
        where: {
          ...legacyStripeMembershipScope,
          OR: [
            {
              status: "active",
              OR: [{ nextChargeAt: null }, { nextChargeAt: { lte: now } }],
            },
            { status: "pending_payment" },
            {
              status: "billing",
              OR: [
                { lastBillingAttemptAt: null },
                { lastBillingAttemptAt: { lt: staleBillingCutoff } },
              ],
            },
          ],
        },
        include: quarantineCandidateInclude,
        orderBy: { id: "asc" },
        take: 500,
        ...(quarantineCursor
          ? { cursor: { id: quarantineCursor }, skip: 1 }
          : {}),
      })
    if (quarantineCandidates.length === 0) break
    quarantineScanned += quarantineCandidates.length
    quarantineCursor = quarantineCandidates.at(-1)!.id
    for (const candidate of quarantineCandidates) {
      if (!resolveInternalRebillingAccess(candidate.studio).ok) continue
      if (isBackupStripeRequestedForStudio(candidate.studio)) continue
      const safety = assessLegacyMembershipRebillingSafety({
        plan: candidate,
        now,
        initialDueWindowHours: rebillingSafety.initialDueWindowHours,
      })
      if (!safety.quarantine) continue
      const result = await db.clientBookingPlan.updateMany({
        where: {
          id: candidate.id,
          status: candidate.status,
          autoRenew: true,
          updatedAt: candidate.updatedAt,
          providerBillingAgreements: { none: {} },
          stripeSubscriptionId: null,
          stripeProcessor: STRIPE_PROCESSOR_PRIMARY,
        },
        data: {
          status: "manual_review",
          nextChargeAt: null,
          billingFailureMessage: `${LEGACY_MEMBERSHIP_REBILLING_QUARANTINE_MESSAGE} Safety reason: ${safety.reason}.`,
        },
      })
      quarantined += result.count
    }
    if (quarantineCandidates.length < 500) break
  }

  const plans = await db.clientBookingPlan.findMany({
    where: {
      ...legacyStripeMembershipScope,
      AND: [chargeableDueWindow],
    },
    include: {
      client: { select: { stripeCustomerId: true } },
      studio: { select: { id: true, subdomain: true, stripeAccountId: true, stripeChargesEnabled: true, backupStripeEnabled: true, locationScopedCreditsEnabled: true } },
    },
    orderBy: { nextChargeAt: "asc" },
    take: Math.max(1, Math.min(200, limit)),
  })

  let charged = 0
  let failed = 0
  let skipped = 0
  let claimed = 0
  let disabled = 0
  let retrying = 0
  let finalFailed = 0
  let futureBookingsCancelled = 0
  let paused = 0
  let providerCallsStarted = 0
  let amountCapBlocked = 0

  for (const plan of plans) {
    if (providerCallsStarted >= rebillingSafety.maxProviderCallsPerRun) {
      skipped += 1
      continue
    }
    const stripeProcessor = normalizeStripeProcessor(plan.stripeProcessor)
    // Legacy BACKUP plans are terminal one-time purchases. Skip them before
    // due-state evaluation, claim writes, retry counters, or failure handling;
    // an HQ toggle change must never wake unattended backup billing.
    if (stripeProcessor === STRIPE_PROCESSOR_BACKUP) {
      skipped += 1
      disabled += 1
      continue
    }
    // HQ's backup toggle is an emergency stop for PRIMARY recurring charges,
    // not just a router for new checkout attempts. Skip before due evaluation
    // and before claiming the plan so an outage cannot advance retry state or
    // cancel future membership reservations.
    const currentStudioRouting = await db.studio.findUnique({
      where: { id: plan.studioId },
      select: { backupStripeEnabled: true },
    })
    if (
      !currentStudioRouting ||
      isBackupStripeRequestedForStudio(currentStudioRouting)
    ) {
      skipped += 1
      disabled += 1
      continue
    }
    const candidateSafety = assessLegacyMembershipRebillingSafety({
      plan,
      now,
      initialDueWindowHours: rebillingSafety.initialDueWindowHours,
    })
    if (!candidateSafety.eligible) {
      if (candidateSafety.quarantine) {
        const quarantine = await db.clientBookingPlan.updateMany({
          where: {
            id: plan.id,
            status: plan.status,
            autoRenew: true,
            updatedAt: plan.updatedAt,
            providerBillingAgreements: { none: {} },
            stripeSubscriptionId: null,
            stripeProcessor: STRIPE_PROCESSOR_PRIMARY,
          },
          data: {
            status: "manual_review",
            nextChargeAt: null,
            billingFailureMessage: `${LEGACY_MEMBERSHIP_REBILLING_QUARANTINE_MESSAGE} Safety reason: ${candidateSafety.reason}.`,
          },
        })
        quarantined += quarantine.count
      }
      skipped += 1
      continue
    }
    if (
      !isMembershipRebillingDue({
        status: plan.status,
        nextChargeAt: plan.nextChargeAt,
        currentIntervalStart: plan.currentIntervalStart,
        currentIntervalEnd: plan.currentIntervalEnd,
        failedBillingAt: plan.failedBillingAt,
        lastBillingAttemptAt: plan.lastBillingAttemptAt,
        metadata: plan.metadata,
        now,
        staleBillingCutoff,
        pendingRetryCutoff: pendingRetryQueryCutoff,
        initialDueWindowHours: rebillingSafety.initialDueWindowHours,
      })
    ) {
      skipped += 1
      continue
    }

    const rebillingAccess = resolveInternalRebillingAccess(plan.studio)
    if (!rebillingAccess.ok) {
      skipped += 1
      disabled += 1
      continue
    }

    const claim = await db.clientBookingPlan.updateMany({
      where: {
        id: plan.id,
        kind: "MEMBERSHIP",
        autoRenew: true,
        status: plan.status,
        updatedAt: plan.updatedAt,
        nextChargeAt: plan.nextChargeAt,
        currentIntervalEnd: plan.currentIntervalEnd,
        failedBillingAt: plan.failedBillingAt,
        providerBillingAgreements: { none: {} },
        stripeSubscriptionId: null,
        stripeProcessor: STRIPE_PROCESSOR_PRIMARY,
        ...(isBackupStripeMasterEnabled()
          ? { studio: { backupStripeEnabled: false } }
          : {}),
        AND: [chargeableDueWindow],
      },
      data: {
        status: "billing",
        lastBillingAttemptAt: now,
        billingFailureMessage: null,
      },
    })

    if (claim.count !== 1) {
      skipped += 1
      continue
    }
    claimed += 1

    // The due-plan query is only a candidate snapshot. A pause can commit while
    // this claim waits for the plan row, so re-read metadata after the claim has
    // committed before deciding whether this interval may be charged.
    const claimedPlanState = await db.clientBookingPlan.findUnique({
      where: { id: plan.id },
      select: {
        status: true,
        autoRenew: true,
        nextChargeAt: true,
        currentIntervalEnd: true,
        failedBillingAt: true,
        lastBillingAttemptAt: true,
        metadata: true,
        updatedAt: true,
        stripeSubscriptionId: true,
        stripeProcessor: true,
        stripeConnectedAccountId: true,
        providerBillingAgreements: { select: { id: true } },
      },
    })
    if (!claimedPlanState) {
      skipped += 1
      continue
    }
    const claimedSafety = assessLegacyMembershipRebillingSafety({
      plan: claimedPlanState,
      now,
      initialDueWindowHours: rebillingSafety.initialDueWindowHours,
    })
    if (
      claimedPlanState.status !== "billing" ||
      !claimedPlanState.autoRenew ||
      claimedPlanState.lastBillingAttemptAt?.getTime() !== now.getTime() ||
      claimedPlanState.stripeSubscriptionId !== null ||
      claimedPlanState.stripeProcessor !== STRIPE_PROCESSOR_PRIMARY ||
      claimedPlanState.stripeConnectedAccountId !==
        plan.stripeConnectedAccountId ||
      claimedPlanState.providerBillingAgreements.length !== 0 ||
      !sameLegacyMembershipRebillingChargeIdentity(
        candidateSafety,
        claimedSafety
      )
    ) {
      const quarantine = await db.clientBookingPlan.updateMany({
        where: {
          id: plan.id,
          status: "billing",
          autoRenew: true,
          lastBillingAttemptAt: now,
          updatedAt: claimedPlanState.updatedAt,
        },
        data: {
          status: "manual_review",
          nextChargeAt: null,
          billingFailureMessage: `${LEGACY_MEMBERSHIP_REBILLING_QUARANTINE_MESSAGE} Safety reason: CLAIM_RECHECK_FAILED_${claimedSafety.reason}.`,
        },
      })
      quarantined += quarantine.count
      skipped += 1
      continue
    }
    const claimedPlanMetadata = claimedPlanState.metadata

    const plannedInterval = resolveMembershipBillingAttemptInterval({
      ...plan,
      metadata: claimedPlanMetadata,
    })

    const scheduledPause = plannedInterval
      ? readMembershipPauseState(claimedPlanMetadata)
      : null
    if (
      plannedInterval?.intervalEnd &&
      isPauseForInterval(scheduledPause, plannedInterval.intervalStart, plannedInterval.intervalEnd)
    ) {
      const cancelledBookingIds = await db.$transaction(async (tx) => {
        const cancelledIds = await cancelFutureMembershipReservationBookings(tx, {
          studio: plan.studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          planId: plan.id,
          intervalStart: plannedInterval.intervalStart,
          intervalEnd: plannedInterval.intervalEnd,
          reason: "Membership paused for this billing period.",
          source: "membership_scheduled_pause",
        })
        await expireClientCreditGrants(tx, {
          studio: plan.studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          now,
        })
        await tx.clientBookingPlan.update({
          where: { id: plan.id },
          data: {
            status: "active",
            currentIntervalStart: plannedInterval.intervalStart,
            currentIntervalEnd: plannedInterval.intervalEnd,
            nextChargeAt: plannedInterval.intervalEnd,
            creditsUsedInInterval: plan.creditsPerInterval || 0,
            lastBillingAttemptAt: now,
            failedBillingAt: null,
            billingFailureMessage: null,
            metadata: mergeMembershipPauseState(claimedPlanMetadata, null),
          },
        })
        return cancelledIds
      })
      scheduleCancelledReservationJobs(cancelledBookingIds)
      paused += 1
      skipped += 1
      futureBookingsCancelled += cancelledBookingIds.length
      continue
    }

    let attemptNumber: MembershipBillingAttemptNumber = 1
    const retryState = plannedInterval
      ? readMembershipRebillingState(claimedPlanMetadata, plannedInterval.intervalStart)
      : null
    if (plannedInterval && retryState?.failedAttempts) {
      const completedAttemptNumbers = Array.from(
        { length: Math.min(retryState.failedAttempts, MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS) },
        (_value, index) => index + 1
      )
      const sweep = resolveMembershipRetrySweep({
        originalFailureAt: new Date(retryState.firstFailedAt),
        completedAttemptNumbers,
        now,
      })
      let lastSkippedBillingAttemptId: string | null = null
      for (const skippedAttemptNumber of sweep.skippedAttemptNumbers) {
        const skippedBillingAttempt = await db.membershipBillingAttempt.upsert({
          where: {
            clientBookingPlanId_billingPeriodStart_attemptNumber: {
              clientBookingPlanId: plan.id,
              billingPeriodStart: plannedInterval.intervalStart,
              attemptNumber: skippedAttemptNumber,
            },
          },
          update: {},
          create: {
            studioId: plan.studioId,
            clientId: plan.clientId,
            clientBookingPlanId: plan.id,
            billingPeriodStart: plannedInterval.intervalStart,
            billingPeriodEnd: plannedInterval.intervalEnd,
            attemptNumber: skippedAttemptNumber,
            scheduledFor: membershipRetryScheduledAt(
              new Date(retryState.firstFailedAt),
              skippedAttemptNumber
            ),
            completedAt: now,
            status: "SKIPPED",
            failureBucket: "SOFT",
            retryDecision: "RETRY_WINDOW_SKIPPED",
          },
        })
        lastSkippedBillingAttemptId = skippedBillingAttempt.id
      }

      if (sweep.kind === "WAIT") {
        const skippedThrough = sweep.skippedAttemptNumbers.at(-1)
        await db.clientBookingPlan.update({
          where: { id: plan.id },
          data: {
            status: "pending_payment",
            nextChargeAt: sweep.scheduledAt,
            lastBillingAttemptAt: plan.lastBillingAttemptAt,
            metadata: mergeMembershipRebillingState(claimedPlanMetadata, {
              ...retryState,
              failedAttempts: skippedThrough || retryState.failedAttempts,
              nextRetryAt: sweep.scheduledAt.toISOString(),
            }),
          },
        })
        skipped += 1
        continue
      }
      if (sweep.kind === "EXHAUSTED") {
        const terminalAttempt = await db.membershipBillingAttempt.upsert({
          where: {
            clientBookingPlanId_billingPeriodStart_attemptNumber: {
              clientBookingPlanId: plan.id,
              billingPeriodStart: plannedInterval.intervalStart,
              attemptNumber: MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS,
            },
          },
          update: { retryDecision: "SUBSCRIPTION_PAUSED" },
          create: {
            studioId: plan.studioId,
            clientId: plan.clientId,
            clientBookingPlanId: plan.id,
            billingPeriodStart: plannedInterval.intervalStart,
            billingPeriodEnd: plannedInterval.intervalEnd,
            attemptNumber: MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS,
            scheduledFor: membershipRetryScheduledAt(
              new Date(retryState.firstFailedAt),
              MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS
            ),
            completedAt: now,
            status: "SKIPPED",
            failureBucket: "SOFT",
            retryDecision: "SUBSCRIPTION_PAUSED",
          },
        })
        const cancelledBookingIds = await db.$transaction(async (tx) => {
          await tx.clientBookingPlan.update({
            where: { id: plan.id },
            data: {
              status: "paused",
              nextChargeAt: null,
              lastBillingAttemptAt: now,
              billingFailureMessage: "Membership renewal paused because all permitted retry windows have passed.",
              metadata: mergeMembershipRebillingState(claimedPlanMetadata, {
                ...retryState,
                failedAttempts: MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS,
                nextRetryAt: null,
                finalFailureAt: now.toISOString(),
              }),
            },
          })
          return cancelFutureMembershipReservationBookings(tx, {
            studio: plan.studio,
            studioId: plan.studioId,
            clientId: plan.clientId,
            planId: plan.id,
            intervalStart: plannedInterval.intervalStart,
            intervalEnd: plannedInterval.intervalEnd,
            reason: "All permitted membership retry windows passed without a successful payment.",
            source: "membership_rebill_retry_windows_exhausted",
            failedPaymentAt: new Date(retryState.firstFailedAt),
          })
        })
        scheduleCancelledReservationJobs(cancelledBookingIds)
        await sendMembershipDunningMemberNotification(
          lastSkippedBillingAttemptId || terminalAttempt.id
        )
        futureBookingsCancelled += cancelledBookingIds.length
        finalFailed += 1
        skipped += 1
        continue
      }
      attemptNumber = sweep.attemptNumber
      retrying += 1
    }

    async function stopMembershipForConfigurationReview(message: string) {
      return db.clientBookingPlan.updateMany({
        where: {
          id: plan.id,
          autoRenew: true,
          status: { notIn: ["ending", "cancelled"] },
        },
        data: {
          status: "manual_review",
          nextChargeAt: null,
          lastBillingAttemptAt: now,
          failedBillingAt: plan.failedBillingAt || now,
          billingFailureMessage: message,
        },
      })
    }

    if (
      !plan.pricePerCycle ||
      !plan.creditsPerInterval ||
      !plan.stripePaymentMethodId ||
      !plan.stripeConnectedAccountId ||
      !plan.billingInterval ||
      !plan.billingIntervalCount
    ) {
      skipped += 1
      await stopMembershipForConfigurationReview("Membership billing details are incomplete; studio review is required.")
      continue
    }

    const stripeCustomerId = await resolveBillingCustomer({
      clientId: plan.clientId,
      stripeCustomerId: plan.stripeCustomerId,
      stripeConnectedAccountId: plan.stripeConnectedAccountId,
      studio: plan.studio,
      client: plan.client,
    })

    if (
      !stripeCustomerId ||
      !isStripeProcessorChargeEnabledForStudio(stripeProcessor, plan.studio)
    ) {
      skipped += 1
      await stopMembershipForConfigurationReview("Stripe customer or connected account is unavailable; studio review is required.")
      continue
    }

    const currency = normalizeCurrencyCode(plan.currency)
    const amountMinor = toMinorCurrencyAmount(plan.pricePerCycle, currency)
    if (amountMinor > rebillingSafety.maxAmountMinor) {
      amountCapBlocked += 1
      skipped += 1
      await stopMembershipForConfigurationReview(
        `Membership renewal amount exceeds the automatic charge safety cap of ${rebillingSafety.maxAmountMinor} minor units.`
      )
      continue
    }
    const intervalStart = plannedInterval?.intervalStart || now
    const intervalEnd = plannedInterval?.intervalEnd || addBillingInterval(intervalStart, plan.billingInterval, plan.billingIntervalCount)
    const paymentId = `membership_rebill_${plan.id}_${intervalStart.getTime()}_attempt_${attemptNumber}`
    const stripeIdempotencyKey = `membership-rebill:${plan.id}:${intervalStart.getTime()}:attempt:${attemptNumber}`
    const payment = await db.payment.upsert({
      where: { id: paymentId },
      update: {
        amount: amountMinor,
        currency,
        description: `${plan.title} membership renewal`,
        stripeConnectedAccountId: plan.stripeConnectedAccountId,
        stripeProcessor,
      },
      create: {
        id: paymentId,
        amount: amountMinor,
        currency,
        status: "PENDING",
        description: `${plan.title} membership renewal`,
        stripeConnectedAccountId: plan.stripeConnectedAccountId,
        stripeProcessor,
        studioId: plan.studioId,
        clientId: plan.clientId,
      },
    })

    const scheduledFor = attemptNumber === 1
      ? intervalStart
      : membershipRetryScheduledAt(
          new Date(retryState?.firstFailedAt || now),
          attemptNumber
        )
    const billingAttempt = await db.membershipBillingAttempt.upsert({
      where: {
        clientBookingPlanId_billingPeriodStart_attemptNumber: {
          clientBookingPlanId: plan.id,
          billingPeriodStart: intervalStart,
          attemptNumber,
        },
      },
      update: {
        paymentId: payment.id,
        billingPeriodEnd: intervalEnd,
      },
      create: {
        studioId: plan.studioId,
        clientId: plan.clientId,
        clientBookingPlanId: plan.id,
        paymentId: payment.id,
        billingPeriodStart: intervalStart,
        billingPeriodEnd: intervalEnd,
        attemptNumber,
        scheduledFor,
        attemptedAt: now,
        status: "PROCESSING",
      },
    })

    if (["FAILED", "SUCCEEDED", "SKIPPED"].includes(billingAttempt.status)) {
      await db.clientBookingPlan.updateMany({
        where: { id: plan.id, status: "billing", lastBillingAttemptAt: now },
        data: {
          status: plan.status,
          nextChargeAt: plan.nextChargeAt,
          lastBillingAttemptAt: plan.lastBillingAttemptAt,
          billingFailureMessage: plan.billingFailureMessage,
        },
      })
      skipped += 1
      continue
    }

    async function recordMembershipFailure(input: {
      message: string
      classification: MembershipFailureClassification
      stripePaymentIntentId: string
      stripeChargeId: string | null
    }) {
      const failure = buildMembershipFailureState({
        metadata: claimedPlanMetadata,
        intervalStart,
        now,
        message: input.message,
        attemptNumber,
        classification: input.classification,
      })
      const status =
        failure.action.decision === "MANUAL_REVIEW_REQUIRED"
          ? "manual_review"
          : failure.action.decision === "PAYMENT_METHOD_REQUIRED"
            ? "payment_method_required"
            : failure.action.decision === "AUTHENTICATION_REQUIRED"
              ? "authentication_required"
              : failure.action.decision === "SUBSCRIPTION_PAUSED"
                ? "paused"
                : "pending_payment"
      const billingFailureMessage = failure.action.nextRetryAt
        ? `${input.message} Retry ${attemptNumber + 1} of ${MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS} is scheduled for ${failure.action.nextRetryAt.toISOString()}.`
        : `${input.message} Automatic retrying has stopped; ${status.replaceAll("_", " ")}.`

      const result = await db.$transaction(async (tx) => {
        await tx.membershipBillingAttempt.update({
          where: { id: billingAttempt.id },
          data: {
            status: "FAILED",
            completedAt: now,
            declineCode: input.classification.declineCode,
            errorCode: input.classification.errorCode,
            outcomeType: input.classification.outcomeType,
            failureBucket: input.classification.bucket,
            retryDecision: failure.action.decision,
            unrecognizedCode: input.classification.unrecognizedCode,
            stripePaymentIntentId: input.stripePaymentIntentId,
            stripeChargeId: input.stripeChargeId,
          },
        })
        const planUpdate = await tx.clientBookingPlan.updateMany({
          where: {
            id: plan.id,
            autoRenew: true,
            status: { notIn: ["ending", "cancelled"] },
          },
          data: {
            status,
            nextChargeAt: failure.action.nextRetryAt,
            lastBillingAttemptAt: now,
            failedBillingAt: plan.failedBillingAt || now,
            billingFailureMessage,
            metadata: mergeMembershipRebillingState(claimedPlanMetadata, failure.state),
          },
        })
        if (planUpdate.count !== 1 || !failure.finalFailure) {
          return { cancelledBookingIds: [] as string[], updated: planUpdate.count === 1 }
        }
        const cancelledBookingIds = await cancelFutureMembershipReservationBookings(tx, {
          studio: plan.studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          planId: plan.id,
          intervalStart,
          intervalEnd,
          reason: input.message,
          source: "membership_rebill_terminal_failure",
          failedPaymentAt: plan.failedBillingAt || now,
        })
        return { cancelledBookingIds, updated: true }
      })
      scheduleCancelledReservationJobs(result.cancelledBookingIds)
      await sendMembershipDunningMemberNotification(billingAttempt.id)
      if (failure.finalFailure && result.updated) finalFailed += 1
      futureBookingsCancelled += result.cancelledBookingIds.length
      return { finalFailure: failure.finalFailure, ...result }
    }

    const settlementGuardInput: RenewalPaymentWriteGuardInput = {
      paymentId: payment.id,
      studioId: plan.studioId,
      clientId: plan.clientId,
      planId: plan.id,
      planKind: "MEMBERSHIP",
    }
    const preflight = await runGuardedRenewalPaymentWrite(
      {
        ...settlementGuardInput,
        expectedPaymentIntentId: payment.stripePaymentIntentId,
      },
      async () => {}
    )
    if (preflight.kind !== "WRITTEN") {
      await db.membershipBillingAttempt.update({
        where: { id: billingAttempt.id },
        data: {
          status: "SKIPPED",
          completedAt: now,
          retryDecision: "PROVIDER_OUTCOME_UNKNOWN",
          metadata: { reason: "local_settlement_preflight_rejected_before_provider_call" },
        },
      })
      await stopMembershipForConfigurationReview(
        "Membership renewal failed its local safety check; studio review is required."
      )
      skipped += 1
      continue
    }

    // The HQ toggle may have changed after the worker's initial query and
    // claim. Re-read it at the final provider boundary. If backup mode won the
    // race, restore the prior plan state and close the provider-less local
    // Payment without advancing retry/failure bookkeeping.
    const providerBoundaryStudioRouting = await db.studio.findUnique({
      where: { id: plan.studioId },
      select: { backupStripeEnabled: true },
    })
    if (
      !providerBoundaryStudioRouting ||
      isBackupStripeRequestedForStudio(providerBoundaryStudioRouting)
    ) {
      await db.$transaction(async (tx) => {
        await tx.clientBookingPlan.updateMany({
          where: {
            id: plan.id,
            status: "billing",
            lastBillingAttemptAt: now,
          },
          data: {
            status: plan.status,
            lastBillingAttemptAt: plan.lastBillingAttemptAt,
            billingFailureMessage: plan.billingFailureMessage,
          },
        })
        await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: "PENDING",
            stripePaymentIntentId: null,
          },
          data: {
            status: "FAILED",
            failureMessage: "Membership renewal paused while backup Stripe is active.",
          },
        })
        await tx.membershipBillingAttempt.update({
          where: { id: billingAttempt.id },
          data: {
            status: "SKIPPED",
            completedAt: now,
            retryDecision: "PROVIDER_OUTCOME_UNKNOWN",
            metadata: { reason: "backup_processor_activated_before_provider_call" },
          },
        })
      })
      skipped += 1
      disabled += 1
      continue
    }

    // This is the last local read before any Stripe request. Candidate and
    // claim checks are not sufficient on their own because the due window,
    // retry metadata, provider ownership, or cancellation state can change
    // while customer/payment records are prepared.
    const providerBoundaryNow = options.now || new Date()
    const providerBoundaryPlan = await db.clientBookingPlan.findUnique({
      where: { id: plan.id },
      select: {
        status: true,
        autoRenew: true,
        nextChargeAt: true,
        currentIntervalEnd: true,
        failedBillingAt: true,
        lastBillingAttemptAt: true,
        metadata: true,
        updatedAt: true,
        stripeSubscriptionId: true,
        stripeProcessor: true,
        stripeConnectedAccountId: true,
        providerBillingAgreements: { select: { id: true } },
      },
    })
    const providerBoundarySafety: LegacyMembershipRebillingSafety =
      providerBoundaryPlan
        ? assessLegacyMembershipRebillingSafety({
            plan: providerBoundaryPlan,
            now: providerBoundaryNow,
            initialDueWindowHours: rebillingSafety.initialDueWindowHours,
          })
        : {
            eligible: false,
            quarantine: false,
            reason: "STATUS_NOT_AUTOMATICALLY_BILLABLE",
            dueAt: null,
          }
    const providerBoundaryIsExact = Boolean(
      providerBoundaryPlan &&
        providerBoundaryPlan.status === "billing" &&
        providerBoundaryPlan.autoRenew &&
        providerBoundaryPlan.lastBillingAttemptAt?.getTime() === now.getTime() &&
        providerBoundaryPlan.updatedAt.getTime() ===
          claimedPlanState.updatedAt.getTime() &&
        providerBoundaryPlan.stripeSubscriptionId === null &&
        providerBoundaryPlan.stripeProcessor === STRIPE_PROCESSOR_PRIMARY &&
        providerBoundaryPlan.stripeConnectedAccountId ===
          plan.stripeConnectedAccountId &&
        providerBoundaryPlan.providerBillingAgreements.length === 0 &&
        sameLegacyMembershipRebillingChargeIdentity(
          claimedSafety,
          providerBoundarySafety
        )
    )
    if (!providerBoundaryIsExact) {
      const boundaryQuarantine = await db.$transaction(async (tx) => {
        const planUpdate = providerBoundaryPlan
          ? await tx.clientBookingPlan.updateMany({
              where: {
                id: plan.id,
                status: "billing",
                autoRenew: true,
                lastBillingAttemptAt: now,
                updatedAt: providerBoundaryPlan.updatedAt,
              },
              data: {
                status: "manual_review",
                nextChargeAt: null,
                billingFailureMessage: `${LEGACY_MEMBERSHIP_REBILLING_QUARANTINE_MESSAGE} Safety reason: ${providerBoundarySafety.reason}.`,
              },
            })
          : { count: 0 }
        await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: "PENDING",
            stripePaymentIntentId: null,
          },
          data: {
            status: "FAILED",
            failureMessage:
              "Membership renewal was quarantined before contacting Stripe.",
          },
        })
        await tx.membershipBillingAttempt.updateMany({
          where: { id: billingAttempt.id, status: "PROCESSING" },
          data: {
            status: "SKIPPED",
            completedAt: providerBoundaryNow,
            retryDecision: "MANUAL_REVIEW_REQUIRED",
            metadata: {
              reason: "legacy_rebilling_safety_recheck_failed_before_provider_call",
              safetyReason: providerBoundarySafety.reason,
            },
          },
        })
        return planUpdate.count
      })
      quarantined += boundaryQuarantine
      skipped += 1
      continue
    }

    let providerCallStarted = false
    let observedPaymentIntentId = payment.stripePaymentIntentId
    let observedStripeChargeId: string | null = null
    let succeededPaymentIntent: { id: string; stripeChargeId: string } | null = null

    try {
      await verifyStripeProcessorCanCharge(stripeProcessor, plan.stripeConnectedAccountId)
      const runtime = getStripeRuntime(stripeProcessor, plan.stripeConnectedAccountId)
      providerCallStarted = true
      providerCallsStarted += 1
      const paymentIntent = payment.stripePaymentIntentId
        ? await runtime.stripe.paymentIntents.retrieve(
            payment.stripePaymentIntentId,
            { expand: ["latest_charge"] },
            getStripeRequestOptions(runtime)
          )
        : await runtime.stripe.paymentIntents.create(
            {
              amount: amountMinor,
              currency,
              customer: stripeCustomerId,
              payment_method: plan.stripePaymentMethodId,
              confirm: true,
              off_session: true,
              metadata: {
                type: "class_credit_membership_rebill",
                clientId: plan.clientId,
                studioId: plan.studioId,
                bookingPlanId: plan.id,
                paymentId: payment.id,
                current_payment_id: payment.id,
                creditsGranted: String(plan.creditsPerInterval),
                intervalStart: intervalStart.toISOString(),
                intervalEnd: intervalEnd.toISOString(),
                attemptNumber: String(attemptNumber),
              maxRetries: String(MEMBERSHIP_REBILL_MAX_RETRIES),
                ...getStripeMetadata(stripeProcessor),
              },
              expand: ["latest_charge"],
            },
            getStripeRequestOptions(runtime, {
              idempotencyKey: stripeIdempotencyKey,
            })
          )
      observedPaymentIntentId = paymentIntent.id
      observedStripeChargeId =
        typeof paymentIntent.latest_charge === "string"
          ? paymentIntent.latest_charge
          : paymentIntent.latest_charge?.id || null

      if (paymentIntent.status === "processing") {
        const processingWrite = await runGuardedRenewalPaymentWrite({
          ...settlementGuardInput,
          expectedPaymentIntentId: paymentIntent.id,
        }, async (tx) => {
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: "PROCESSING",
              stripePaymentIntentId: paymentIntent.id,
              stripeConnectedAccountId: plan.stripeConnectedAccountId,
              stripeProcessor,
            },
          })
          await tx.membershipBillingAttempt.update({
            where: { id: billingAttempt.id },
            data: {
              status: "PROCESSING",
              attemptedAt: billingAttempt.attemptedAt || now,
              stripePaymentIntentId: paymentIntent.id,
              stripeChargeId: observedStripeChargeId,
            },
          })
          const currentPlan = await lockAndReadRenewalPlanForSettlement(tx, {
            planId: plan.id,
            studioId: plan.studioId,
            clientId: plan.clientId,
            planKind: "MEMBERSHIP",
          })
          if (
            currentPlan.autoRenew &&
            currentPlan.status !== "ending" &&
            currentPlan.status !== "cancelled"
          ) {
            await tx.clientBookingPlan.update({
              where: { id: plan.id },
              data: {
                status: "billing",
                lastBillingAttemptAt: now,
                billingFailureMessage: "Membership renewal payment is still processing.",
              },
            })
          }
        })
        if (processingWrite.kind !== "WRITTEN") skipped += 1
        continue
      }

      if (paymentIntent.status !== "succeeded") {
        const paymentFailure = extractMembershipPaymentFailure(paymentIntent)
        const failureWrite = await runGuardedRenewalPaymentWrite({
          ...settlementGuardInput,
          expectedPaymentIntentId: paymentIntent.id,
        }, async (tx) => {
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: "FAILED",
              stripePaymentIntentId: paymentIntent.id,
              stripeChargeId: paymentFailure.stripeChargeId,
              stripeConnectedAccountId: plan.stripeConnectedAccountId,
              stripeProcessor,
              failureMessage: paymentFailure.message,
            },
          })
        })
        if (failureWrite.kind !== "WRITTEN") {
          skipped += 1
          continue
        }
        failed += 1
        await recordMembershipFailure(paymentFailure)
        continue
      }

      succeededPaymentIntent = requireSucceededRenewalPaymentIntentIdentity(paymentIntent, {
        paymentId: payment.id,
        planId: plan.id,
        studioId: plan.studioId,
        clientId: plan.clientId,
        amountMinor,
        currency,
      })
      const succeededStripeChargeId = succeededPaymentIntent.stripeChargeId
      const identityWrite = await persistSucceededRenewalPaymentIdentity({
        paymentId: payment.id,
        studioId: plan.studioId,
        clientId: plan.clientId,
        planId: plan.id,
        planKind: "MEMBERSHIP",
        paymentIntentId: succeededPaymentIntent.id,
        stripeChargeId: succeededPaymentIntent.stripeChargeId,
        stripeConnectedAccountId: plan.stripeConnectedAccountId,
        stripeProcessor,
      })
      if (identityWrite.kind !== "WRITTEN") {
        await db.membershipBillingAttempt.update({
          where: { id: billingAttempt.id },
          data: {
            status: "SUCCEEDED",
            completedAt: now,
            stripePaymentIntentId: succeededPaymentIntent.id,
            stripeChargeId: succeededPaymentIntent.stripeChargeId,
            retryDecision: "PAID",
            resolvedAt: now,
            metadata: { reason: "provider_succeeded_but_local_identity_write_was_rejected" },
          },
        })
        skipped += 1
        continue
      }

      const settlement = await db.$transaction(async (tx) => {
        // Cancellation locks Booking before touching its original credit grant.
        // Take the same lock first so renewal settlement cannot deadlock by
        // holding a grant while cancellation holds the booking.
        const lockedFutureBookingIds =
          await lockFutureMembershipReservationBookings(tx, {
            studioId: plan.studioId,
            clientId: plan.clientId,
            planId: plan.id,
            intervalStart,
            intervalEnd,
          })
        const guard = await lockAndReadRenewalPaymentForWrite(tx, {
          ...settlementGuardInput,
          expectedPaymentIntentId: paymentIntent.id,
        })
        if (guard.kind !== "READY") {
          await stopRenewalPlanAfterUnsafePayment(
            tx,
            settlementGuardInput,
            guard.kind === "REFUND_CONFLICT"
              ? RENEWAL_REFUND_CONFLICT_MESSAGE
              : "Automatic renewal stopped because its payment record could not be verified."
          )
          return guard
        }
        await expireClientCreditGrants(tx, {
          studio: plan.studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          now,
        })
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: "SUCCEEDED",
            stripePaymentIntentId: paymentIntent.id,
            stripeChargeId: succeededStripeChargeId,
            stripeConnectedAccountId: plan.stripeConnectedAccountId,
            stripeProcessor,
          },
        })
        await tx.membershipBillingAttempt.update({
          where: { id: billingAttempt.id },
          data: {
            status: "SUCCEEDED",
            completedAt: now,
            stripePaymentIntentId: paymentIntent.id,
            stripeChargeId: succeededStripeChargeId,
            retryDecision: "PAID",
            resolvedAt: now,
          },
        })
        const existingPaymentGrants = await tx.clientCreditGrant.findMany({
          where: {
            paymentId: payment.id,
          },
          orderBy: { id: "asc" },
          select: {
            id: true,
            kind: true,
            studioId: true,
            clientId: true,
            locationId: true,
            clientBookingPlanId: true,
            totalCredits: true,
            startsAt: true,
            expiresAt: true,
          },
        })
        if (existingPaymentGrants.length > 1) {
          throw new Error("Membership renewal payment has multiple credit grants")
        }
        const existingGrant = existingPaymentGrants[0]
        const existingGrantLedgerCount = existingGrant
          ? await tx.clientCreditLedger.count({
              where: {
                paymentId: payment.id,
                clientCreditGrantId: existingGrant.id,
                clientBookingPlanId: plan.id,
                delta: plan.creditsPerInterval!,
              },
            })
          : 0
        if (
          existingGrant &&
          (existingGrant.kind !== ClientCreditGrantKind.MEMBERSHIP ||
            existingGrant.studioId !== plan.studioId ||
            existingGrant.clientId !== plan.clientId ||
            existingGrant.locationId !== plan.locationId ||
            existingGrant.clientBookingPlanId !== plan.id ||
            existingGrant.totalCredits !== plan.creditsPerInterval ||
            existingGrant.startsAt.getTime() !== intervalStart.getTime() ||
            existingGrant.expiresAt?.getTime() !== intervalEnd.getTime() ||
            existingGrantLedgerCount !== 1)
        ) {
          throw new Error("Membership renewal payment credit grant identity is invalid")
        }
        const conflictingCycleGrant = existingGrant
          ? null
          : await tx.clientCreditGrant.findFirst({
              where: {
                clientBookingPlanId: plan.id,
                kind: ClientCreditGrantKind.MEMBERSHIP,
                startsAt: intervalStart,
                paymentId: { not: payment.id },
              },
              select: { id: true },
            })
        if (conflictingCycleGrant) {
          throw new Error("Membership interval is already funded by another payment")
        }
        let membershipGrantId = existingGrant?.id || null
        if (!membershipGrantId) {
          const grant = await grantClientCredits(tx, {
            studio: plan.studio,
            studioId: plan.studioId,
            clientId: plan.clientId,
            locationId: plan.locationId,
            amount: plan.creditsPerInterval!,
            ledger: {
              reason: "membership_renewal",
              source: "stripe",
              paymentId: payment.id,
              clientBookingPlanId: plan.id,
            },
            grant: {
              kind: ClientCreditGrantKind.MEMBERSHIP,
              title: plan.title,
              startsAt: intervalStart,
              expiresAt: intervalEnd,
              amountPaid: plan.pricePerCycle,
              currency,
            },
          })
          membershipGrantId = grant.grantId
        }
        if (!membershipGrantId) {
          throw new Error("Membership renewal grant was not created")
        }

        const settledFutureBookings = await settleFutureMembershipReservations(tx, {
          studio: plan.studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          locationId: plan.locationId,
          planId: plan.id,
          grantId: membershipGrantId,
          paymentId: payment.id,
          intervalStart,
          intervalEnd,
          lockedBookingIds: lockedFutureBookingIds,
        })

        // Preserve Payment -> Grant -> Plan after the Booking lock. A manual
        // cancellation that committed while Stripe was confirming must win:
        // the paid period is settled, but future automatic billing stays off.
        const currentPlan = await lockAndReadRenewalPlanForSettlement(tx, {
          planId: plan.id,
          studioId: plan.studioId,
          clientId: plan.clientId,
          planKind: "MEMBERSHIP",
        })
        const basePlanUpdate = {
          currentIntervalStart: intervalStart,
          currentIntervalEnd: intervalEnd,
          nextChargeAt: intervalEnd,
          creditsUsedInInterval: settledFutureBookings,
          lastRenewedAt: now,
          lastBillingAttemptAt: now,
          failedBillingAt: null,
          billingFailureMessage: null,
          metadata: mergeMembershipRebillingState(currentPlan.metadata, null),
          ...settledRenewalPlanLifecycle(currentPlan, "MEMBERSHIP", now),
        }
        await tx.clientBookingPlan.update({
          where: { id: plan.id },
          data: basePlanUpdate,
        })
        return { kind: "SETTLED" as const }
      }, { maxWait: 10_000, timeout: 30_000 })
      if (settlement.kind !== "SETTLED") {
        await db.membershipBillingAttempt.update({
          where: { id: billingAttempt.id },
          data: {
            status: "SUCCEEDED",
            completedAt: now,
            stripePaymentIntentId: succeededPaymentIntent.id,
            stripeChargeId: succeededPaymentIntent.stripeChargeId,
            retryDecision: "PAID",
            resolvedAt: now,
            metadata: { reason: `provider_succeeded_but_local_settlement_returned_${settlement.kind}` },
          },
        })
        skipped += 1
        continue
      }
      charged += 1
    } catch (error) {
      failed += 1
      const message = error instanceof Error ? error.message : "Membership renewal failed"
      const failedPaymentIntent = extractPaymentIntentFromStripeError(error)
      if (providerCallStarted && failedPaymentIntent && !succeededPaymentIntent) {
        const paymentFailure = extractMembershipPaymentFailure(failedPaymentIntent)
        const failureWrite = await runGuardedRenewalPaymentWrite({
          ...settlementGuardInput,
          expectedPaymentIntentId: failedPaymentIntent.id,
        }, async (tx) => {
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: "FAILED",
              stripePaymentIntentId: failedPaymentIntent.id,
              stripeChargeId: paymentFailure.stripeChargeId,
              stripeConnectedAccountId: plan.stripeConnectedAccountId,
              stripeProcessor,
              failureMessage: paymentFailure.message,
            },
          })
        })
        if (failureWrite.kind !== "WRITTEN") {
          skipped += 1
          continue
        }
        await recordMembershipFailure(paymentFailure)
        continue
      }
      if (providerCallStarted && !succeededPaymentIntent) {
        await db.membershipBillingAttempt.update({
          where: { id: billingAttempt.id },
          data: {
            status: "PROCESSING",
            retryDecision: "PROVIDER_OUTCOME_UNKNOWN",
            stripePaymentIntentId: observedPaymentIntentId,
            stripeChargeId: observedStripeChargeId,
            metadata: { reason: "provider_call_started_without_a_terminal_payment_intent" },
          },
        })
        await recordAmbiguousRenewalProviderOutcome({
          ...settlementGuardInput,
          paymentIntentId: observedPaymentIntentId,
          stripeChargeId: observedStripeChargeId,
          stripeConnectedAccountId: plan.stripeConnectedAccountId,
          stripeProcessor,
        })
        skipped += 1
        continue
      }
      const failureWrite = await runGuardedRenewalPaymentWrite({
        ...settlementGuardInput,
        expectedPaymentIntentId: succeededPaymentIntent?.id || payment.stripePaymentIntentId,
      }, async (tx) => {
        if (
          succeededPaymentIntent &&
          (await hasSettledRenewalPaymentGrant(tx, {
            paymentId: payment.id,
            planId: plan.id,
            planKind: "MEMBERSHIP",
          }))
        ) {
          return
        }
        await tx.payment.update({
          where: { id: payment.id },
          data: succeededPaymentIntent
            ? {
                status: "SUCCEEDED",
                stripePaymentIntentId: succeededPaymentIntent.id,
                stripeChargeId: succeededPaymentIntent.stripeChargeId,
                stripeConnectedAccountId: plan.stripeConnectedAccountId,
                stripeProcessor,
                failureMessage: RENEWAL_SETTLEMENT_FAILURE_MESSAGE,
              }
            : { status: "FAILED", failureMessage: message },
        })
        if (succeededPaymentIntent) {
          await tx.membershipBillingAttempt.update({
            where: { id: billingAttempt.id },
            data: {
              status: "SUCCEEDED",
              completedAt: now,
              stripePaymentIntentId: succeededPaymentIntent.id,
              stripeChargeId: succeededPaymentIntent.stripeChargeId,
              retryDecision: "PAID",
              resolvedAt: now,
              metadata: { reason: "provider_succeeded_but_local_settlement_threw" },
            },
          })
          await stopRenewalPlanAfterUnsafePayment(
            tx,
            settlementGuardInput,
            RENEWAL_SETTLEMENT_FAILURE_MESSAGE
          )
        }
      })
      if (failureWrite.kind !== "WRITTEN" || succeededPaymentIntent) {
        skipped += 1
        continue
      }
      await db.membershipBillingAttempt.update({
        where: { id: billingAttempt.id },
        data: {
          status: "SKIPPED",
          completedAt: now,
          retryDecision: "PROVIDER_OUTCOME_UNKNOWN",
          metadata: { reason: "provider_preflight_failed", message },
        },
      })
      await stopMembershipForConfigurationReview(`${message} Studio review is required before billing resumes.`)
    }
  }

  return {
    processed: plans.length,
    claimed,
    quarantineScanned,
    quarantined,
    charged,
    failed,
    skipped,
    disabled,
    retrying,
    finalFailed,
    futureBookingsCancelled,
    paused,
    providerCallsStarted,
    amountCapBlocked,
    safety: {
      initialDueWindowHours: rebillingSafety.initialDueWindowHours,
      maxProviderCallsPerRun: rebillingSafety.maxProviderCallsPerRun,
      configuredMaxProviderCallsPerRun:
        configuredRebillingSafety.maxProviderCallsPerRun,
      maxAmountMinor: rebillingSafety.maxAmountMinor,
      allowAllStudios: rebillingSafety.allowAllStudios,
    },
    retryPolicy: {
      retries: MEMBERSHIP_REBILL_MAX_RETRIES,
      retryOffsetsDays: [3, 5],
      retryWindowHours: 24,
    },
  }
}

export async function recoverFailedClientBookingPlanRenewalPayment(input: {
  paymentIntent: Stripe.PaymentIntent
  stripeProcessor: StripeProcessor
  accountScopeId: string | null
  outcomeType?: string | null
}) {
  const metadata = input.paymentIntent.metadata || {}
  if (metadata.type !== "class_credit_membership_rebill") {
    return { kind: "NOT_MEMBERSHIP_RENEWAL" as const }
  }
  const paymentId = metadata.current_payment_id || metadata.paymentId
  const planId = metadata.bookingPlanId
  const studioId = metadata.studioId
  const clientId = metadata.clientId
  const attemptNumber = Number(metadata.attemptNumber)
  const intervalStart = new Date(metadata.intervalStart || "")
  if (
    !paymentId ||
    !planId ||
    !studioId ||
    !clientId ||
    !Number.isInteger(attemptNumber) ||
    attemptNumber < 1 ||
    attemptNumber > MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS ||
    Number.isNaN(intervalStart.getTime())
  ) {
    throw new Error("Membership renewal failure metadata is incomplete")
  }

  const [payment, plan, billingAttempt] = await Promise.all([
    db.payment.findFirst({
      where: { id: paymentId, studioId, clientId, stripeProcessor: input.stripeProcessor },
    }),
    db.clientBookingPlan.findFirst({
      where: { id: planId, studioId, clientId, kind: "MEMBERSHIP" },
      include: {
        studio: {
          select: {
            id: true,
            subdomain: true,
            backupStripeEnabled: true,
            stripeChargesEnabled: true,
            locationScopedCreditsEnabled: true,
          },
        },
      },
    }),
    db.membershipBillingAttempt.findUnique({
      where: {
        clientBookingPlanId_billingPeriodStart_attemptNumber: {
          clientBookingPlanId: planId,
          billingPeriodStart: intervalStart,
          attemptNumber,
        },
      },
    }),
  ])
  if (!payment || !plan || !billingAttempt || billingAttempt.paymentId !== payment.id) {
    throw new Error("Membership renewal failure does not match its local billing attempt")
  }
  if (
    plan.stripeProcessor !== input.stripeProcessor ||
    payment.stripeProcessor !== input.stripeProcessor ||
    (plan.stripeConnectedAccountId && plan.stripeConnectedAccountId !== input.accountScopeId) ||
    (payment.stripeConnectedAccountId && payment.stripeConnectedAccountId !== input.accountScopeId)
  ) {
    throw new Error("Membership renewal failure account scope does not match")
  }
  if (
    payment.stripePaymentIntentId &&
    payment.stripePaymentIntentId !== input.paymentIntent.id
  ) {
    throw new Error("Membership renewal failure PaymentIntent identity changed")
  }
  if (billingAttempt.status === "SUCCEEDED") {
    return { kind: "ALREADY_SUCCEEDED" as const, billingAttemptId: billingAttempt.id }
  }

  const paymentFailure = extractMembershipPaymentFailure(
    input.paymentIntent,
    input.outcomeType
  )
  const failure = buildMembershipFailureState({
    metadata: plan.metadata,
    intervalStart,
    now: new Date(input.paymentIntent.created * 1000),
    message: paymentFailure.message,
    attemptNumber: attemptNumber as MembershipBillingAttemptNumber,
    classification: paymentFailure.classification,
  })
  const status =
    failure.action.decision === "MANUAL_REVIEW_REQUIRED"
      ? "manual_review"
      : failure.action.decision === "PAYMENT_METHOD_REQUIRED"
        ? "payment_method_required"
        : failure.action.decision === "AUTHENTICATION_REQUIRED"
          ? "authentication_required"
          : failure.action.decision === "SUBSCRIPTION_PAUSED"
            ? "paused"
            : "pending_payment"
  if (
    billingAttempt.status === "FAILED" &&
    billingAttempt.retryDecision === failure.action.decision &&
    billingAttempt.failureBucket === paymentFailure.classification.bucket
  ) {
    await db.membershipBillingAttempt.update({
      where: { id: billingAttempt.id },
      data: {
        declineCode: billingAttempt.declineCode || paymentFailure.classification.declineCode,
        errorCode: billingAttempt.errorCode || paymentFailure.classification.errorCode,
        outcomeType: billingAttempt.outcomeType || paymentFailure.classification.outcomeType,
        stripeChargeId: billingAttempt.stripeChargeId || paymentFailure.stripeChargeId,
      },
    })
    return { kind: "ALREADY_RECORDED" as const, billingAttemptId: billingAttempt.id }
  }
  const eventTime = new Date(input.paymentIntent.created * 1000)
  const latestChargeId =
    typeof input.paymentIntent.latest_charge === "string"
      ? input.paymentIntent.latest_charge
      : input.paymentIntent.latest_charge?.id || paymentFailure.stripeChargeId

  const transactionResult = await db.$transaction(async (tx) => {
    const attemptUpdate = await tx.membershipBillingAttempt.updateMany({
      where: {
        id: billingAttempt.id,
        status: { in: ["SCHEDULED", "PROCESSING", "FAILED"] },
      },
      data: {
        status: "FAILED",
        attemptedAt: billingAttempt.attemptedAt || eventTime,
        completedAt: eventTime,
        declineCode: paymentFailure.classification.declineCode,
        errorCode: paymentFailure.classification.errorCode,
        outcomeType: paymentFailure.classification.outcomeType,
        failureBucket: paymentFailure.classification.bucket,
        retryDecision: failure.action.decision,
        unrecognizedCode: paymentFailure.classification.unrecognizedCode,
        stripePaymentIntentId: input.paymentIntent.id,
        stripeChargeId: latestChargeId,
      },
    })
    if (attemptUpdate.count !== 1) {
      return { kind: "ALREADY_RECORDED" as const, cancelledBookingIds: [] as string[] }
    }
    await tx.payment.updateMany({
      where: {
        id: payment.id,
        status: { in: ["PENDING", "PROCESSING", "FAILED"] },
      },
      data: {
        status: "FAILED",
        stripePaymentIntentId: input.paymentIntent.id,
        stripeChargeId: latestChargeId,
        failureMessage: paymentFailure.message,
      },
    })
    const planUpdate = await tx.clientBookingPlan.updateMany({
      where: {
        id: plan.id,
        autoRenew: true,
        status: { notIn: ["ending", "cancelled"] },
      },
      data: {
        status,
        nextChargeAt: failure.action.nextRetryAt,
        lastBillingAttemptAt: eventTime,
        failedBillingAt: plan.failedBillingAt || eventTime,
        billingFailureMessage: failure.action.nextRetryAt
          ? `${paymentFailure.message} The next retry is scheduled for ${failure.action.nextRetryAt.toISOString()}.`
          : `${paymentFailure.message} Automatic retrying has stopped; ${status.replaceAll("_", " ")}.`,
        metadata: mergeMembershipRebillingState(plan.metadata, failure.state),
      },
    })
    if (planUpdate.count !== 1 || !failure.finalFailure) {
      return { kind: "RECORDED" as const, cancelledBookingIds: [] as string[] }
    }
    const cancelledBookingIds = await cancelFutureMembershipReservationBookings(tx, {
      studio: plan.studio,
      studioId: plan.studioId,
      clientId: plan.clientId,
      planId: plan.id,
      intervalStart,
      intervalEnd: billingAttempt.billingPeriodEnd,
      reason: paymentFailure.message,
      source: "membership_rebill_webhook_terminal_failure",
      failedPaymentAt: plan.failedBillingAt || eventTime,
    })
    return { kind: "RECORDED" as const, cancelledBookingIds }
  })
  scheduleCancelledReservationJobs(transactionResult.cancelledBookingIds)
  await sendMembershipDunningMemberNotification(billingAttempt.id)
  return {
    kind: transactionResult.kind,
    billingAttemptId: billingAttempt.id,
    decision: failure.action.decision,
  }
}

async function scheduleProviderBookingPlanCancellation(plan: {
  id: string
  studioId: string
  clientId: string
  stripeSubscriptionId: string
  stripeConnectedAccountId: string | null
  stripeProcessor: string | null
}) {
  if (
    !plan.stripeConnectedAccountId ||
    (plan.stripeProcessor !== STRIPE_PROCESSOR_PRIMARY &&
      plan.stripeProcessor !== STRIPE_PROCESSOR_BACKUP) ||
    !/^sub_[A-Za-z0-9]+$/.test(plan.stripeSubscriptionId)
  ) {
    throw new Error(
      "Provider-backed plan cancellation requires an exact subscription ID, Stripe processor, and pinned account scope."
    )
  }

  const stripeProcessor = plan.stripeProcessor
  const runtime = getStripeRuntime(stripeProcessor, plan.stripeConnectedAccountId)
  if (
    runtime.processor !== stripeProcessor ||
    runtime.accountScopeId !== plan.stripeConnectedAccountId
  ) {
    throw new Error("Stripe runtime does not match the plan's pinned provider scope")
  }

  const subscription = await runtime.stripe.subscriptions.retrieve(
    plan.stripeSubscriptionId,
    getStripeRequestOptions(runtime)
  )
  if (subscription.id !== plan.stripeSubscriptionId) {
    throw new Error("Stripe returned a different subscription identity")
  }
  if (
    (subscription.metadata?.bookingPlanId &&
      subscription.metadata.bookingPlanId !== plan.id) ||
    (subscription.metadata?.studioId &&
      subscription.metadata.studioId !== plan.studioId) ||
    (subscription.metadata?.clientId &&
      subscription.metadata.clientId !== plan.clientId)
  ) {
    throw new Error("Stripe subscription metadata does not match the local plan")
  }

  if (
    subscription.status === "canceled" ||
    subscription.status === "incomplete_expired" ||
    Boolean(subscription.canceled_at) ||
    subscription.cancel_at_period_end
  ) {
    return { alreadyScheduled: true as const }
  }

  const updated = await runtime.stripe.subscriptions.update(
    plan.stripeSubscriptionId,
    { cancel_at_period_end: true },
    getStripeRequestOptions(runtime)
  )
  if (updated.id !== plan.stripeSubscriptionId || !updated.cancel_at_period_end) {
    throw new Error("Stripe did not confirm cancellation at period end")
  }
  return { alreadyScheduled: false as const }
}

export async function cancelClientBookingPlan(input: {
  planId: string
  clientId: string
  studioId: string
}) {
  const bookingPlan = await db.clientBookingPlan.findFirst({
    where: {
      id: input.planId,
      clientId: input.clientId,
      studioId: input.studioId,
    },
    include: {
      studio: {
        select: { locationScopedCreditsEnabled: true },
      },
      providerBillingAgreements: {
        orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        select: {
          id: true,
          version: true,
          billingMode: true,
          status: true,
          providerAccountId: true,
          externalSubscriptionId: true,
          cancelAtPeriodEnd: true,
          canceledAt: true,
        },
      },
    },
  })

  if (!bookingPlan) {
    return { ok: false as const, code: "not_found" as const }
  }

  const initialAuthority = resolveSingleProviderBillingAuthority(
    bookingPlan.providerBillingAgreements
  )
  if (initialAuthority.kind === "AMBIGUOUS") {
    throw new ProviderBookingPlanSubscriptionCancellationError(
      "PROVIDER_BOOKING_PLAN_STATE_CONFLICT",
      "Membership has multiple possible billing authorities; no local cancellation was recorded."
    )
  }
  const providerAgreement =
    initialAuthority.kind === "EXACT" ? initialAuthority.authority : null
  if (
    initialAuthority.kind === "TERMINAL_REPLAY" &&
    bookingPlan.autoRenew &&
    bookingPlan.status !== "ending" &&
    bookingPlan.status !== "cancelled"
  ) {
    throw new ProviderBookingPlanSubscriptionCancellationError(
      "PROVIDER_BOOKING_PLAN_STATE_CONFLICT",
      "Membership billing history is terminal but local renewal is still active; no cancellation was reported."
    )
  }
  if (providerAgreement?.billingMode === "PROVIDER_MANAGED") {
    // This exact provider account and its original credential are used even if
    // the studio has since changed its route. The service reads before and
    // after the provider write and only then records cancelAtPeriodEnd.
    await cancelProviderManagedBookingPlanSubscription({
      planId: bookingPlan.id,
      agreementId: providerAgreement.id,
      studioId: bookingPlan.studioId,
      clientId: bookingPlan.clientId,
    })
  }

  if (
    initialAuthority.kind === "MISSING" &&
    bookingPlan.stripeSubscriptionId
  ) {
    // Fail closed: provider cancellation must succeed (or already be in a
    // terminal/idempotent state) before local flags claim billing is stopped.
    await scheduleProviderBookingPlanCancellation({
      id: bookingPlan.id,
      studioId: bookingPlan.studioId,
      clientId: bookingPlan.clientId,
      stripeSubscriptionId: bookingPlan.stripeSubscriptionId,
      stripeConnectedAccountId: bookingPlan.stripeConnectedAccountId,
      stripeProcessor: bookingPlan.stripeProcessor,
    })
  }

  const cancellationNow = new Date()
  const cancellation = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${bookingPlan.id} AND "studioId" = ${input.studioId} AND "clientId" = ${input.clientId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "clientBookingPlanId" = ${bookingPlan.id} AND "studioId" = ${input.studioId} FOR UPDATE`
    )
    const currentPlan = await tx.clientBookingPlan.findFirst({
      where: {
        id: bookingPlan.id,
        studioId: input.studioId,
        clientId: input.clientId,
      },
      include: {
        providerBillingAgreements: {
          orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
          select: {
            id: true,
            version: true,
            billingMode: true,
            status: true,
            providerAccountId: true,
            externalSubscriptionId: true,
            cancelAtPeriodEnd: true,
            canceledAt: true,
          },
        },
      },
    })
    if (!currentPlan) return null
    const currentAuthority = resolveSingleProviderBillingAuthority(
      currentPlan.providerBillingAgreements
    )
    if (currentAuthority.kind === "AMBIGUOUS") {
      throw new ProviderBookingPlanSubscriptionCancellationError(
        "PROVIDER_BOOKING_PLAN_STATE_CONFLICT",
        "Membership billing authority became ambiguous during cancellation."
      )
    }
    const currentProviderAgreement =
      currentAuthority.kind === "EXACT" ? currentAuthority.authority : null
    const sameAuthority =
      initialAuthority.kind === currentAuthority.kind &&
      (initialAuthority.kind !== "EXACT" ||
        (currentAuthority.kind === "EXACT" &&
          currentAuthority.authority.id === initialAuthority.authority.id &&
          currentAuthority.authority.version ===
            initialAuthority.authority.version &&
          currentAuthority.authority.billingMode ===
            initialAuthority.authority.billingMode &&
          currentAuthority.authority.providerAccountId ===
            initialAuthority.authority.providerAccountId &&
          currentAuthority.authority.externalSubscriptionId ===
            initialAuthority.authority.externalSubscriptionId))
    if (
      currentPlan.stripeSubscriptionId !== bookingPlan.stripeSubscriptionId ||
      currentPlan.stripeConnectedAccountId !== bookingPlan.stripeConnectedAccountId ||
      currentPlan.stripeProcessor !== bookingPlan.stripeProcessor ||
      !sameAuthority
    ) {
      throw new Error("Booking plan provider identity changed during cancellation")
    }
    if (
      currentProviderAgreement?.billingMode === "PROVIDER_MANAGED" &&
      !currentProviderAgreement.cancelAtPeriodEnd
    ) {
      throw new Error(
        "Provider-managed membership cancellation was not confirmed; no local cancellation was recorded."
      )
    }

    if (currentProviderAgreement?.billingMode === "CURRENT_SCHEDULED") {
      // The renewal worker takes the plan and agreement locks before moving an
      // exact operation to IN_PROGRESS. Taking the same locks first means one
      // side wins cleanly: a cancellation that wins leaves only a pre-write
      // operation for the worker to close; a worker that wins is visible here
      // as an in-flight provider write and cancellation cannot over-promise.
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "PaymentOperation" WHERE "providerBillingAgreementId" = ${currentProviderAgreement.id} AND "studioId" = ${input.studioId} AND type = CAST('CHARGE_SAVED_METHOD' AS "PaymentOperationType") AND status IN (CAST('IN_PROGRESS' AS "PaymentOperationStatus"), CAST('REQUIRES_ACTION' AS "PaymentOperationStatus"), CAST('OUTCOME_UNKNOWN' AS "PaymentOperationStatus")) ORDER BY id FOR UPDATE`
      )
      const providerWriteInFlight = await tx.paymentOperation.findFirst({
        where: {
          providerBillingAgreementId: currentProviderAgreement.id,
          studioId: input.studioId,
          type: "CHARGE_SAVED_METHOD",
          status: {
            in: ["IN_PROGRESS", "REQUIRES_ACTION", "OUTCOME_UNKNOWN"],
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { status: true },
      })
      if (
        providerWriteInFlight &&
        providerMembershipRenewalBlocksCancellation(providerWriteInFlight.status)
      ) {
        throw new ProviderBookingPlanSubscriptionCancellationError(
          "PROVIDER_BOOKING_PLAN_STATE_CONFLICT",
          "A membership renewal is already in flight with the payment provider. Cancellation was not recorded; wait for that payment to be resolved and try again."
        )
      }
    }

    const alreadyCancelled =
      !currentPlan.autoRenew ||
      currentPlan.status === "ending" ||
      currentPlan.status === "cancelled"
    if (
      currentAuthority.kind === "TERMINAL_REPLAY" &&
      !alreadyCancelled
    ) {
      throw new ProviderBookingPlanSubscriptionCancellationError(
        "PROVIDER_BOOKING_PLAN_STATE_CONFLICT",
        "Terminal provider history cannot silently stop an active local membership."
      )
    }
    const accessUntil = currentPlan.currentIntervalEnd || currentPlan.nextChargeAt
    await tx.clientBookingPlan.update({
      where: { id: currentPlan.id },
      data: {
        status:
          currentPlan.status === "cancelled"
            ? "cancelled"
            : currentPlan.kind === "MEMBERSHIP"
              ? "ending"
              : "cancelled",
        autoRenew: false,
        cancelledAt: currentPlan.cancelledAt || cancellationNow,
        nextChargeAt: alreadyCancelled ? currentPlan.nextChargeAt : accessUntil,
      },
    })
    if (currentProviderAgreement?.billingMode === "CURRENT_SCHEDULED") {
      await tx.providerBillingAgreement.update({
        where: { id: currentProviderAgreement.id },
        data: {
          status:
            currentProviderAgreement.status === "BROKEN" ||
            currentProviderAgreement.status === "CANCELED"
              ? currentProviderAgreement.status
              : "PAUSED",
          cancelAtPeriodEnd: true,
          canceledAt:
            currentProviderAgreement.canceledAt || cancellationNow,
        },
      })
    }
    const futureIntervalStart =
      currentPlan.kind === "MEMBERSHIP"
        ? currentPlan.nextChargeAt || currentPlan.currentIntervalEnd
        : null
    const futureIntervalEnd =
      futureIntervalStart &&
      currentPlan.billingInterval &&
      currentPlan.billingIntervalCount
        ? addBillingInterval(
            futureIntervalStart,
            currentPlan.billingInterval,
            currentPlan.billingIntervalCount
          )
        : null
    return {
      alreadyCancelled,
      accessUntil,
      kind: currentPlan.kind,
      futureIntervalStart,
      futureIntervalEnd,
    }
  })

  if (!cancellation) {
    return { ok: false as const, code: "not_found" as const }
  }

  const cancelledFutureBookingIds =
    cancellation.kind === "MEMBERSHIP" && cancellation.futureIntervalStart
      ? await db.$transaction((tx) =>
          cancelFutureMembershipReservationBookings(tx, {
            studio: bookingPlan.studio,
            studioId: bookingPlan.studioId,
            clientId: bookingPlan.clientId,
            planId: bookingPlan.id,
            intervalStart: cancellation.futureIntervalStart!,
            intervalEnd: cancellation.futureIntervalEnd,
            reason: "Membership renewal was cancelled by the client.",
            source: "membership_client_cancellation",
          })
        )
      : []
  scheduleCancelledReservationJobs(cancelledFutureBookingIds)

  await resyncMembershipExpiringAutomationJobsForClient(input.studioId, input.clientId)

  return {
    ok: true as const,
    alreadyCancelled: cancellation.alreadyCancelled,
    accessUntil: cancellation.accessUntil,
    cancelledFutureBookings: cancelledFutureBookingIds.length,
    message:
      cancellation.alreadyCancelled
        ? cancellation.kind === "PACK"
          ? "This class pack does not auto-renew."
          : "This membership is not set to rebill."
        : cancellation.kind === "PACK"
          ? "Class pack auto-renew has been cancelled. Remaining unexpired credits stay on the account."
          : "Membership rebilling has been cancelled. Current period credits remain usable until the period ends.",
  }
}

export async function pauseClientBookingPlan(input: {
  planId: string
  clientId: string
  studioId: string
  periodOffset?: number
  reason?: string | null
}) {
  const bookingPlan = await db.clientBookingPlan.findFirst({
    where: {
      id: input.planId,
      clientId: input.clientId,
      studioId: input.studioId,
      kind: "MEMBERSHIP",
    },
    include: {
      studio: {
        select: { locationScopedCreditsEnabled: true },
      },
      providerBillingAgreements: {
        where: { status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] } },
        orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        take: 1,
        select: {
          id: true,
          billingMode: true,
          cancelAtPeriodEnd: true,
        },
      },
    },
  })

  if (!bookingPlan) {
    return { ok: false as const, code: "not_found" as const }
  }
  if (
    bookingPlan.providerBillingAgreements[0]?.billingMode ===
    "PROVIDER_MANAGED"
  ) {
    throw new Error(
      "Provider-managed membership pause is not supported; billing was not changed."
    )
  }

  const pauseResult = await db.$transaction(async (tx) => {
    // Reservation creation locks this same plan before its final eligibility
    // check. Taking that lock first means a concurrent booking either commits
    // before this pause and is visible to post-commit cleanup, or sees the
    // committed pause and rolls back.
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${bookingPlan.id} AND "studioId" = ${input.studioId} AND "clientId" = ${input.clientId} FOR UPDATE`
    )
    const currentPlan = await tx.clientBookingPlan.findFirst({
      where: {
        id: bookingPlan.id,
        studioId: input.studioId,
        clientId: input.clientId,
        kind: "MEMBERSHIP",
      },
    })
    if (!currentPlan) return { kind: "not_found" as const }
    if (currentPlan.status !== "active" || !currentPlan.autoRenew) {
      return { kind: "not_active" as const }
    }

    const pauseWindow = resolveMembershipPauseWindow({
      nextChargeAt: currentPlan.nextChargeAt,
      billingInterval: currentPlan.billingInterval,
      billingIntervalCount: currentPlan.billingIntervalCount,
      periodOffset: input.periodOffset,
    })
    if (!pauseWindow) return { kind: "missing_billing_period" as const }

    const pauseState: MembershipPauseState = {
      intervalStart: pauseWindow.intervalStart.toISOString(),
      intervalEnd: pauseWindow.intervalEnd.toISOString(),
      requestedAt: new Date().toISOString(),
      periodOffset: pauseWindow.periodOffset,
      reason: input.reason || "Client requested membership pause",
    }
    await tx.clientBookingPlan.update({
      where: { id: currentPlan.id },
      data: {
        metadata: mergeMembershipPauseState(currentPlan.metadata, pauseState),
        billingFailureMessage: null,
      },
    })
    return {
      kind: "paused" as const,
      pauseWindow,
      pauseState,
    }
  })

  if (pauseResult.kind === "not_found") {
    return { ok: false as const, code: "not_found" as const }
  }
  if (pauseResult.kind === "not_active") {
    return { ok: false as const, code: "not_active" as const }
  }
  if (pauseResult.kind === "missing_billing_period") {
    return { ok: false as const, code: "missing_billing_period" as const }
  }

  // Commit the pause before taking Booking locks. Renewal settlement locks
  // reservation bookings before it locks the plan, so nesting cleanup inside
  // the plan transaction would invert that order and could deadlock after a
  // successful Stripe charge. Once the pause is committed, an earlier creator
  // is visible to this cleanup and a later creator fails its locked pause check.
  const cancelledBookingIds = await db.$transaction((tx) =>
    cancelFutureMembershipReservationBookings(tx, {
      studio: bookingPlan.studio,
      studioId: bookingPlan.studioId,
      clientId: bookingPlan.clientId,
      planId: bookingPlan.id,
      intervalStart: pauseResult.pauseWindow.intervalStart,
      intervalEnd: pauseResult.pauseWindow.intervalEnd,
      reason: "Membership paused for this billing period.",
      source: "membership_client_pause",
    })
  )
  scheduleCancelledReservationJobs(cancelledBookingIds)
  await resyncMembershipExpiringAutomationJobsForClient(input.studioId, input.clientId)

  return {
    ok: true as const,
    pause: pauseResult.pauseState,
    cancelledFutureBookings: cancelledBookingIds.length,
    message: `Membership billing will pause from ${pauseResult.pauseWindow.intervalStart.toISOString()} to ${pauseResult.pauseWindow.intervalEnd.toISOString()}.`,
  }
}
