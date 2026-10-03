import { createHash } from "node:crypto"
import { isClientIntroEligible, loadIntroOfferEligibility } from "./intro-offer-eligibility"
import { ClientCreditGrantKind, Prisma, type PaymentProvider } from "@prisma/client"
import { db } from "./db"
import { lockClassSession } from "./db-locks"
import {
  normalizeCurrencyCode,
  toMajorCurrencyAmount,
  toMinorCurrencyAmount,
} from "./currency-minor-units"
import {
  creditGrantPaymentEligibilityWhere,
  decrementClientCredits,
  getCreditGrantEligibilitySnapshotMap,
  getClientCreditBalance,
  grantClientCredits,
  isCreditGrantEligibilitySnapshotEligible,
  isCreditPaymentSnapshotEligible,
  lockClientCreditGrantTransition,
} from "./location-scoped-credits"
import {
  PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
  executeReservedPaymentRefund,
  reservePaymentRefundAttempt,
  syncPaymentBackedClientPlanInTransaction,
} from "./payment-refund-service"
import {
  expireWaitlistHolds,
  getClassAvailabilityWithWaitlist,
  getValidWaitlistClaim,
} from "./waitlist"
import type { StripeProcessor } from "./stripe-payment-processor"
import {
  resyncClientBookingPlanAutomationsForClient,
  upsertClientPackAutoRenewPlan,
  upsertClientRecurringBookingPlan,
} from "./client-booking-plans"
import { redeemPromotionForPayment } from "./promotions"
import {
  extraPlaceAttendeeName,
  loadClientPlacesInClass,
  nextExtraPlaceSeatNumber,
  normalizeGuestName,
} from "./booking-extra-place"
import { CREDIT_CHOICE_UNAVAILABLE_MESSAGE, preferChosenGrantFirst } from "./booking-credit-choice"
import { redeemSpecialOfferForPayment, specialOfferUseStillAvailable } from "./special-offers"

const COMMITTED_REFUND_STATUSES = [
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
] as const

export const BOOKING_SETTLEMENT_PLAN_VERSION = 1 as const

export type BookingSettlementCreditFunding = "NONE" | "EXISTING" | "PURCHASED"
export type BookingSettlementBookingType = "single" | "intro" | "pack" | "recurring"

export type BookingSettlementSeat = {
  classSessionId: string
  seatNumber: number
  cashAmountMinor: number
  creditFunding: BookingSettlementCreditFunding
  existingCreditGrantId: string | null
}

export type BookingSettlementBenefit = {
  kind: "PACK" | "MEMBERSHIP"
  title: string
  creditsPurchased: number
  startsAt: string
  expiresAt: string | null
  amountPaidMajor: number
}

export type BookingSettlementRenewal =
  | {
      kind: "PACK"
      creditsPerRenewal: number
      pricePerCycleMajor: number
      expiresAfterDays: number | null
    }
  | {
      kind: "MEMBERSHIP"
      title: string
      description: string
      pricePerCycleMajor: number
      billingInterval: "week" | "month"
      billingIntervalCount: number
      creditsPerInterval: number
      currentIntervalStart: string
      currentIntervalEnd: string
      nextChargeAt: string | null
    }

export type BookingSettlementPricing = {
  subtotalMinor: number
  discountAmountMinor: number
  promotionRedemptionId: string
  promotionCode: string
  promotionName: string
}

export type BookingSettlementPlanV1 = {
  version: typeof BOOKING_SETTLEMENT_PLAN_VERSION
  studioId: string
  clientId: string
  locationId: string
  currency: string
  paymentAmountMinor: number
  bookingType: BookingSettlementBookingType
  pricing?: BookingSettlementPricing
  seats: BookingSettlementSeat[]
  waitlistClaimId: string | null
  introEligibilityRequired: boolean
  benefit: BookingSettlementBenefit | null
  renewal: BookingSettlementRenewal | null
  /** One extra place added by a customer who is already booked into the class ("Add a person"). */
  additionalPlace?: BookingSettlementAdditionalPlace
}

export type BookingSettlementAdditionalPlace = { guestName: string | null }

export type StripeBookingSettlementProviderSnapshot = {
  kind?: "STRIPE"
  paymentIntentId: string
  status: string
  amountMinor: number
  amountReceivedMinor: number
  currency: string
  chargeId: string
  receiptUrl?: string | null
  processor: StripeProcessor
  accountScopeId: string
  settlementPlanHash: string | null
  paymentMethodId: string | null
  customerId: string | null
}

export type GenericBookingSettlementProviderSnapshot = {
  kind: "GENERIC"
  provider: PaymentProvider
  providerAccountId: string
  transactionId: string
  chargeId: string | null
  status: "SUCCEEDED"
  amountMinor: number
  amountReceivedMinor: number
  currency: string
  receiptUrl?: string | null
  settlementPlanHash: string | null
  paymentMethodId: string | null
  customerId: string | null
  providerCustomerRefId?: string | null
  providerPaymentMethodRefId?: string | null
  storedPaymentMandateId?: string | null
}

export type BookingSettlementProviderSnapshot =
  | StripeBookingSettlementProviderSnapshot
  | GenericBookingSettlementProviderSnapshot

function isGenericProviderSnapshot(
  provider: BookingSettlementProviderSnapshot
): provider is GenericBookingSettlementProviderSnapshot {
  return provider.kind === "GENERIC"
}

const SETTLEMENT_BOOKING_INCLUDE = {
  client: true,
  classSession: {
    include: {
      classType: true,
      teacher: { include: { user: true } },
      location: true,
    },
  },
} satisfies Prisma.BookingInclude

export type SettledBooking = Prisma.BookingGetPayload<{
  include: typeof SETTLEMENT_BOOKING_INCLUDE
}>

function requireString(value: unknown, label: string) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${label} is required`)
  }
  return value.trim()
}

function requirePositiveInteger(value: unknown, label: string) {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new Error(`${label} must be a positive integer`)
  }
  return number
}

function requireNonNegativeInteger(value: unknown, label: string) {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new Error(`${label} must be a non-negative integer`)
  }
  return number
}

function requireNonNegativeNumber(value: unknown, label: string) {
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) {
    throw new Error(`${label} must be a non-negative number`)
  }
  return number
}

function requireNonNegativeCurrencyAmount(
  value: unknown,
  label: string,
  currency: string
) {
  const amount = requireNonNegativeNumber(value, label)
  // Settlement plans are persisted as JSONB. PostgreSQL normalizes JSON
  // numbers, so an in-memory floating-point result such as 36 * 0.85
  // (30.599999999999998) can round-trip as 30.6 and otherwise change the
  // plan hash after a successful provider charge. Canonicalize all monetary
  // values through the currency's minor units before the plan is hashed.
  return toMajorCurrencyAmount(toMinorCurrencyAmount(amount, currency), currency)
}

function normalizeIsoDate(value: unknown, label: string) {
  const text = requireString(value, label)
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) throw new Error(`${label} is invalid`)
  return date.toISOString()
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`
}

export function hashBookingSettlementPlan(plan: BookingSettlementPlanV1) {
  return createHash("sha256").update(canonicalJson(plan)).digest("hex")
}

export function parseBookingSettlementPlan(value: unknown): BookingSettlementPlanV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Booking settlement plan is missing or invalid")
  }
  const record = value as Record<string, unknown>
  if (record.version !== BOOKING_SETTLEMENT_PLAN_VERSION) {
    throw new Error("Booking settlement plan version is unsupported")
  }

  const bookingType = requireString(record.bookingType, "bookingType")
  if (!["single", "intro", "pack", "recurring"].includes(bookingType)) {
    throw new Error("Booking settlement plan bookingType is invalid")
  }
  const currency = normalizeCurrencyCode(requireString(record.currency, "currency"))
  const paymentAmountMinor = requirePositiveInteger(
    record.paymentAmountMinor,
    "paymentAmountMinor"
  )
  let pricing: BookingSettlementPricing | undefined
  if (record.pricing !== null && record.pricing !== undefined) {
    if (typeof record.pricing !== "object" || Array.isArray(record.pricing)) {
      throw new Error("Booking settlement pricing is invalid")
    }
    const rawPricing = record.pricing as Record<string, unknown>
    const subtotalMinor = requirePositiveInteger(rawPricing.subtotalMinor, "pricing.subtotalMinor")
    const discountAmountMinor = requirePositiveInteger(
      rawPricing.discountAmountMinor,
      "pricing.discountAmountMinor"
    )
    if (discountAmountMinor >= subtotalMinor || subtotalMinor - discountAmountMinor !== paymentAmountMinor) {
      throw new Error("Booking settlement promotion pricing does not match the payment amount")
    }
    pricing = {
      subtotalMinor,
      discountAmountMinor,
      promotionRedemptionId: requireString(
        rawPricing.promotionRedemptionId,
        "pricing.promotionRedemptionId"
      ),
      promotionCode: requireString(rawPricing.promotionCode, "pricing.promotionCode"),
      promotionName: requireString(rawPricing.promotionName, "pricing.promotionName"),
    }
  }
  if (!Array.isArray(record.seats) || record.seats.length === 0 || record.seats.length > 120) {
    throw new Error("Booking settlement plan must contain between 1 and 120 seats")
  }

  const seenSeats = new Set<string>()
  const seats = record.seats.map((rawSeat, index): BookingSettlementSeat => {
    if (!rawSeat || typeof rawSeat !== "object" || Array.isArray(rawSeat)) {
      throw new Error(`Booking settlement seat ${index + 1} is invalid`)
    }
    const seat = rawSeat as Record<string, unknown>
    const classSessionId = requireString(seat.classSessionId, "classSessionId")
    const seatNumber = requirePositiveInteger(seat.seatNumber, "seatNumber")
    const cashAmountMinor = requireNonNegativeInteger(seat.cashAmountMinor, "cashAmountMinor")
    const creditFunding = requireString(seat.creditFunding, "creditFunding")
    if (!["NONE", "EXISTING", "PURCHASED"].includes(creditFunding)) {
      throw new Error("Booking settlement seat creditFunding is invalid")
    }
    const identity = `${classSessionId}:${seatNumber}`
    if (seenSeats.has(identity)) throw new Error("Booking settlement plan has a duplicate seat")
    seenSeats.add(identity)
    const existingCreditGrantId =
      seat.existingCreditGrantId === null || seat.existingCreditGrantId === undefined
        ? null
        : requireString(seat.existingCreditGrantId, "existingCreditGrantId")
    if (creditFunding !== "EXISTING" && existingCreditGrantId) {
      throw new Error("Only existing-credit seats may pin an existing credit grant")
    }
    return {
      classSessionId,
      seatNumber,
      cashAmountMinor,
      creditFunding: creditFunding as BookingSettlementCreditFunding,
      existingCreditGrantId,
    }
  })

  const seatNumbersBySession = new Map<string, number[]>()
  for (const seat of seats) {
    const numbers = seatNumbersBySession.get(seat.classSessionId) || []
    numbers.push(seat.seatNumber)
    seatNumbersBySession.set(seat.classSessionId, numbers)
  }
  for (const numbers of seatNumbersBySession.values()) {
    numbers.sort((left, right) => left - right)
    if (numbers.some((number, index) => number !== index + 1)) {
      throw new Error("Booking settlement seat numbers must be contiguous within each class")
    }
  }

  let benefit: BookingSettlementBenefit | null = null
  if (record.benefit !== null && record.benefit !== undefined) {
    if (typeof record.benefit !== "object" || Array.isArray(record.benefit)) {
      throw new Error("Booking settlement benefit is invalid")
    }
    const rawBenefit = record.benefit as Record<string, unknown>
    const kind = requireString(rawBenefit.kind, "benefit.kind")
    if (kind !== "PACK" && kind !== "MEMBERSHIP") {
      throw new Error("Booking settlement benefit kind is invalid")
    }
    benefit = {
      kind,
      title: requireString(rawBenefit.title, "benefit.title"),
      creditsPurchased: requirePositiveInteger(
        rawBenefit.creditsPurchased,
        "benefit.creditsPurchased"
      ),
      startsAt: normalizeIsoDate(rawBenefit.startsAt, "benefit.startsAt"),
      expiresAt:
        rawBenefit.expiresAt === null || rawBenefit.expiresAt === undefined
          ? null
          : normalizeIsoDate(rawBenefit.expiresAt, "benefit.expiresAt"),
      amountPaidMajor: requireNonNegativeCurrencyAmount(
        rawBenefit.amountPaidMajor,
        "benefit.amountPaidMajor",
        currency
      ),
    }
  }

  const purchasedSeatCount = seats.filter((seat) => seat.creditFunding === "PURCHASED").length
  if ((purchasedSeatCount > 0) !== Boolean(benefit)) {
    throw new Error("Purchased-credit seats must have one matching settlement benefit")
  }
  if (benefit && purchasedSeatCount > benefit.creditsPurchased) {
    throw new Error("Settlement benefit does not contain enough credits for its booked seats")
  }
  if (bookingType === "single" && benefit) {
    throw new Error("Single bookings cannot create a settlement benefit")
  }
  if (bookingType !== "single" && !benefit) {
    throw new Error("Pack, intro, and recurring settlements require a benefit")
  }

  let renewal: BookingSettlementRenewal | null = null
  if (record.renewal !== null && record.renewal !== undefined) {
    if (typeof record.renewal !== "object" || Array.isArray(record.renewal)) {
      throw new Error("Booking settlement renewal is invalid")
    }
    const rawRenewal = record.renewal as Record<string, unknown>
    const renewalKind = requireString(rawRenewal.kind, "renewal.kind")
    if (renewalKind === "PACK") {
      renewal = {
        kind: "PACK",
        creditsPerRenewal: requirePositiveInteger(
          rawRenewal.creditsPerRenewal,
          "renewal.creditsPerRenewal"
        ),
        pricePerCycleMajor: requireNonNegativeCurrencyAmount(
          rawRenewal.pricePerCycleMajor,
          "renewal.pricePerCycleMajor",
          currency
        ),
        expiresAfterDays:
          rawRenewal.expiresAfterDays === null || rawRenewal.expiresAfterDays === undefined
            ? null
            : requirePositiveInteger(rawRenewal.expiresAfterDays, "renewal.expiresAfterDays"),
      }
    } else if (renewalKind === "MEMBERSHIP") {
      const billingInterval = requireString(
        rawRenewal.billingInterval,
        "renewal.billingInterval"
      )
      if (billingInterval !== "week" && billingInterval !== "month") {
        throw new Error("Booking settlement renewal billing interval is invalid")
      }
      renewal = {
        kind: "MEMBERSHIP",
        title: requireString(rawRenewal.title, "renewal.title"),
        description: requireString(rawRenewal.description, "renewal.description"),
        pricePerCycleMajor: requireNonNegativeCurrencyAmount(
          rawRenewal.pricePerCycleMajor,
          "renewal.pricePerCycleMajor",
          currency
        ),
        billingInterval,
        billingIntervalCount: requirePositiveInteger(
          rawRenewal.billingIntervalCount,
          "renewal.billingIntervalCount"
        ),
        creditsPerInterval: requirePositiveInteger(
          rawRenewal.creditsPerInterval,
          "renewal.creditsPerInterval"
        ),
        currentIntervalStart: normalizeIsoDate(
          rawRenewal.currentIntervalStart,
          "renewal.currentIntervalStart"
        ),
        currentIntervalEnd: normalizeIsoDate(
          rawRenewal.currentIntervalEnd,
          "renewal.currentIntervalEnd"
        ),
        nextChargeAt:
          rawRenewal.nextChargeAt === null || rawRenewal.nextChargeAt === undefined
            ? null
            : normalizeIsoDate(rawRenewal.nextChargeAt, "renewal.nextChargeAt"),
      }
    } else {
      throw new Error("Booking settlement renewal kind is invalid")
    }
  }
  if (renewal?.kind === "PACK" && bookingType !== "pack") {
    throw new Error("Only pack settlements can create a pack renewal")
  }
  if (renewal?.kind === "MEMBERSHIP" && bookingType !== "recurring") {
    throw new Error("Only recurring settlements can create a membership renewal")
  }
  if (bookingType === "recurring" && renewal?.kind !== "MEMBERSHIP") {
    throw new Error("Recurring settlements require a membership renewal snapshot")
  }

  const waitlistClaimId =
    record.waitlistClaimId === null || record.waitlistClaimId === undefined
      ? null
      : requireString(record.waitlistClaimId, "waitlistClaimId")
  if (waitlistClaimId && (seats.length !== 1 || seatNumbersBySession.size !== 1)) {
    throw new Error("Waitlist settlement plans may contain only one seat")
  }
  let additionalPlace: BookingSettlementAdditionalPlace | undefined
  if (record.additionalPlace !== null && record.additionalPlace !== undefined) {
    if (typeof record.additionalPlace !== "object" || Array.isArray(record.additionalPlace)) {
      throw new Error("Booking settlement additional place is invalid")
    }
    if (seats.length !== 1 || bookingType !== "single") {
      throw new Error("An extra place settlement must contain exactly one single-class seat")
    }
    additionalPlace = {
      guestName: normalizeGuestName((record.additionalPlace as Record<string, unknown>).guestName),
    }
  }

  return {
    version: BOOKING_SETTLEMENT_PLAN_VERSION,
    studioId: requireString(record.studioId, "studioId"),
    clientId: requireString(record.clientId, "clientId"),
    locationId: requireString(record.locationId, "locationId"),
    currency,
    paymentAmountMinor,
    bookingType: bookingType as BookingSettlementBookingType,
    ...(pricing ? { pricing } : {}),
    seats,
    waitlistClaimId,
    introEligibilityRequired: record.introEligibilityRequired === true,
    benefit,
    renewal,
    // Only present on extra-place plans, so older plans keep exactly the same hash.
    ...(additionalPlace ? { additionalPlace } : {}),
  }
}

/**
 * The booking row details for every seat a paid plan covers. Every paid seat becomes a booking;
 * an extra place is numbered after the customer's existing places and marked as their guest.
 */
export function planSettlementSeatBookings(
  plan: Pick<BookingSettlementPlanV1, "seats" | "additionalPlace">,
  existingSeatNumbers: readonly (number | null | undefined)[] = []
) {
  return plan.seats.map((seat, index) => {
    if (plan.additionalPlace) {
      return {
        classSessionId: seat.classSessionId,
        cashPaidAmountMinor: seat.cashAmountMinor,
        seatNumber: nextExtraPlaceSeatNumber(existingSeatNumbers),
        attendeeName: extraPlaceAttendeeName(plan.additionalPlace.guestName),
        isPrimarySeat: false,
      }
    }
    return {
      classSessionId: seat.classSessionId,
      cashPaidAmountMinor: seat.cashAmountMinor,
      seatNumber: seat.seatNumber,
      attendeeName: seat.seatNumber === 1 ? null : `Guest ${seat.seatNumber}`,
      isPrimarySeat: index === 0,
    }
  })
}

export function buildBookingSettlementPlan(
  input: Omit<BookingSettlementPlanV1, "version">
) {
  return parseBookingSettlementPlan({
    version: BOOKING_SETTLEMENT_PLAN_VERSION,
    ...input,
  })
}

/**
 * Capture the exact grant order used by the live credit calculation before a
 * PaymentIntent is exposed to the browser. A null id is permitted only for a
 * genuinely legacy balance with no grant history.
 */
export async function resolveExistingCreditFundingSnapshot(
  tx: Prisma.TransactionClient,
  input: {
    studio: { locationScopedCreditsEnabled: boolean }
    studioId: string
    clientId: string
    locationId: string
    maxCredits: number
    /** The balance the customer chose to pay with ("Customers choose which credits pay"). */
    preferredGrantId?: string | null
  }
) {
  const balance = await getClientCreditBalance(tx, input)
  const requested = Math.min(
    Math.max(0, Math.trunc(input.maxCredits)),
    Math.max(0, Math.trunc(balance))
  )
  if (requested === 0) return { balance, grantIds: [] as Array<string | null> }

  const now = new Date()
  const locationScoped = input.studio.locationScopedCreditsEnabled
  const grants = await tx.clientCreditGrant.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      status: "ACTIVE",
      remainingCredits: { gt: 0 },
      startsAt: { lte: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      AND: [creditGrantPaymentEligibilityWhere()],
      ...(locationScoped ? { locationId: input.locationId } : {}),
    },
    orderBy: [{ expiresAt: "asc" }, { grantedAt: "asc" }, { id: "asc" }],
    select: { id: true, remainingCredits: true },
  })
  const creditGrantEvidenceById = await getCreditGrantEligibilitySnapshotMap(
    tx,
    grants.map((grant) => grant.id)
  )
  const eligibleGrants = grants.filter((grant) => {
    const evidence = creditGrantEvidenceById.get(grant.id)
    return Boolean(
      evidence &&
        isCreditGrantEligibilitySnapshotEligible(
          evidence,
          creditGrantEvidenceById
        )
    )
  })
  const orderedGrants = preferChosenGrantFirst(eligibleGrants, input.preferredGrantId || null)
  if (!orderedGrants) throw new ChosenCreditGrantUnavailableError()
  const grantIds = orderedGrants.flatMap((grant) =>
    Array.from({ length: grant.remainingCredits }, () => grant.id)
  ).slice(0, requested)
  if (grantIds.length === requested) return { balance, grantIds }

  const grantHistory = await tx.clientCreditGrant.count({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      ...(locationScoped ? { locationId: input.locationId } : {}),
    },
  })
  if (grantHistory === 0) {
    return {
      balance,
      grantIds: Array.from({ length: requested }, () => null),
    }
  }
  throw new Error("Usable credit balance could not be pinned to exact credit grants")
}

export class ChosenCreditGrantUnavailableError extends Error {
  constructor() {
    super(CREDIT_CHOICE_UNAVAILABLE_MESSAGE)
  }
}

export function hasSufficientPlannedExistingCredits(input: {
  plan: BookingSettlementPlanV1
  availableByGrantId: ReadonlyMap<string, number>
  legacyAvailable: number
}) {
  const requiredByGrantId = new Map<string, number>()
  let requiredLegacy = 0
  for (const seat of input.plan.seats) {
    if (seat.creditFunding !== "EXISTING") continue
    if (!seat.existingCreditGrantId) {
      requiredLegacy += 1
      continue
    }
    requiredByGrantId.set(
      seat.existingCreditGrantId,
      (requiredByGrantId.get(seat.existingCreditGrantId) || 0) + 1
    )
  }
  if (requiredLegacy > Math.max(0, Math.trunc(input.legacyAvailable))) return false
  return [...requiredByGrantId].every(
    ([grantId, required]) =>
      (input.availableByGrantId.get(grantId) || 0) >= required
  )
}

function bookingIdentity(classSessionId: string, seatNumber: number | null) {
  return `${classSessionId}:${seatNumber || 0}`
}

function rollbackOperationKey(paymentId: string) {
  return `booking-confirm:${paymentId}:rollback:v2`
}

function reasonForCreditSpend(plan: BookingSettlementPlanV1) {
  return plan.bookingType === "recurring" ? "membership_booking" : plan.bookingType === "single" ? "booking" : "pack_booking"
}

export function hashProviderBookingMembershipRenewalTerms(input: {
  title: string
  description: string
  pricePerCycleMajor: number
  currency: string
  billingInterval: "week" | "month"
  billingIntervalCount: number
  creditsPerInterval: number
}) {
  return createHash("sha256")
    .update(
      canonicalJson({
        version: 1,
        kind: "MEMBERSHIP",
        title: input.title,
        description: input.description,
        renewalAmountMinor: toMinorCurrencyAmount(
          input.pricePerCycleMajor,
          input.currency
        ),
        currency: normalizeCurrencyCode(input.currency),
        billingInterval: input.billingInterval,
        billingIntervalCount: input.billingIntervalCount,
        creditsPerInterval: input.creditsPerInterval,
      })
    )
    .digest("hex")
}

async function syncSettlementRenewalPlan(input: {
  tx: Prisma.TransactionClient
  plan: BookingSettlementPlanV1
  paymentId: string
  creditGrantId: string
  booking: SettledBooking
  provider: BookingSettlementProviderSnapshot
  locationScopedCreditsEnabled: boolean
}) {
  const renewal = input.plan.renewal
  const benefit = input.plan.benefit
  if (!renewal || !benefit) return
  if (isGenericProviderSnapshot(input.provider)) {
    const genericProvider = input.provider
    const expectedGrant = {
      kind: benefit.kind,
      title: benefit.title,
      locationId: input.plan.locationId,
      bookingId: input.booking.id,
    }
    const teacherName = `${input.booking.classSession.teacher.user.firstName} ${input.booking.classSession.teacher.user.lastName}`.trim()
    await syncPaymentBackedClientPlanInTransaction(input.tx, {
      paymentId: input.paymentId,
      creditGrantId: input.creditGrantId,
      expectedGrant,
      syncPlan: async (tx) => {
        const kind = renewal.kind === "MEMBERSHIP" ? "MEMBERSHIP" : "PACK"
        const title =
          renewal.kind === "MEMBERSHIP"
            ? renewal.title
            : `${renewal.creditsPerRenewal} Class Pack`
        const locationScoped =
          renewal.kind === "MEMBERSHIP" ||
          input.locationScopedCreditsEnabled
        await lockClientCreditGrantTransition(tx, {
          studioId: input.plan.studioId,
          clientId: input.plan.clientId,
          locationId: input.plan.locationId,
          locationScoped,
        })
        const planHash = hashBookingSettlementPlan(input.plan)
        const exactPlans = await tx.clientBookingPlan.findMany({
          where: {
            studioId: input.plan.studioId,
            clientId: input.plan.clientId,
            kind,
            metadata: {
              path: ["initialPaymentId"],
              equals: input.paymentId,
            },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        })
        if (exactPlans.length > 1) {
          throw new Error(
            "Initial payment is linked to more than one recurring booking plan"
          )
        }
        const existing = exactPlans[0]
        const metadata =
          existing?.metadata &&
          typeof existing.metadata === "object" &&
          !Array.isArray(existing.metadata)
            ? (existing.metadata as Record<string, unknown>)
            : {}
        const identityValue = metadata.providerBookingRenewalIdentity
        const identity =
          identityValue &&
          typeof identityValue === "object" &&
          !Array.isArray(identityValue)
            ? (identityValue as Record<string, unknown>)
            : {}
        const renewalAmountMinor = toMinorCurrencyAmount(
          renewal.pricePerCycleMajor,
          input.plan.currency
        )
        const renewalFingerprint =
          renewal.kind === "MEMBERSHIP"
            ? hashProviderBookingMembershipRenewalTerms({
                ...renewal,
                currency: input.plan.currency,
              })
            : null
        if (
          existing &&
          (metadata.initialPaymentId !== input.paymentId ||
            metadata.bookingSettlementPlanHash !== planHash ||
            metadata.provider !== genericProvider.provider ||
            metadata.providerAccountId !== genericProvider.providerAccountId ||
            identity.version !== 1 ||
            identity.planKind !== kind ||
            identity.locationId !== input.plan.locationId ||
            identity.currency !== input.plan.currency ||
            identity.renewalAmountMinor !== renewalAmountMinor ||
            identity.benefitCredits !== benefit.creditsPurchased ||
            (renewal.kind === "MEMBERSHIP" &&
              identity.renewalFingerprint !== renewalFingerprint) ||
            existing.stripeProcessor !== "PROVIDER_NEUTRAL" ||
            existing.locationId !== input.plan.locationId ||
            normalizeCurrencyCode(existing.currency) !== input.plan.currency ||
            existing.pricePerCycle === null ||
            toMinorCurrencyAmount(existing.pricePerCycle, existing.currency) !==
              renewalAmountMinor ||
            (renewal.kind === "PACK" &&
              existing.creditsPerRenewal !== renewal.creditsPerRenewal) ||
            (renewal.kind === "MEMBERSHIP" &&
              (existing.creditsPerInterval !== renewal.creditsPerInterval ||
                existing.billingInterval !== renewal.billingInterval ||
                existing.billingIntervalCount !== renewal.billingIntervalCount ||
                existing.currentIntervalStart?.toISOString() !==
                  renewal.currentIntervalStart ||
                existing.currentIntervalEnd?.toISOString() !==
                  renewal.currentIntervalEnd)))
        ) {
          throw new Error(
            "Existing recurring booking plan does not match its initial payment"
          )
        }

        let ownsScope = identity.intentOwner === true
        if (!existing) {
          const scopeCandidates = await tx.clientBookingPlan.findMany({
            where: {
              studioId: input.plan.studioId,
              clientId: input.plan.clientId,
              kind,
              ...(locationScoped
                ? { locationId: input.plan.locationId }
                : {}),
              status: {
                in: [
                  "active",
                  "pending_payment",
                  "billing",
                  "payment_method_required",
                  "authentication_required",
                  "paused",
                  "manual_review",
                  "ending",
                ],
              },
              OR: [
                { autoRenew: true },
                { source: "provider_neutral_setup" },
                {
                  providerBillingAgreements: {
                    some: {
                      status: {
                        in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"],
                      },
                    },
                  },
                },
                {
                  metadata: {
                    path: ["providerBookingRenewalIdentity", "intentOwner"],
                    equals: true,
                  },
                },
              ],
            },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: {
              id: true,
              title: true,
              description: true,
              pricePerCycle: true,
              currency: true,
              billingInterval: true,
              billingIntervalCount: true,
              creditsPerInterval: true,
              metadata: true,
            },
          })
          const scopeOwners =
            renewal.kind === "PACK"
              ? scopeCandidates
              : scopeCandidates.filter((candidate) => {
                  const candidateMetadata =
                    candidate.metadata &&
                    typeof candidate.metadata === "object" &&
                    !Array.isArray(candidate.metadata)
                      ? (candidate.metadata as Record<string, unknown>)
                      : {}
                  const candidateIdentityValue =
                    candidateMetadata.providerBookingRenewalIdentity
                  const candidateIdentity =
                    candidateIdentityValue &&
                    typeof candidateIdentityValue === "object" &&
                    !Array.isArray(candidateIdentityValue)
                      ? (candidateIdentityValue as Record<string, unknown>)
                      : {}
                  if (
                    candidateIdentity.renewalFingerprint ===
                    renewalFingerprint
                  ) {
                    return true
                  }
                  if (
                    !candidate.description ||
                    candidate.pricePerCycle === null ||
                    !candidate.currency ||
                    (candidate.billingInterval !== "week" &&
                      candidate.billingInterval !== "month") ||
                    !candidate.billingIntervalCount ||
                    !candidate.creditsPerInterval
                  ) {
                    return false
                  }
                  return (
                    hashProviderBookingMembershipRenewalTerms({
                      title: candidate.title,
                      description: candidate.description,
                      pricePerCycleMajor: candidate.pricePerCycle,
                      currency: candidate.currency,
                      billingInterval: candidate.billingInterval,
                      billingIntervalCount: candidate.billingIntervalCount,
                      creditsPerInterval: candidate.creditsPerInterval,
                    }) === renewalFingerprint
                  )
                })
          ownsScope = scopeOwners.length === 0
        }
        const common = {
          studioId: input.plan.studioId,
          clientId: input.plan.clientId,
          kind,
          status: ownsScope ? "pending_payment" : "manual_review",
          title,
          autoRenew: false,
          pricePerCycle: renewal.pricePerCycleMajor,
          currency: input.plan.currency,
          locationId: input.plan.locationId,
          classTypeName: input.booking.classSession.classType.name,
          teacherName,
          locationName: input.booking.classSession.location.name,
          source: ownsScope
            ? "provider_neutral_setup"
            : "provider_neutral_review",
          stripeSubscriptionId: null,
          stripePaymentMethodId: null,
          stripeConnectedAccountId: null,
          stripeCustomerId: null,
          stripeProcessor: "PROVIDER_NEUTRAL",
          lastRenewedAt: new Date(benefit.startsAt),
          metadata: {
            version: 1,
            billingOwner: "PROVIDER_NEUTRAL",
            provider: genericProvider.provider,
            providerAccountId: genericProvider.providerAccountId,
            initialPaymentId: input.paymentId,
            bookingSettlementPlanHash: planHash,
            providerBookingRenewalIdentity: {
              version: 1,
              intentOwner: ownsScope,
              activationState: ownsScope
                ? "PENDING_AUTHORITY"
                : "BLOCKED_DUPLICATE_SCOPE",
              planKind: kind,
              locationId: input.plan.locationId,
              currency: input.plan.currency,
              renewalAmountMinor,
              benefitCredits: benefit.creditsPurchased,
              ...(renewalFingerprint
                ? { renewalFingerprint }
                : {}),
            },
            ...(renewal.kind === "PACK"
              ? { expiresAfterDays: renewal.expiresAfterDays }
              : {}),
          } satisfies Prisma.InputJsonObject,
        }
        if (existing) return existing
        return renewal.kind === "MEMBERSHIP"
          ? tx.clientBookingPlan.create({
              data: {
                ...common,
                description: renewal.description,
                creditsPerRenewal: null,
                creditsPerInterval: renewal.creditsPerInterval,
                creditsUsedInInterval: 0,
                billingInterval: renewal.billingInterval,
                billingIntervalCount: renewal.billingIntervalCount,
                startDate: new Date(renewal.currentIntervalStart),
                currentIntervalStart: new Date(renewal.currentIntervalStart),
                currentIntervalEnd: new Date(renewal.currentIntervalEnd),
                nextChargeAt: renewal.nextChargeAt
                  ? new Date(renewal.nextChargeAt)
                  : null,
              },
            })
          : tx.clientBookingPlan.create({
              data: {
                ...common,
                description: `Adds ${renewal.creditsPerRenewal} credits whenever the pack is refilled.`,
                creditsPerRenewal: renewal.creditsPerRenewal,
                creditsPerInterval: null,
                creditsUsedInInterval: 0,
                nextChargeAt: null,
              },
            })
      },
    })
    return
  }
  const stripeProvider = input.provider
  if (!input.provider.paymentMethodId || !input.provider.customerId) {
    throw new Error("Renewing settlement has no exact Stripe customer/payment method")
  }

  const expectedGrant = {
    kind: benefit.kind,
    title: benefit.title,
    locationId: input.plan.locationId,
    bookingId: input.booking.id,
  }
  const teacherName = `${input.booking.classSession.teacher.user.firstName} ${input.booking.classSession.teacher.user.lastName}`.trim()

  if (renewal.kind === "PACK") {
    await syncPaymentBackedClientPlanInTransaction(input.tx, {
      paymentId: input.paymentId,
      creditGrantId: input.creditGrantId,
      expectedGrant,
      syncPlan: (tx) =>
        upsertClientPackAutoRenewPlan(
          {
            studioId: input.plan.studioId,
            clientId: input.plan.clientId,
            classTypeName: input.booking.classSession.classType.name,
            teacherName,
            locationName: input.booking.classSession.location.name,
            locationId: input.plan.locationId,
            creditsPerRenewal: renewal.creditsPerRenewal,
            pricePerCycle: renewal.pricePerCycleMajor,
            currency: input.plan.currency,
            stripePaymentMethodId: stripeProvider.paymentMethodId!,
            stripeConnectedAccountId: stripeProvider.accountScopeId,
            stripeProcessor: stripeProvider.processor,
            stripeCustomerId: stripeProvider.customerId,
            expiresAfterDays: renewal.expiresAfterDays,
          },
          { tx }
        ),
    })
    return
  }

  await syncPaymentBackedClientPlanInTransaction(input.tx, {
    paymentId: input.paymentId,
    creditGrantId: input.creditGrantId,
    expectedGrant,
    syncPlan: (tx) =>
      upsertClientRecurringBookingPlan(
        {
          studioId: input.plan.studioId,
          clientId: input.plan.clientId,
          classTypeName: input.booking.classSession.classType.name,
          teacherName,
          locationName: input.booking.classSession.location.name,
          locationId: input.plan.locationId,
          pricePerCycle: renewal.pricePerCycleMajor,
          currency: input.plan.currency,
          stripePaymentMethodId: stripeProvider.paymentMethodId,
          stripeConnectedAccountId: stripeProvider.accountScopeId,
          stripeProcessor: stripeProvider.processor,
          stripeCustomerId: stripeProvider.customerId,
          nextChargeAt: renewal.nextChargeAt ? new Date(renewal.nextChargeAt) : null,
          title: renewal.title,
          description: renewal.description,
          billingInterval: renewal.billingInterval,
          billingIntervalCount: renewal.billingIntervalCount,
          creditsPerInterval: renewal.creditsPerInterval,
          currentIntervalStart: new Date(renewal.currentIntervalStart),
          currentIntervalEnd: new Date(renewal.currentIntervalEnd),
        },
        { tx }
      ),
  })
}

function validateProviderSnapshot(
  provider: BookingSettlementProviderSnapshot,
  payment: {
    amount: number
    currency: string
    stripePaymentIntentId: string | null
    stripeChargeId: string | null
    stripeProcessor: string
    stripeConnectedAccountId: string | null
    bookingSettlementPlanHash: string | null
    provider: PaymentProvider | null
    providerAccountId: string | null
    providerTransactionId: string | null
    providerCustomerRefId: string | null
    providerPaymentMethodRefId: string | null
  }
) {
  if (isGenericProviderSnapshot(provider)) {
    if (provider.status !== "SUCCEEDED") {
      throw new Error("Provider payment is not succeeded")
    }
    if (
      !Number.isSafeInteger(provider.amountMinor) ||
      provider.amountMinor <= 0 ||
      provider.amountMinor !== payment.amount ||
      provider.amountReceivedMinor !== payment.amount
    ) {
      throw new Error("Provider payment amount does not match the Payment record")
    }
    if (normalizeCurrencyCode(provider.currency) !== normalizeCurrencyCode(payment.currency)) {
      throw new Error("Provider payment currency does not match the Payment record")
    }
    if (
      (provider.providerCustomerRefId || null) !==
        (payment.providerCustomerRefId || null) ||
      (provider.providerPaymentMethodRefId || null) !==
        (payment.providerPaymentMethodRefId || null)
    ) {
      throw new Error("Provider payment customer or method reference does not match")
    }
    if (
      !provider.transactionId ||
      payment.provider !== provider.provider ||
      payment.providerAccountId !== provider.providerAccountId ||
      (payment.providerTransactionId &&
        payment.providerTransactionId !== provider.transactionId)
    ) {
      throw new Error("Provider payment identity does not match the Payment record")
    }
    if (
      !payment.bookingSettlementPlanHash ||
      provider.settlementPlanHash !== payment.bookingSettlementPlanHash
    ) {
      throw new Error("Provider settlement-plan hash does not match the Payment record")
    }
    return
  }
  if (provider.status !== "succeeded") throw new Error("Stripe PaymentIntent is not succeeded")
  if (
    !Number.isSafeInteger(provider.amountMinor) ||
    provider.amountMinor <= 0 ||
    provider.amountMinor !== payment.amount ||
    provider.amountReceivedMinor !== payment.amount
  ) {
    throw new Error("Stripe PaymentIntent amount does not match the Payment record")
  }
  if (normalizeCurrencyCode(provider.currency) !== normalizeCurrencyCode(payment.currency)) {
    throw new Error("Stripe PaymentIntent currency does not match the Payment record")
  }
  if (payment.stripePaymentIntentId !== provider.paymentIntentId) {
    throw new Error("Stripe PaymentIntent identity does not match the Payment record")
  }
  if (!provider.chargeId || (payment.stripeChargeId && payment.stripeChargeId !== provider.chargeId)) {
    throw new Error("Stripe charge identity does not match the Payment record")
  }
  if (
    payment.stripeProcessor !== provider.processor ||
    payment.stripeConnectedAccountId !== provider.accountScopeId
  ) {
    throw new Error("Stripe processor/account scope does not match the Payment record")
  }
  if (
    !payment.bookingSettlementPlanHash ||
    provider.settlementPlanHash !== payment.bookingSettlementPlanHash
  ) {
    throw new Error("Stripe settlement-plan hash does not match the Payment record")
  }
}

function settlementPaymentUpdate(
  provider: BookingSettlementProviderSnapshot,
  existingReceiptUrl: string | null
): Prisma.PaymentUncheckedUpdateInput {
  if (isGenericProviderSnapshot(provider)) {
    return {
      status: "SUCCEEDED",
      provider: provider.provider,
      providerAccountId: provider.providerAccountId,
      providerTransactionId: provider.transactionId,
      providerChargeId: provider.chargeId,
      netAmount: provider.amountReceivedMinor,
      receiptUrl: provider.receiptUrl || existingReceiptUrl,
    }
  }
  return {
    status: "SUCCEEDED",
    stripePaymentIntentId: provider.paymentIntentId,
    stripeChargeId: provider.chargeId,
    netAmount: provider.amountReceivedMinor,
    receiptUrl: provider.receiptUrl || existingReceiptUrl,
    stripeConnectedAccountId: provider.accountScopeId,
    stripeProcessor: provider.processor,
  }
}

type SettlementTransactionResult =
  | {
      kind: "BOOKED" | "ALREADY_SETTLED"
      booking: SettledBooking
      bookings: SettledBooking[]
      creditGrantId: string | null
    }
  | { kind: "ROLLBACK_RESERVED"; refundAttemptId: string; reason: string }
  | { kind: "PARTIAL_SETTLEMENT_CONFLICT"; bookingIds: string[] }
  | { kind: "PAYMENT_STATE_CONFLICT"; reason: string }

export type BookingPaymentSettlementResult =
  | Extract<SettlementTransactionResult, { kind: "BOOKED" | "ALREADY_SETTLED" }>
  | { kind: "ROLLBACK"; refundAttemptId: string; reason: string; refundStatus: string }
  | { kind: "ROLLBACK_RETRY_REQUIRED"; refundAttemptId: string; reason: string; error: string }
  | Exclude<SettlementTransactionResult, { kind: "BOOKED" | "ALREADY_SETTLED" | "ROLLBACK_RESERVED" }>

class ExistingCreditUnavailableAfterPreflightError extends Error {
  constructor() {
    super("A planned existing credit became unavailable during settlement")
    this.name = "ExistingCreditUnavailableAfterPreflightError"
  }
}

async function reserveExistingCreditRaceRollback(input: {
  paymentId: string
  provider: BookingSettlementProviderSnapshot
  expectedPlanHash: string
  classSessionIds: string[]
  fundingPaymentIds: string[]
}): Promise<SettlementTransactionResult> {
  return db.$transaction(
    async (tx): Promise<SettlementTransactionResult> => {
      // Use the same lock-order prefix as normal settlement. A second finalizer
      // cannot create seats between the failed transaction and this durable
      // rollback reservation.
      for (const classSessionId of input.classSessionIds) {
        await lockClassSession(tx, classSessionId)
      }
      for (const paymentId of input.fundingPaymentIds) {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
        )
      }

      const [payment, paymentBookings, committedRefunds, rollbackAttempt] =
        await Promise.all([
          tx.payment.findUnique({ where: { id: input.paymentId } }),
          tx.booking.findMany({
            where: { paymentId: input.paymentId },
            include: SETTLEMENT_BOOKING_INCLUDE,
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          }),
          tx.paymentRefund.findMany({
            where: {
              paymentId: input.paymentId,
              status: { in: [...COMMITTED_REFUND_STATUSES] },
            },
            select: { id: true },
          }),
          tx.paymentRefund.findFirst({
            where: {
              paymentId: input.paymentId,
              source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
            },
            orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
          }),
        ])
      if (!payment) {
        return { kind: "PAYMENT_STATE_CONFLICT", reason: "PAYMENT_NOT_FOUND" }
      }
      validateProviderSnapshot(input.provider, payment)
      const currentPlan = parseBookingSettlementPlan(payment.bookingSettlementPlan)
      if (
        hashBookingSettlementPlan(currentPlan) !== input.expectedPlanHash ||
        payment.bookingSettlementPlanHash !== input.expectedPlanHash
      ) {
        return { kind: "PAYMENT_STATE_CONFLICT", reason: "SETTLEMENT_PLAN_CHANGED" }
      }
      const expectedIdentities = new Set(
        currentPlan.seats.map((seat) =>
          bookingIdentity(seat.classSessionId, seat.seatNumber)
        )
      )
      const actualIdentities = new Set(
        paymentBookings.map((booking) =>
          bookingIdentity(booking.classSessionId, booking.seatNumber)
        )
      )
      const exactReplay =
        paymentBookings.length === currentPlan.seats.length &&
        actualIdentities.size === expectedIdentities.size &&
        paymentBookings.every(
          (booking) =>
            booking.studioId === currentPlan.studioId &&
            booking.clientId === currentPlan.clientId
        ) &&
        [...expectedIdentities].every((identity) => actualIdentities.has(identity))
      if (exactReplay) {
        const creditGrant = currentPlan.benefit
          ? await tx.clientCreditGrant.findFirst({
              where: {
                paymentId: payment.id,
                studioId: currentPlan.studioId,
                clientId: currentPlan.clientId,
                kind: currentPlan.benefit.kind,
                title: currentPlan.benefit.title,
              },
              orderBy: [{ grantedAt: "asc" }, { id: "asc" }],
              select: { id: true },
            })
          : null
        if (currentPlan.benefit && !creditGrant) {
          return { kind: "PAYMENT_STATE_CONFLICT", reason: "BENEFIT_GRANT_MISSING" }
        }
        return {
          kind: "ALREADY_SETTLED",
          booking: paymentBookings[0],
          bookings: paymentBookings,
          creditGrantId: creditGrant?.id || null,
        }
      }
      if (paymentBookings.length > 0) {
        return {
          kind: "PARTIAL_SETTLEMENT_CONFLICT",
          bookingIds: paymentBookings.map((booking) => booking.id),
        }
      }
      if (rollbackAttempt) {
        const conflictingRefund = committedRefunds.some(
          (refund) => refund.id !== rollbackAttempt.id
        )
        if (conflictingRefund) {
          return { kind: "PAYMENT_STATE_CONFLICT", reason: "REFUND_ALREADY_COMMITTED" }
        }
        const reservation = await reservePaymentRefundAttempt(tx, {
          paymentId: payment.id,
          amountMinor: rollbackAttempt.amountMinor,
          operationKey: rollbackAttempt.operationKey,
          source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
          reason: rollbackAttempt.reason,
        })
        return {
          kind: "ROLLBACK_RESERVED",
          refundAttemptId: reservation.attempt.id,
          reason: rollbackAttempt.reason || "EXISTING_CREDIT_UNAVAILABLE",
        }
      }
      if (
        committedRefunds.length > 0 ||
        payment.status === "REFUNDED" ||
        payment.status === "PARTIALLY_REFUNDED"
      ) {
        return { kind: "PAYMENT_STATE_CONFLICT", reason: "REFUND_ALREADY_COMMITTED" }
      }

      await tx.payment.update({
        where: { id: payment.id },
        data: settlementPaymentUpdate(input.provider, payment.receiptUrl),
      })
      const reservation = await reservePaymentRefundAttempt(tx, {
        paymentId: payment.id,
        amountMinor: payment.amount,
        operationKey: rollbackOperationKey(payment.id),
        source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
        reason: "EXISTING_CREDIT_UNAVAILABLE",
      })
      return {
        kind: "ROLLBACK_RESERVED",
        refundAttemptId: reservation.attempt.id,
        reason: "EXISTING_CREDIT_UNAVAILABLE",
      }
    },
    { maxWait: 10_000, timeout: 30_000 }
  )
}

/**
 * Finalize a planned class payment exactly once. Every expected ClassSession is
 * locked in stable id order, then every involved Payment and CreditGrant in
 * stable id order, and only then the Client. All seats, grants, and credit
 * debits commit together or roll back together.
 */
export async function finalizeBookingPaymentSettlement(input: {
  paymentId: string
  provider: BookingSettlementProviderSnapshot
}): Promise<BookingPaymentSettlementResult> {
  const seed = await db.payment.findUnique({
    where: { id: input.paymentId },
    select: {
      bookingSettlementPlan: true,
      bookingSettlementPlanHash: true,
    },
  })
  if (!seed?.bookingSettlementPlan || !seed.bookingSettlementPlanHash) {
    throw new Error("Payment does not have a durable booking settlement plan")
  }
  const seedPlan = parseBookingSettlementPlan(seed.bookingSettlementPlan)
  if (hashBookingSettlementPlan(seedPlan) !== seed.bookingSettlementPlanHash) {
    throw new Error("Stored booking settlement plan hash is invalid")
  }
  const classSessionIds = Array.from(
    new Set(seedPlan.seats.map((seat) => seat.classSessionId))
  ).sort()
  const existingCreditGrantIds = Array.from(
    new Set(
      seedPlan.seats
        .map((seat) => seat.existingCreditGrantId)
        .filter((grantId): grantId is string => Boolean(grantId))
    )
  ).sort()
  const seedBenefitGrants = seedPlan.benefit
    ? await db.clientCreditGrant.findMany({
        where: {
          paymentId: input.paymentId,
          studioId: seedPlan.studioId,
          clientId: seedPlan.clientId,
          kind: seedPlan.benefit.kind,
          title: seedPlan.benefit.title,
        },
        select: { id: true, paymentId: true },
      })
    : []
  const settlementGrantIds = Array.from(
    new Set([
      ...existingCreditGrantIds,
      ...seedBenefitGrants.map((grant) => grant.id),
    ])
  ).sort()
  const seedFundingGrants =
    existingCreditGrantIds.length > 0
      ? await db.clientCreditGrant.findMany({
          where: { id: { in: existingCreditGrantIds } },
          select: { id: true, paymentId: true },
        })
      : []
  const seedFundingPaymentByGrantId = new Map(
    seedFundingGrants.map((grant) => [grant.id, grant.paymentId] as const)
  )
  const fundingPaymentIds = Array.from(
    new Set([
      input.paymentId,
      ...seedFundingGrants
        .map((grant) => grant.paymentId)
        .filter((paymentId): paymentId is string => Boolean(paymentId)),
      ...seedBenefitGrants
        .map((grant) => grant.paymentId)
        .filter((paymentId): paymentId is string => Boolean(paymentId)),
    ])
  ).sort()

  let transactionResult: SettlementTransactionResult
  try {
    transactionResult = await db.$transaction(
      async (tx): Promise<SettlementTransactionResult> => {
      // Global order shared with refund/credit flows:
      // ClassSession ids (sorted) -> every involved Payment id (sorted) ->
      // known CreditGrant ids (sorted) -> Client -> location balance/Plan.
      // Never take Client before Payment/Grant: refund reconciliation locks a
      // Payment and its grants before updating the client's fast balance.
      for (const classSessionId of classSessionIds) {
        await lockClassSession(tx, classSessionId)
      }
      for (const paymentId of fundingPaymentIds) {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
        )
      }
      for (const grantId of settlementGrantIds) {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE id = ${grantId} FOR UPDATE`
        )
      }
      const lockedClients = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id FROM "Client" WHERE id = ${seedPlan.clientId} AND "studioId" = ${seedPlan.studioId} FOR UPDATE`
      )
      if (lockedClients.length !== 1) {
        return { kind: "PAYMENT_STATE_CONFLICT", reason: "CLIENT_NOT_FOUND" }
      }
      const [payment, paymentBookings, committedRefunds, rollbackAttempt, studio] =
        await Promise.all([
          tx.payment.findUnique({ where: { id: input.paymentId } }),
          tx.booking.findMany({
            where: { paymentId: input.paymentId },
            include: SETTLEMENT_BOOKING_INCLUDE,
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          }),
          tx.paymentRefund.findMany({
            where: {
              paymentId: input.paymentId,
              status: { in: [...COMMITTED_REFUND_STATUSES] },
            },
            select: { id: true, source: true },
          }),
          tx.paymentRefund.findFirst({
            where: {
              paymentId: input.paymentId,
              source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
            },
            orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
          }),
          tx.studio.findUnique({
            where: { id: seedPlan.studioId },
            select: { id: true, locationScopedCreditsEnabled: true },
          }),
        ])
      if (!payment || !studio) {
        return { kind: "PAYMENT_STATE_CONFLICT", reason: "PAYMENT_OR_STUDIO_NOT_FOUND" }
      }
      validateProviderSnapshot(input.provider, payment)
      const currentPlan = parseBookingSettlementPlan(payment.bookingSettlementPlan)
      const currentPlanHash = hashBookingSettlementPlan(currentPlan)
      if (
        currentPlanHash !== payment.bookingSettlementPlanHash ||
        currentPlanHash !== seed.bookingSettlementPlanHash ||
        currentPlan.studioId !== payment.studioId ||
        currentPlan.clientId !== payment.clientId ||
        currentPlan.paymentAmountMinor !== payment.amount ||
        currentPlan.currency !== normalizeCurrencyCode(payment.currency)
      ) {
        return { kind: "PAYMENT_STATE_CONFLICT", reason: "SETTLEMENT_PLAN_CHANGED" }
      }

      const expectedIdentities = new Set(
        currentPlan.seats.map((seat) => bookingIdentity(seat.classSessionId, seat.seatNumber))
      )
      const actualIdentities = new Set<string>()
      let invalidBooking = false
      for (const booking of paymentBookings) {
        const identity = bookingIdentity(booking.classSessionId, booking.seatNumber)
        if (
          booking.studioId !== currentPlan.studioId ||
          booking.clientId !== currentPlan.clientId ||
          !expectedIdentities.has(identity) ||
          actualIdentities.has(identity)
        ) {
          invalidBooking = true
        }
        actualIdentities.add(identity)
      }
      const exactReplay =
        !invalidBooking &&
        paymentBookings.length === currentPlan.seats.length &&
        expectedIdentities.size === actualIdentities.size &&
        [...expectedIdentities].every((identity) => actualIdentities.has(identity))
      if (exactReplay) {
        const creditGrant = currentPlan.benefit
          ? await tx.clientCreditGrant.findFirst({
              where: {
                paymentId: payment.id,
                studioId: currentPlan.studioId,
                clientId: currentPlan.clientId,
                kind: currentPlan.benefit.kind,
                title: currentPlan.benefit.title,
              },
              orderBy: [{ grantedAt: "asc" }, { id: "asc" }],
              select: { id: true },
            })
          : null
        if (currentPlan.benefit && !creditGrant) {
          return {
            kind: "PAYMENT_STATE_CONFLICT",
            reason: "BENEFIT_GRANT_MISSING",
          }
        }
        if (currentPlan.renewal && creditGrant) {
          await syncSettlementRenewalPlan({
            tx,
            plan: currentPlan,
            paymentId: payment.id,
            creditGrantId: creditGrant.id,
            booking: paymentBookings[0],
            provider: input.provider,
            locationScopedCreditsEnabled:
              studio.locationScopedCreditsEnabled,
          })
        }
        return {
          kind: "ALREADY_SETTLED",
          booking: paymentBookings[0],
          bookings: paymentBookings,
          creditGrantId: creditGrant?.id || null,
        }
      }
      if (paymentBookings.length > 0) {
        return {
          kind: "PARTIAL_SETTLEMENT_CONFLICT",
          bookingIds: paymentBookings.map((booking) => booking.id),
        }
      }
      if (committedRefunds.length > 0 || rollbackAttempt) {
        if (
          rollbackAttempt &&
          committedRefunds.every((refund) => refund.id === rollbackAttempt.id)
        ) {
          const reservation = await reservePaymentRefundAttempt(tx, {
            paymentId: payment.id,
            amountMinor: rollbackAttempt.amountMinor,
            operationKey: rollbackAttempt.operationKey,
            source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
            reason: rollbackAttempt.reason,
          })
          return {
            kind: "ROLLBACK_RESERVED",
            refundAttemptId: reservation.attempt.id,
            reason: rollbackAttempt.reason || "BOOKING_NOT_SETTLED",
          }
        }
        return { kind: "PAYMENT_STATE_CONFLICT", reason: "REFUND_ALREADY_COMMITTED" }
      }
      if (payment.status === "REFUNDED" || payment.status === "PARTIALLY_REFUNDED") {
        return { kind: "PAYMENT_STATE_CONFLICT", reason: "PAYMENT_ALREADY_REFUNDED" }
      }

      await tx.payment.update({
        where: { id: payment.id },
        data: settlementPaymentUpdate(input.provider, payment.receiptUrl),
      })

      const reserveRollback = async (reason: string): Promise<SettlementTransactionResult> => {
        const reservation = await reservePaymentRefundAttempt(tx, {
          paymentId: payment.id,
          amountMinor: payment.amount,
          operationKey: rollbackOperationKey(payment.id),
          source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
          reason,
        })
        return {
          kind: "ROLLBACK_RESERVED",
          refundAttemptId: reservation.attempt.id,
          reason,
        }
      }

      const plannedExistingSeats = currentPlan.seats.filter(
        (seat) => seat.creditFunding === "EXISTING"
      )
      if (plannedExistingSeats.length > 0) {
        const now = new Date()
        const pinnedGrantIds = Array.from(
          new Set(
            plannedExistingSeats
              .map((seat) => seat.existingCreditGrantId)
              .filter((grantId): grantId is string => Boolean(grantId))
          )
        )
        const pinnedGrants =
          pinnedGrantIds.length > 0
            ? await tx.clientCreditGrant.findMany({
                where: { id: { in: pinnedGrantIds } },
                select: {
                  id: true,
                  paymentId: true,
                  studioId: true,
                  clientId: true,
                  locationId: true,
                  status: true,
                  remainingCredits: true,
                  startsAt: true,
                  expiresAt: true,
                  payment: {
                    select: {
                      amount: true,
                      currency: true,
                      status: true,
                      refunds: {
                        select: { amountMinor: true, currency: true, status: true },
                      },
                    },
                  },
                },
              })
            : []
        const availableByGrantId = new Map<string, number>()
        for (const grant of pinnedGrants) {
          const exactScope =
            grant.paymentId === seedFundingPaymentByGrantId.get(grant.id) &&
            grant.studioId === currentPlan.studioId &&
            grant.clientId === currentPlan.clientId &&
            (!studio.locationScopedCreditsEnabled ||
              grant.locationId === currentPlan.locationId)
          const activeNow =
            grant.status === "ACTIVE" &&
            grant.remainingCredits > 0 &&
            grant.startsAt <= now &&
            (!grant.expiresAt || grant.expiresAt > now)
          const paymentEligible =
            !grant.payment || isCreditPaymentSnapshotEligible(grant.payment)
          if (exactScope && activeNow && paymentEligible) {
            availableByGrantId.set(grant.id, grant.remainingCredits)
          }
        }

        const legacyRequired = plannedExistingSeats.filter(
          (seat) => !seat.existingCreditGrantId
        ).length
        let legacyAvailable = 0
        if (legacyRequired > 0) {
          const grantHistory = await tx.clientCreditGrant.count({
            where: {
              studioId: currentPlan.studioId,
              clientId: currentPlan.clientId,
              ...(studio.locationScopedCreditsEnabled
                ? { locationId: currentPlan.locationId }
                : {}),
            },
          })
          if (grantHistory === 0) {
            if (studio.locationScopedCreditsEnabled) {
              await tx.$queryRaw(
                Prisma.sql`SELECT id FROM "ClientLocationCreditBalance" WHERE "clientId" = ${currentPlan.clientId} AND "locationId" = ${currentPlan.locationId} FOR UPDATE`
              )
              const balance = await tx.clientLocationCreditBalance.findUnique({
                where: {
                  clientId_locationId: {
                    clientId: currentPlan.clientId,
                    locationId: currentPlan.locationId,
                  },
                },
                select: { credits: true },
              })
              legacyAvailable = balance?.credits || 0
            } else {
              const client = await tx.client.findUnique({
                where: { id: currentPlan.clientId },
                select: { credits: true },
              })
              legacyAvailable = client?.credits || 0
            }
          }
        }

        if (
          !hasSufficientPlannedExistingCredits({
            plan: currentPlan,
            availableByGrantId,
            legacyAvailable,
          })
        ) {
          return reserveRollback("EXISTING_CREDIT_UNAVAILABLE")
        }
      }

      const sessions = await tx.classSession.findMany({
        where: { id: { in: classSessionIds }, studioId: currentPlan.studioId },
        include: {
          classType: true,
          teacher: { include: { user: true } },
          location: true,
        },
      })
      if (sessions.length !== classSessionIds.length) return reserveRollback("NOT_FOUND")
      const sessionById = new Map(sessions.map((session) => [session.id, session]))
      if (sessions.some((session) => session.locationId !== currentPlan.locationId)) {
        return { kind: "PAYMENT_STATE_CONFLICT", reason: "CLASS_LOCATION_CHANGED" }
      }
      if (sessions.some((session) => session.startTime < new Date())) {
        return reserveRollback("STARTED")
      }

      for (const classSessionId of classSessionIds) {
        await expireWaitlistHolds(tx, classSessionId)
      }
      const primarySessionId = currentPlan.seats[0].classSessionId
      const validWaitlistClaim = currentPlan.waitlistClaimId
        ? await getValidWaitlistClaim(tx, {
            waitlistId: currentPlan.waitlistClaimId,
            clientId: currentPlan.clientId,
            studioId: currentPlan.studioId,
            classSessionId: primarySessionId,
          })
        : null
      if (currentPlan.waitlistClaimId && !validWaitlistClaim) {
        return reserveRollback("CLAIM_INVALID")
      }

      const existingActiveBooking = await tx.booking.findFirst({
        where: {
          clientId: currentPlan.clientId,
          classSessionId: { in: classSessionIds },
          paymentId: { not: payment.id },
          status: { in: ["CONFIRMED", "PENDING"] },
        },
        select: { id: true },
      })
      if (existingActiveBooking && !validWaitlistClaim && !currentPlan.additionalPlace && (classSessionIds.length > 1 || currentPlan.seats.length === 1)) {
        return reserveRollback("DUPLICATE")
      }
      if (currentPlan.introEligibilityRequired) {
        const introRule = await loadIntroOfferEligibility(tx, currentPlan.studioId)
        const eligible = await isClientIntroEligible(tx, {
          studioId: currentPlan.studioId,
          clientId: currentPlan.clientId,
          rule: introRule,
          excludePaymentId: payment.id,
        })
        if (!eligible) return reserveRollback("INTRO_INELIGIBLE")
      }
      // A special offer paid after its hold ran out still needs room under the offer's limits.
      if (!(await specialOfferUseStillAvailable(tx, payment.id))) {
        return reserveRollback("OFFER_LIMIT_REACHED")
      }

      for (const classSessionId of classSessionIds) {
        const quantity = currentPlan.seats.filter(
          (seat) => seat.classSessionId === classSessionId
        ).length
        const availability = await getClassAvailabilityWithWaitlist(tx, classSessionId, {
          ignoreWaitlistId: validWaitlistClaim?.id || null,
        })
        if (!availability || availability.spotsLeft < quantity) {
          return reserveRollback("FULL")
        }
      }

      if (
        currentPlan.renewal &&
        !isGenericProviderSnapshot(input.provider) &&
        (!input.provider.paymentMethodId || !input.provider.customerId)
      ) {
        return reserveRollback("RENEWAL_PAYMENT_IDENTITY_MISSING")
      }

      const bookingGroupId = currentPlan.seats.length > 1 ? `bg_${payment.id}` : null
      const unitBookingAmount = toMajorCurrencyAmount(
        payment.amount,
        payment.currency
      ) / currentPlan.seats.length
      const bookings: SettledBooking[] = []
      const seatBookings = planSettlementSeatBookings(
        currentPlan,
        currentPlan.additionalPlace
          ? await loadClientPlacesInClass(tx, {
              clientId: currentPlan.clientId,
              classSessionId: primarySessionId,
              excludePaymentId: payment.id,
            })
          : []
      )
      for (const seat of seatBookings) {
        const session = sessionById.get(seat.classSessionId)
        if (!session) throw new Error("Locked class session disappeared")
        const booking = await tx.booking.create({
          data: {
            clientId: currentPlan.clientId,
            classSessionId: seat.classSessionId,
            studioId: currentPlan.studioId,
            status: "CONFIRMED",
            paymentId: payment.id,
            paidAmount: unitBookingAmount,
            cashPaidAmountMinor: seat.cashPaidAmountMinor,
            bookingGroupId,
            seatNumber: seat.seatNumber,
            attendeeName: seat.attendeeName,
            isPrimarySeat: seat.isPrimarySeat,
          },
          include: SETTLEMENT_BOOKING_INCLUDE,
        })
        bookings.push(booking)
      }

      let creditGrantId: string | null = null
      if (currentPlan.benefit) {
        const grantResult = await grantClientCredits(tx, {
          studio,
          studioId: currentPlan.studioId,
          clientId: currentPlan.clientId,
          locationId: currentPlan.locationId,
          amount: currentPlan.benefit.creditsPurchased,
          ledger: {
            reason:
              currentPlan.bookingType === "recurring"
                ? "membership_initial_grant"
                : "pack_purchase",
            source: "stripe",
            bookingId: bookings[0].id,
            paymentId: payment.id,
          },
          grant: {
            kind:
              currentPlan.benefit.kind === "MEMBERSHIP"
                ? ClientCreditGrantKind.MEMBERSHIP
                : ClientCreditGrantKind.PACK,
            title: currentPlan.benefit.title,
            startsAt: new Date(currentPlan.benefit.startsAt),
            expiresAt: currentPlan.benefit.expiresAt
              ? new Date(currentPlan.benefit.expiresAt)
              : null,
            amountPaid: currentPlan.benefit.amountPaidMajor,
            currency: currentPlan.currency,
          },
        })
        creditGrantId = grantResult.grantId
        if (!creditGrantId) throw new Error("Purchased credit grant was not created")
      }

      if (currentPlan.renewal && creditGrantId) {
        await syncSettlementRenewalPlan({
          tx,
          plan: currentPlan,
          paymentId: payment.id,
          creditGrantId,
          booking: bookings[0],
          provider: input.provider,
          locationScopedCreditsEnabled:
            studio.locationScopedCreditsEnabled,
        })
      }

      const creditReason = reasonForCreditSpend(currentPlan)
      const plannedCreditDebits = currentPlan.seats.flatMap((seat, index) => {
        if (seat.creditFunding === "NONE") return []
        return [{
          grantId:
            seat.creditFunding === "PURCHASED"
              ? creditGrantId
              : seat.existingCreditGrantId,
          ledger: {
            reason: creditReason,
            source: seat.creditFunding === "PURCHASED" ? "stripe" : "existing_credit",
            bookingId: bookings[index].id,
            paymentId: payment.id,
          },
        }]
      })
      if (plannedCreditDebits.length > 0) {
        const debit = await decrementClientCredits(tx, {
          studio,
          studioId: currentPlan.studioId,
          clientId: currentPlan.clientId,
          locationId: currentPlan.locationId,
          debits: plannedCreditDebits,
          excludedGrantIds: creditGrantId ? [creditGrantId] : [],
        })
        if (!debit.ok) {
          if (currentPlan.seats.some((seat) => seat.creditFunding === "EXISTING")) {
            throw new ExistingCreditUnavailableAfterPreflightError()
          }
          throw new Error("Unable to apply the planned class credit")
        }
      }

      if (validWaitlistClaim) {
        await tx.waitlist.update({
          where: { id: validWaitlistClaim.id },
          data: { status: "CLAIMED", expiresAt: null },
        })
      }

      await redeemPromotionForPayment(tx, payment.id)
      await redeemSpecialOfferForPayment(tx, payment.id)

      return {
        kind: "BOOKED",
        booking: bookings[0],
        bookings,
        creditGrantId,
      }
      },
      { maxWait: 10_000, timeout: 30_000 }
    )
  } catch (error) {
    if (!(error instanceof ExistingCreditUnavailableAfterPreflightError)) throw error
    transactionResult = await reserveExistingCreditRaceRollback({
      paymentId: input.paymentId,
      provider: input.provider,
      expectedPlanHash: seed.bookingSettlementPlanHash,
      classSessionIds,
      fundingPaymentIds,
    })
  }

  if (transactionResult.kind !== "ROLLBACK_RESERVED") {
    if (
      (transactionResult.kind === "BOOKED" ||
        transactionResult.kind === "ALREADY_SETTLED") &&
      seedPlan.renewal
    ) {
      await resyncClientBookingPlanAutomationsForClient(
        seedPlan.studioId,
        seedPlan.clientId
      ).catch((error) => {
        console.error(
          "[BOOKING] Settlement completed but plan automation resync failed:",
          error
        )
      })
    }
    return transactionResult
  }
  try {
    const refund = await executeReservedPaymentRefund(transactionResult.refundAttemptId)
    return {
      kind: "ROLLBACK",
      refundAttemptId: transactionResult.refundAttemptId,
      reason: transactionResult.reason,
      refundStatus: refund.attempt.status,
    }
  } catch (error) {
    return {
      kind: "ROLLBACK_RETRY_REQUIRED",
      refundAttemptId: transactionResult.refundAttemptId,
      reason: transactionResult.reason,
      error: error instanceof Error ? error.message : "Unknown refund error",
    }
  }
}
