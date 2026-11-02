import { createHash } from "node:crypto"
import { isClientIntroEligible, loadIntroOfferEligibility } from "@/lib/intro-offer-eligibility"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  toMajorCurrencyAmount,
  toMinorCurrencyAmount,
} from "@/lib/currency-minor-units"
import {
  addGiftDays,
  createGiftClaimToken,
  deliverGiftPurchase,
} from "@/lib/gift-credit-purchases"
import {
  grantClientCredits,
  lockClientCreditGrantTransition,
  usesLocationScopedCredits,
} from "@/lib/location-scoped-credits"
import { redeemPromotionForPayment } from "@/lib/promotions"
import { redeemSpecialOfferForPayment, specialOfferUseStillAvailable } from "@/lib/special-offers"
import {
  verifyAndPersistCustomerSavedMethod,
  verifyAndPersistRecurringAuthority,
} from "./provider-booking-finalization"
import { checkoutRequestIsOnePaidPeriod } from "./provider-recurring-checkout"
import {
  markProviderInitialRecurringSetupRequired,
  markProviderRecurringPurchaseOnePaidPeriod,
} from "./provider-initial-recurring-setup"
import { createVerifiedProviderBillingAgreement } from "./provider-recurring-billing-service"
import { normalizePaymentCurrency, type PaymentProviderName } from "./provider-types"

const PROVIDER_CREDIT_PLAN_VERSION = 1 as const
const PROVIDER_RENEWING_CREDIT_PLAN_VERSION = 2 as const
const PROVIDER_RECURRING_MEMBERSHIP_PLAN_VERSION = 3 as const
const MAX_CREDITS = 1_000
const MAX_AMOUNT_MINOR = 100_000_000

type ProviderCreditBookingType = "single" | "intro" | "pack" | "recurring"

type ProviderCreditGiftRecipient = Readonly<{
  firstName: string
  lastName: string
  email: string
  personalMessage: string | null
  claimExpiresAfterDays: number | null
}>

export type ProviderCreditPurchasePlan = Readonly<{
  version:
    | typeof PROVIDER_CREDIT_PLAN_VERSION
    | typeof PROVIDER_RENEWING_CREDIT_PLAN_VERSION
    | typeof PROVIDER_RECURRING_MEMBERSHIP_PLAN_VERSION
  kind: "provider_credit_purchase"
  purchaseKind: "credits_only" | "gift_credits"
  purchaseAttemptId: string
  purchaseStartedAt: string
  studioId: string
  clientId: string
  locationId: string
  locationName: string
  classTypeId: string
  classTypeName: string
  currency: string
  paymentAmountMinor: number
  renewalAmountMinor?: number
  subtotalAmountMinor: number
  discountAmountMinor: number
  bookingType: ProviderCreditBookingType
  offerId: string
  offerLabel: string
  creditsPurchased: number
  packExpiresAfterDays: number | null
  autoRenew?: true
  recurringInterval?: "week" | "month"
  recurringIntervalCount?: number
  currentIntervalEnd?: string
  promotionRedemptionId: string | null
  giftRecipient: ProviderCreditGiftRecipient | null
}>

export type ProviderCreditFinalizationResult =
  | Readonly<{
      kind: "creditPurchase"
      paymentId: string
      creditsPurchased: number
      locationName: string
      offerLabel: string
      balanceAfter: number
      replay: boolean
    }>
  | Readonly<{
      kind: "giftPurchase"
      paymentId: string
      creditsPurchased: number
      locationName: string
      offerLabel: string
      recipientEmail: string
      giftPurchaseId: string
      delivered: boolean
      replay: boolean
    }>

export class ProviderCreditFinalizationError extends Error {
  constructor(
    readonly code:
      | "CHECKOUT_NOT_FOUND"
      | "CHECKOUT_NOT_SUCCEEDED"
      | "CHECKOUT_IDENTITY_MISMATCH"
      | "SETTLEMENT_PLAN_INVALID"
      | "REFUND_CONFLICT"
      | "ENTITLEMENT_REPLAY_MISMATCH",
    message: string
  ) {
    super(message)
    this.name = "ProviderCreditFinalizationError"
  }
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

export function hashProviderCreditPurchasePlan(plan: ProviderCreditPurchasePlan) {
  return createHash("sha256").update(canonicalJson(plan)).digest("hex")
}

function requiredString(value: unknown, field: string, maximum = 500) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > maximum ||
    /[\0]/.test(value)
  ) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      `${field} is invalid`
    )
  }
  return value.trim()
}

function requiredPositiveInteger(value: unknown, field: string, maximum: number) {
  if (!Number.isSafeInteger(value) || Number(value) <= 0 || Number(value) > maximum) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      `${field} is invalid`
    )
  }
  return Number(value)
}

function requiredNonNegativeInteger(value: unknown, field: string, maximum: number) {
  if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > maximum) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      `${field} is invalid`
    )
  }
  return Number(value)
}

function optionalPositiveInteger(value: unknown, field: string, maximum: number) {
  if (value === null) return null
  return requiredPositiveInteger(value, field, maximum)
}

function requiredIsoDate(value: unknown, field: string) {
  const normalized = requiredString(value, field, 100)
  const parsed = new Date(normalized)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== normalized) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      `${field} is invalid`
    )
  }
  return normalized
}

function exactKeys(record: Record<string, unknown>, expected: readonly string[], field: string) {
  const actual = Object.keys(record).sort()
  const wanted = [...expected].sort()
  if (canonicalJson(actual) !== canonicalJson(wanted)) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      `${field} contains missing or unknown fields`
    )
  }
}

const PLAN_V1_KEYS = [
  "version",
  "kind",
  "purchaseKind",
  "purchaseAttemptId",
  "purchaseStartedAt",
  "studioId",
  "clientId",
  "locationId",
  "locationName",
  "classTypeId",
  "classTypeName",
  "currency",
  "paymentAmountMinor",
  "subtotalAmountMinor",
  "discountAmountMinor",
  "bookingType",
  "offerId",
  "offerLabel",
  "creditsPurchased",
  "packExpiresAfterDays",
  "promotionRedemptionId",
  "giftRecipient",
] as const

const PLAN_V2_KEYS = [
  ...PLAN_V1_KEYS,
  "autoRenew",
  "renewalAmountMinor",
] as const

const PLAN_V3_KEYS = [
  ...PLAN_V2_KEYS,
  "recurringInterval",
  "recurringIntervalCount",
  "currentIntervalEnd",
] as const

const GIFT_KEYS = [
  "firstName",
  "lastName",
  "email",
  "personalMessage",
  "claimExpiresAfterDays",
] as const

export function parseProviderCreditPurchasePlan(value: unknown): ProviderCreditPurchasePlan {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      "Credit settlement plan is missing"
    )
  }
  const record = value as Record<string, unknown>
  const isRenewingPlan = record.version === PROVIDER_RENEWING_CREDIT_PLAN_VERSION
  const isMembershipPlan =
    record.version === PROVIDER_RECURRING_MEMBERSHIP_PLAN_VERSION
  const isRecurringPlan = isRenewingPlan || isMembershipPlan
  exactKeys(
    record,
    isMembershipPlan
      ? PLAN_V3_KEYS
      : isRenewingPlan
        ? PLAN_V2_KEYS
        : PLAN_V1_KEYS,
    "Credit settlement plan"
  )
  if (
    (record.version !== PROVIDER_CREDIT_PLAN_VERSION && !isRecurringPlan) ||
    record.kind !== "provider_credit_purchase"
  ) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      "Credit settlement plan version is unsupported"
    )
  }
  if (record.purchaseKind !== "credits_only" && record.purchaseKind !== "gift_credits") {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      "Credit purchase kind is invalid"
    )
  }
  const purchaseAttemptId = requiredString(record.purchaseAttemptId, "purchaseAttemptId", 100)
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(purchaseAttemptId)) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      "purchaseAttemptId is invalid"
    )
  }
  const purchaseStartedAt = requiredString(record.purchaseStartedAt, "purchaseStartedAt", 100)
  const parsedStart = new Date(purchaseStartedAt)
  if (Number.isNaN(parsedStart.getTime()) || parsedStart.toISOString() !== purchaseStartedAt) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      "purchaseStartedAt is invalid"
    )
  }
  if (
    record.bookingType !== "single" &&
    record.bookingType !== "intro" &&
    record.bookingType !== "pack" &&
    record.bookingType !== "recurring"
  ) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      "bookingType is invalid"
    )
  }
  const paymentAmountMinor = requiredPositiveInteger(
    record.paymentAmountMinor,
    "paymentAmountMinor",
    MAX_AMOUNT_MINOR
  )
  const subtotalAmountMinor = requiredPositiveInteger(
    record.subtotalAmountMinor,
    "subtotalAmountMinor",
    MAX_AMOUNT_MINOR
  )
  const discountAmountMinor = requiredNonNegativeInteger(
    record.discountAmountMinor,
    "discountAmountMinor",
    MAX_AMOUNT_MINOR
  )
  if (subtotalAmountMinor - discountAmountMinor !== paymentAmountMinor) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      "Credit purchase totals do not reconcile"
    )
  }
  const renewalAmountMinor = isRecurringPlan
    ? requiredPositiveInteger(
        record.renewalAmountMinor,
        "renewalAmountMinor",
        MAX_AMOUNT_MINOR
      )
    : null
  if (
    renewalAmountMinor !== null &&
    renewalAmountMinor < paymentAmountMinor
  ) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      "The renewal price cannot be less than its initial payment"
    )
  }

  let giftRecipient: ProviderCreditGiftRecipient | null = null
  if (record.giftRecipient !== null) {
    if (!record.giftRecipient || typeof record.giftRecipient !== "object" || Array.isArray(record.giftRecipient)) {
      throw new ProviderCreditFinalizationError(
        "SETTLEMENT_PLAN_INVALID",
        "giftRecipient is invalid"
      )
    }
    const gift = record.giftRecipient as Record<string, unknown>
    exactKeys(gift, GIFT_KEYS, "giftRecipient")
    const email = requiredString(gift.email, "giftRecipient.email", 320).toLowerCase()
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      throw new ProviderCreditFinalizationError(
        "SETTLEMENT_PLAN_INVALID",
        "giftRecipient.email is invalid"
      )
    }
    giftRecipient = {
      firstName: requiredString(gift.firstName, "giftRecipient.firstName", 100),
      lastName: requiredString(gift.lastName, "giftRecipient.lastName", 100),
      email,
      personalMessage:
        gift.personalMessage === null
          ? null
          : requiredString(gift.personalMessage, "giftRecipient.personalMessage", 2_000),
      claimExpiresAfterDays: optionalPositiveInteger(
        gift.claimExpiresAfterDays,
        "giftRecipient.claimExpiresAfterDays",
        3_650
      ),
    }
  }
  if ((record.purchaseKind === "gift_credits") !== Boolean(giftRecipient)) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      "Gift recipient does not match purchase kind"
    )
  }
  if (
    isRecurringPlan &&
    (record.autoRenew !== true ||
      record.purchaseKind !== "credits_only" ||
      (isMembershipPlan
        ? record.bookingType !== "recurring"
        : record.bookingType !== "pack") ||
      Boolean(giftRecipient))
  ) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      "Only a customer-owned class pack or membership can establish auto-renew"
    )
  }
  const recurringInterval = isMembershipPlan
    ? record.recurringInterval === "week" || record.recurringInterval === "month"
      ? record.recurringInterval
      : (() => {
          throw new ProviderCreditFinalizationError(
            "SETTLEMENT_PLAN_INVALID",
            "recurringInterval is invalid"
          )
        })()
    : undefined
  const recurringIntervalCount = isMembershipPlan
    ? requiredPositiveInteger(
        record.recurringIntervalCount,
        "recurringIntervalCount",
        120
      )
    : undefined
  const currentIntervalEnd = isMembershipPlan
    ? requiredIsoDate(record.currentIntervalEnd, "currentIntervalEnd")
    : undefined
  if (
    isMembershipPlan &&
    new Date(currentIntervalEnd!).getTime() <= parsedStart.getTime()
  ) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      "Membership interval must end after it starts"
    )
  }
  if (isMembershipPlan && record.packExpiresAfterDays !== null) {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      "A membership cannot use class-pack expiry"
    )
  }
  if (record.promotionRedemptionId !== null && typeof record.promotionRedemptionId !== "string") {
    throw new ProviderCreditFinalizationError(
      "SETTLEMENT_PLAN_INVALID",
      "promotionRedemptionId is invalid"
    )
  }

  return {
    version: isMembershipPlan ? 3 : isRenewingPlan ? 2 : 1,
    kind: "provider_credit_purchase",
    purchaseKind: record.purchaseKind,
    purchaseAttemptId,
    purchaseStartedAt,
    studioId: requiredString(record.studioId, "studioId"),
    clientId: requiredString(record.clientId, "clientId"),
    locationId: requiredString(record.locationId, "locationId"),
    locationName: requiredString(record.locationName, "locationName"),
    classTypeId: requiredString(record.classTypeId, "classTypeId"),
    classTypeName: requiredString(record.classTypeName, "classTypeName"),
    currency: normalizePaymentCurrency(requiredString(record.currency, "currency", 3)),
    paymentAmountMinor,
    subtotalAmountMinor,
    discountAmountMinor,
    bookingType: record.bookingType,
    offerId: requiredString(record.offerId, "offerId"),
    offerLabel: requiredString(record.offerLabel, "offerLabel"),
    creditsPurchased: requiredPositiveInteger(record.creditsPurchased, "creditsPurchased", MAX_CREDITS),
    packExpiresAfterDays: optionalPositiveInteger(
      record.packExpiresAfterDays,
      "packExpiresAfterDays",
      3_650
    ),
    ...(isRecurringPlan
      ? {
          autoRenew: true as const,
          renewalAmountMinor: renewalAmountMinor!,
          ...(isMembershipPlan
            ? {
                recurringInterval: recurringInterval!,
                recurringIntervalCount: recurringIntervalCount!,
                currentIntervalEnd: currentIntervalEnd!,
              }
            : {}),
        }
      : {}),
    promotionRedemptionId:
      typeof record.promotionRedemptionId === "string"
        ? requiredString(record.promotionRedemptionId, "promotionRedemptionId")
        : null,
    giftRecipient,
  }
}

export function buildProviderCreditPurchasePlan(
  input: Omit<ProviderCreditPurchasePlan, "version" | "kind">
) {
  const autoRenew = input.autoRenew === true
  const isMembership = input.bookingType === "recurring"
  const {
    autoRenew: requestedAutoRenew,
    renewalAmountMinor,
    recurringInterval,
    recurringIntervalCount,
    currentIntervalEnd,
    ...rest
  } = input
  return parseProviderCreditPurchasePlan({
    version: isMembership
      ? PROVIDER_RECURRING_MEMBERSHIP_PLAN_VERSION
      : autoRenew
        ? PROVIDER_RENEWING_CREDIT_PLAN_VERSION
        : PROVIDER_CREDIT_PLAN_VERSION,
    kind: "provider_credit_purchase",
    ...rest,
    ...(autoRenew
      ? {
          autoRenew: requestedAutoRenew,
          renewalAmountMinor,
          ...(isMembership
            ? {
                recurringInterval,
                recurringIntervalCount,
                currentIntervalEnd,
              }
            : {}),
        }
      : {}),
  })
}

export function providerCreditPurchaseAutoRenews(
  plan: ProviderCreditPurchasePlan
) {
  return (
    (plan.version === PROVIDER_RENEWING_CREDIT_PLAN_VERSION ||
      plan.version === PROVIDER_RECURRING_MEMBERSHIP_PLAN_VERSION) &&
    plan.autoRenew === true
  )
}

function jsonString(value: Prisma.JsonValue | null, key: string) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const item = value[key]
  return typeof item === "string" ? item : null
}

function jsonRecord(value: Prisma.JsonValue | null | undefined) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function expectedExpiry(plan: ProviderCreditPurchasePlan) {
  if (plan.bookingType === "recurring" && plan.currentIntervalEnd) {
    return new Date(plan.currentIntervalEnd)
  }
  if (!plan.packExpiresAfterDays) return null
  return addGiftDays(new Date(plan.purchaseStartedAt), plan.packExpiresAfterDays)
}

function providerCreditRenewalAmountMinor(
  plan: ProviderCreditPurchasePlan
) {
  if (
    providerCreditPurchaseAutoRenews(plan) &&
    Number.isSafeInteger(plan.renewalAmountMinor) &&
    Number(plan.renewalAmountMinor) > 0
  ) {
    return Number(plan.renewalAmountMinor)
  }
  return plan.paymentAmountMinor
}

function exactCreditReplay(input: {
  paymentId: string
  plan: ProviderCreditPurchasePlan
  planHash: string
  provider: PaymentProviderName
  providerAccountId: string
  grant: {
    id: string
    kind: string
    title: string
    totalCredits: number
    startsAt: Date
    expiresAt: Date | null
    amountPaid: number | null
    currency: string | null
    source: string | null
    metadata: Prisma.JsonValue | null
    studioId: string
    clientId: string
    locationId: string | null
    paymentId: string | null
    clientBookingPlanId: string | null
  }
  ledger: {
    delta: number
    reason: string
    source: string | null
    metadata: Prisma.JsonValue | null
    studioId: string
    clientId: string
    locationId: string | null
    paymentId: string | null
    bookingId: string | null
    clientBookingPlanId: string | null
    clientCreditGrantId: string | null
    balanceAfter: number
  }
}) {
  const { plan, grant, ledger } = input
  const expiry = expectedExpiry(plan)
  const renewablePlanLink = providerCreditPurchaseAutoRenews(plan)
    ? Boolean(
        grant.clientBookingPlanId &&
          ledger.clientBookingPlanId === grant.clientBookingPlanId
      )
    : grant.clientBookingPlanId === null && ledger.clientBookingPlanId === null
  return (
    grant.kind ===
      (plan.bookingType === "recurring"
        ? ClientCreditGrantKind.MEMBERSHIP
        : ClientCreditGrantKind.PACK) &&
    grant.title === plan.offerLabel &&
    grant.totalCredits === plan.creditsPurchased &&
    grant.startsAt.toISOString() === plan.purchaseStartedAt &&
    (grant.expiresAt?.toISOString() || null) === (expiry?.toISOString() || null) &&
    grant.amountPaid !== null &&
    toMinorCurrencyAmount(grant.amountPaid, grant.currency || plan.currency) ===
      plan.paymentAmountMinor &&
    normalizePaymentCurrency(grant.currency || "") === plan.currency &&
    grant.source === "provider_checkout" &&
    grant.studioId === plan.studioId &&
    grant.clientId === plan.clientId &&
    grant.locationId === plan.locationId &&
    grant.paymentId === input.paymentId &&
    renewablePlanLink &&
    jsonString(grant.metadata, "providerCreditSettlementPlanHash") === input.planHash &&
    jsonString(grant.metadata, "providerAccountId") === input.providerAccountId &&
    jsonString(grant.metadata, "provider") === input.provider &&
    ledger.delta === plan.creditsPurchased &&
    ledger.reason ===
      (plan.bookingType === "recurring"
        ? "membership_initial_grant"
        : "credit_purchase") &&
    ledger.source === "provider_checkout" &&
    ledger.studioId === plan.studioId &&
    ledger.clientId === plan.clientId &&
    ledger.locationId === plan.locationId &&
    ledger.paymentId === input.paymentId &&
    ledger.bookingId === null &&
    ledger.clientCreditGrantId === grant.id &&
    jsonString(ledger.metadata, "providerCreditSettlementPlanHash") === input.planHash &&
    jsonString(ledger.metadata, "providerAccountId") === input.providerAccountId &&
    jsonString(ledger.metadata, "provider") === input.provider
  )
}

function assertOperationPaymentIdentity(input: {
  operationId: string
  operationStatus: string
  operationType: string
  operationProviderAccountId: string
  operationProvider: PaymentProviderName
  operationProviderResourceId: string | null
  payment: {
    id: string
    studioId: string
    clientId: string
    amount: number
    amountMinor: number | null
    currency: string
    status: string
    origin: string
    locationId: string | null
    provider: PaymentProviderName | null
    providerAccountId: string | null
    providerTransactionId: string | null
    bookingSettlementPlanHash: string | null
  }
  plan: ProviderCreditPurchasePlan
  planHash: string
}) {
  const amountMinor = input.payment.amountMinor ?? input.payment.amount
  if (
    input.operationStatus !== "SUCCEEDED" ||
    input.operationType !== "CREATE_PAYMENT" ||
    !input.operationProviderResourceId ||
    input.payment.status !== "SUCCEEDED" ||
    input.payment.origin !==
      (input.plan.purchaseKind === "gift_credits" ? "GIFT" : "CREDIT_PURCHASE") ||
    !input.payment.provider ||
    input.payment.provider !== input.operationProvider ||
    !input.payment.providerAccountId ||
    input.operationProviderAccountId !== input.payment.providerAccountId ||
    input.payment.providerTransactionId !== input.operationProviderResourceId ||
    input.payment.studioId !== input.plan.studioId ||
    input.payment.clientId !== input.plan.clientId ||
    input.payment.locationId !== input.plan.locationId ||
    amountMinor !== input.plan.paymentAmountMinor ||
    normalizePaymentCurrency(input.payment.currency) !== input.plan.currency ||
    input.payment.bookingSettlementPlanHash !== input.planHash
  ) {
    throw new ProviderCreditFinalizationError(
      "CHECKOUT_IDENTITY_MISMATCH",
      "The succeeded provider payment does not exactly match this credit purchase"
    )
  }
}

async function linkProviderNeutralPackPlan(input: {
  tx: Prisma.TransactionClient
  plan: ProviderCreditPurchasePlan
  planHash: string
  paymentId: string
  grantId: string
  provider: PaymentProviderName
  providerAccountId: string
  locationScoped: boolean
}) {
  if (!providerCreditPurchaseAutoRenews(input.plan)) return null
  const { tx, plan } = input
  await lockClientCreditGrantTransition(tx, {
    studioId: plan.studioId,
    clientId: plan.clientId,
    locationId: plan.locationId,
    locationScoped: input.locationScoped,
  })

  const exactPlans = await tx.clientBookingPlan.findMany({
    where: {
      studioId: plan.studioId,
      clientId: plan.clientId,
      kind: "PACK",
      metadata: {
        path: ["initialPaymentId"],
        equals: input.paymentId,
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  })
  if (exactPlans.length > 1) {
    throw new ProviderCreditFinalizationError(
      "ENTITLEMENT_REPLAY_MISMATCH",
      "This payment is linked to more than one renewable pack"
    )
  }
  const existing = exactPlans[0]
  const metadata = existing ? jsonRecord(existing.metadata) : null
  const identity = jsonRecord(
    metadata?.providerCreditRenewalIdentity as Prisma.JsonValue | null
  )
  if (
    existing &&
    (metadata?.initialPaymentId !== input.paymentId ||
      metadata.provider !== input.provider ||
      metadata.providerAccountId !== input.providerAccountId ||
      metadata.offerId !== plan.offerId ||
      metadata.providerCreditSettlementPlanHash !== input.planHash ||
      identity.version !== 1 ||
      identity.purchaseAttemptId !== plan.purchaseAttemptId ||
      identity.offerId !== plan.offerId ||
      identity.locationId !== plan.locationId ||
      identity.renewalAmountMinor !== providerCreditRenewalAmountMinor(plan) ||
      identity.currency !== plan.currency ||
      existing.stripeProcessor !== "PROVIDER_NEUTRAL" ||
      existing.locationId !== plan.locationId ||
      existing.classTypeName !== plan.classTypeName ||
      existing.creditsPerRenewal !== plan.creditsPurchased ||
      !existing.pricePerCycle ||
      toMinorCurrencyAmount(existing.pricePerCycle, existing.currency) !==
        providerCreditRenewalAmountMinor(plan) ||
      normalizePaymentCurrency(existing.currency) !== plan.currency)
  ) {
    throw new ProviderCreditFinalizationError(
      "ENTITLEMENT_REPLAY_MISMATCH",
      "Existing renewable pack does not match this payment"
    )
  }

  let ownsScope = identity?.intentOwner === true
  if (!existing) {
    const scopeOwners = await tx.clientBookingPlan.findMany({
      where: {
        studioId: plan.studioId,
        clientId: plan.clientId,
        kind: "PACK",
        ...(input.locationScoped ? { locationId: plan.locationId } : {}),
        status: {
          in: [
            "active",
            "pending_payment",
            "billing",
            "payment_method_required",
            "authentication_required",
            "manual_review",
            "paused",
          ],
        },
        OR: [
          { autoRenew: true },
          { source: "provider_neutral_setup" },
          {
            providerBillingAgreements: {
              some: {
                status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] },
              },
            },
          },
          {
            metadata: {
              path: ["providerCreditRenewalIdentity", "intentOwner"],
              equals: true,
            },
          },
        ],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 2,
      select: { id: true },
    })
    ownsScope = scopeOwners.length === 0
  }

  const bookingPlan =
    existing ||
    (await tx.clientBookingPlan.create({
      data: {
        studioId: plan.studioId,
        clientId: plan.clientId,
        kind: "PACK",
        status: ownsScope ? "pending_payment" : "manual_review",
        title: plan.offerLabel,
        description: `Adds ${plan.creditsPurchased} credits whenever the pack is refilled.`,
        autoRenew: false,
        creditsPerRenewal: plan.creditsPurchased,
        creditsPerInterval: null,
        creditsUsedInInterval: 0,
        pricePerCycle: toMajorCurrencyAmount(
          providerCreditRenewalAmountMinor(plan),
          plan.currency
        ),
        currency: plan.currency,
        nextChargeAt: null,
        locationId: plan.locationId,
        classTypeName: plan.classTypeName,
        teacherName: "Any teacher",
        locationName: plan.locationName,
        source: ownsScope
          ? "provider_neutral_setup"
          : "provider_neutral_review",
        stripeSubscriptionId: null,
        stripePaymentMethodId: null,
        stripeConnectedAccountId: null,
        stripeCustomerId: null,
        stripeProcessor: "PROVIDER_NEUTRAL",
        lastRenewedAt: new Date(plan.purchaseStartedAt),
        metadata: {
          version: 1,
          billingOwner: "PROVIDER_NEUTRAL",
          provider: input.provider,
          providerAccountId: input.providerAccountId,
          initialPaymentId: input.paymentId,
          offerId: plan.offerId,
          providerCreditSettlementPlanHash: input.planHash,
          expiresAfterDays: plan.packExpiresAfterDays,
          providerCreditRenewalIdentity: {
            version: 1,
            intentOwner: ownsScope,
            activationState: ownsScope
              ? "PENDING_AUTHORITY"
              : "BLOCKED_DUPLICATE_SCOPE",
            purchaseAttemptId: plan.purchaseAttemptId,
            offerId: plan.offerId,
            locationId: plan.locationId,
            renewalAmountMinor: providerCreditRenewalAmountMinor(plan),
            currency: plan.currency,
          },
        },
      },
    }))
  const linkedGrant = await tx.clientCreditGrant.updateMany({
    where: {
      id: input.grantId,
      paymentId: input.paymentId,
      studioId: plan.studioId,
      clientId: plan.clientId,
      OR: [
        { clientBookingPlanId: null },
        { clientBookingPlanId: bookingPlan.id },
      ],
    },
    data: { clientBookingPlanId: bookingPlan.id },
  })
  const linkedLedger = await tx.clientCreditLedger.updateMany({
    where: {
      paymentId: input.paymentId,
      studioId: plan.studioId,
      clientId: plan.clientId,
      clientCreditGrantId: input.grantId,
      delta: plan.creditsPurchased,
      OR: [
        { clientBookingPlanId: null },
        { clientBookingPlanId: bookingPlan.id },
      ],
    },
    data: { clientBookingPlanId: bookingPlan.id },
  })
  if (linkedGrant.count !== 1 || linkedLedger.count !== 1) {
    throw new ProviderCreditFinalizationError(
      "ENTITLEMENT_REPLAY_MISMATCH",
      "Renewable pack could not be linked to its exact credit entitlement"
    )
  }
  return {
    planId: bookingPlan.id,
    activationEligible:
      ownsScope && bookingPlan.status === "pending_payment",
  }
}

async function linkProviderNeutralMembershipPlan(input: {
  tx: Prisma.TransactionClient
  plan: ProviderCreditPurchasePlan
  planHash: string
  paymentId: string
  grantId: string
  provider: PaymentProviderName
  providerAccountId: string
  locationScoped: boolean
}) {
  const { tx, plan } = input
  if (
    plan.bookingType !== "recurring" ||
    !providerCreditPurchaseAutoRenews(plan) ||
    !plan.recurringInterval ||
    !plan.recurringIntervalCount ||
    !plan.currentIntervalEnd
  ) {
    return null
  }

  await lockClientCreditGrantTransition(tx, {
    studioId: plan.studioId,
    clientId: plan.clientId,
    locationId: plan.locationId,
    locationScoped: input.locationScoped,
  })

  const exactPlans = await tx.clientBookingPlan.findMany({
    where: {
      studioId: plan.studioId,
      clientId: plan.clientId,
      kind: "MEMBERSHIP",
      metadata: {
        path: ["initialPaymentId"],
        equals: input.paymentId,
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  })
  if (exactPlans.length > 1) {
    throw new ProviderCreditFinalizationError(
      "ENTITLEMENT_REPLAY_MISMATCH",
      "This payment is linked to more than one membership"
    )
  }

  const existing = exactPlans[0]
  const metadata = existing ? jsonRecord(existing.metadata) : null
  const identity = jsonRecord(
    metadata?.providerCreditRenewalIdentity as Prisma.JsonValue | null
  )
  if (
    existing &&
    (metadata?.initialPaymentId !== input.paymentId ||
      metadata.provider !== input.provider ||
      metadata.providerAccountId !== input.providerAccountId ||
      metadata.offerId !== plan.offerId ||
      metadata.providerCreditSettlementPlanHash !== input.planHash ||
      identity.version !== 1 ||
      identity.purchaseAttemptId !== plan.purchaseAttemptId ||
      identity.offerId !== plan.offerId ||
      identity.locationId !== plan.locationId ||
      identity.renewalAmountMinor !== providerCreditRenewalAmountMinor(plan) ||
      identity.currency !== plan.currency ||
      existing.kind !== "MEMBERSHIP" ||
      existing.stripeProcessor !== "PROVIDER_NEUTRAL" ||
      existing.locationId !== plan.locationId ||
      existing.classTypeName !== plan.classTypeName ||
      existing.creditsPerInterval !== plan.creditsPurchased ||
      existing.billingInterval !== plan.recurringInterval ||
      existing.billingIntervalCount !== plan.recurringIntervalCount ||
      existing.currentIntervalStart?.toISOString() !== plan.purchaseStartedAt ||
      existing.currentIntervalEnd?.toISOString() !== plan.currentIntervalEnd ||
      !existing.pricePerCycle ||
      toMinorCurrencyAmount(existing.pricePerCycle, existing.currency) !==
        providerCreditRenewalAmountMinor(plan) ||
      normalizePaymentCurrency(existing.currency) !== plan.currency)
  ) {
    throw new ProviderCreditFinalizationError(
      "ENTITLEMENT_REPLAY_MISMATCH",
      "Existing membership does not match this payment"
    )
  }

  let ownsScope = identity?.intentOwner === true
  if (!existing) {
    const scopeOwners = await tx.clientBookingPlan.findMany({
      where: {
        studioId: plan.studioId,
        clientId: plan.clientId,
        kind: "MEMBERSHIP",
        title: plan.offerLabel,
        locationId: plan.locationId,
        status: {
          in: [
            "active",
            "pending_payment",
            "billing",
            "payment_method_required",
            "authentication_required",
            "manual_review",
            "paused",
            "ending",
          ],
        },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 2,
      select: { id: true },
    })
    ownsScope = scopeOwners.length === 0
  }

  const bookingPlan =
    existing ||
    (await tx.clientBookingPlan.create({
      data: {
        studioId: plan.studioId,
        clientId: plan.clientId,
        kind: "MEMBERSHIP",
        status: ownsScope ? "pending_payment" : "manual_review",
        title: plan.offerLabel,
        description: `${plan.creditsPurchased} class credit${
          plan.creditsPurchased === 1 ? "" : "s"
        } per billing period.`,
        startDate: new Date(plan.purchaseStartedAt),
        autoRenew: false,
        creditsPerRenewal: null,
        creditsPerInterval: plan.creditsPurchased,
        creditsUsedInInterval: 0,
        pricePerCycle: toMajorCurrencyAmount(
          providerCreditRenewalAmountMinor(plan),
          plan.currency
        ),
        currency: plan.currency,
        billingInterval: plan.recurringInterval,
        billingIntervalCount: plan.recurringIntervalCount,
        currentIntervalStart: new Date(plan.purchaseStartedAt),
        currentIntervalEnd: new Date(plan.currentIntervalEnd),
        nextChargeAt: new Date(plan.currentIntervalEnd),
        locationId: plan.locationId,
        classTypeName: plan.classTypeName,
        teacherName: "Any teacher",
        locationName: plan.locationName,
        source: ownsScope
          ? "provider_neutral_setup"
          : "provider_neutral_review",
        stripeSubscriptionId: null,
        stripePaymentMethodId: null,
        stripeConnectedAccountId: null,
        stripeCustomerId: null,
        stripeProcessor: "PROVIDER_NEUTRAL",
        lastRenewedAt: new Date(plan.purchaseStartedAt),
        metadata: {
          version: 1,
          billingOwner: "PROVIDER_NEUTRAL",
          provider: input.provider,
          providerAccountId: input.providerAccountId,
          initialPaymentId: input.paymentId,
          offerId: plan.offerId,
          providerCreditSettlementPlanHash: input.planHash,
          providerCreditRenewalIdentity: {
            version: 1,
            intentOwner: ownsScope,
            activationState: ownsScope
              ? "PENDING_AUTHORITY"
              : "BLOCKED_DUPLICATE_SCOPE",
            purchaseAttemptId: plan.purchaseAttemptId,
            offerId: plan.offerId,
            locationId: plan.locationId,
            renewalAmountMinor: providerCreditRenewalAmountMinor(plan),
            currency: plan.currency,
          },
        },
      },
    }))

  const linkedGrant = await tx.clientCreditGrant.updateMany({
    where: {
      id: input.grantId,
      paymentId: input.paymentId,
      studioId: plan.studioId,
      clientId: plan.clientId,
      OR: [
        { clientBookingPlanId: null },
        { clientBookingPlanId: bookingPlan.id },
      ],
    },
    data: { clientBookingPlanId: bookingPlan.id },
  })
  const linkedLedger = await tx.clientCreditLedger.updateMany({
    where: {
      paymentId: input.paymentId,
      studioId: plan.studioId,
      clientId: plan.clientId,
      clientCreditGrantId: input.grantId,
      delta: plan.creditsPurchased,
      OR: [
        { clientBookingPlanId: null },
        { clientBookingPlanId: bookingPlan.id },
      ],
    },
    data: { clientBookingPlanId: bookingPlan.id },
  })
  if (linkedGrant.count !== 1 || linkedLedger.count !== 1) {
    throw new ProviderCreditFinalizationError(
      "ENTITLEMENT_REPLAY_MISMATCH",
      "Membership could not be linked to its exact credit entitlement"
    )
  }
  return {
    planId: bookingPlan.id,
    activationEligible:
      ownsScope && bookingPlan.status === "pending_payment",
  }
}

async function linkProviderNeutralCreditPlan(
  input: Parameters<typeof linkProviderNeutralPackPlan>[0]
) {
  return input.plan.bookingType === "recurring"
    ? linkProviderNeutralMembershipPlan(input)
    : linkProviderNeutralPackPlan(input)
}

const PROVIDER_PACK_ACTIVATION_REVIEW_MESSAGE =
  "Your paid class-pack credits are available, but automatic refill could not be activated. The studio must review the payment method before future charges."
const PROVIDER_PACK_RECURRING_SETUP_MESSAGE =
  "Your paid class-pack credits are available. Automatic refill is off until you finish secure payment-method setup in your account."
const PROVIDER_MEMBERSHIP_ACTIVATION_REVIEW_MESSAGE =
  "Your paid membership credits are available, but automatic renewal could not be activated. The studio must review the payment method before future charges."
const PROVIDER_MEMBERSHIP_RECURRING_SETUP_MESSAGE =
  "Your paid membership credits are available. Automatic renewal is off until you finish secure payment-method setup in your account."

async function markProviderCreditPlanActivationReview(input: {
  planId: string
  paymentId: string
  planKind: "PACK" | "MEMBERSHIP"
  reviewReason: "AUTHORITY_UNAVAILABLE" | "AGREEMENT_ACTIVATION_FAILED"
}) {
  await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} FOR UPDATE`
    )
    const bookingPlan = await tx.clientBookingPlan.findFirst({
      where: {
        id: input.planId,
        kind: input.planKind,
        status: "pending_payment",
        autoRenew: false,
        stripeProcessor: "PROVIDER_NEUTRAL",
        source: "provider_neutral_setup",
        metadata: {
          path: ["initialPaymentId"],
          equals: input.paymentId,
        },
      },
      select: { id: true, metadata: true },
    })
    if (!bookingPlan) return

    const metadata = jsonRecord(bookingPlan.metadata)
    const identity = jsonRecord(
      metadata.providerCreditRenewalIdentity as Prisma.JsonValue | null
    )
    await tx.clientBookingPlan.updateMany({
      where: {
        id: bookingPlan.id,
        status: "pending_payment",
        autoRenew: false,
        source: "provider_neutral_setup",
      },
      data: {
        status: "manual_review",
        autoRenew: false,
        nextChargeAt: null,
        source: "provider_neutral_review",
        billingFailureMessage:
          input.planKind === "MEMBERSHIP"
            ? PROVIDER_MEMBERSHIP_ACTIVATION_REVIEW_MESSAGE
            : PROVIDER_PACK_ACTIVATION_REVIEW_MESSAGE,
        failedBillingAt: new Date(),
        metadata: {
          ...metadata,
          providerCreditRenewalIdentity: {
            ...identity,
            intentOwner: true,
            activationState: "AUTHORITY_REVIEW_REQUIRED",
            reviewReason: input.reviewReason,
            reviewedAt: new Date().toISOString(),
          },
        },
      },
    })
  })
}

export async function finalizeGenericCreditCheckout(
  operationId: string
): Promise<ProviderCreditFinalizationResult> {
  const seed = await db.paymentOperation.findUnique({
    where: { id: operationId },
    include: {
      providerAccount: {
        select: { id: true, provider: true, studioId: true },
      },
      payment: true,
    },
  })
  if (!seed?.payment) {
    throw new ProviderCreditFinalizationError("CHECKOUT_NOT_FOUND", "Checkout not found")
  }
  if (seed.status !== "SUCCEEDED") {
    throw new ProviderCreditFinalizationError(
      "CHECKOUT_NOT_SUCCEEDED",
      "Credits cannot be issued until the provider confirms payment"
    )
  }
  const plan = parseProviderCreditPurchasePlan(seed.payment.bookingSettlementPlan)
  const planHash = hashProviderCreditPurchasePlan(plan)
  assertOperationPaymentIdentity({
    operationId,
    operationStatus: seed.status,
    operationType: seed.type,
    operationProviderAccountId: seed.providerAccountId,
    operationProvider: seed.providerAccount.provider,
    operationProviderResourceId: seed.providerResourceId,
    payment: seed.payment,
    plan,
    planHash,
  })
  const result = await db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Payment" WHERE id = ${seed.payment!.id} FOR UPDATE`)
    const operation = await tx.paymentOperation.findUnique({
      where: { id: operationId },
      include: {
        providerAccount: { select: { provider: true } },
        payment: {
          include: {
            studio: { select: { id: true, locationScopedCreditsEnabled: true } },
            refunds: {
              where: { status: { in: ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"] } },
              select: { id: true },
            },
            giftPurchase: true,
          },
        },
      },
    })
    if (!operation?.payment) {
      throw new ProviderCreditFinalizationError("CHECKOUT_NOT_FOUND", "Checkout not found")
    }
    const lockedPlan = parseProviderCreditPurchasePlan(
      operation.payment.bookingSettlementPlan
    )
    const lockedHash = hashProviderCreditPurchasePlan(lockedPlan)
    if (lockedHash !== planHash || canonicalJson(lockedPlan) !== canonicalJson(plan)) {
      throw new ProviderCreditFinalizationError(
        "SETTLEMENT_PLAN_INVALID",
        "Credit settlement plan changed after checkout started"
      )
    }
    assertOperationPaymentIdentity({
      operationId,
      operationStatus: operation.status,
      operationType: operation.type,
      operationProviderAccountId: operation.providerAccountId,
      operationProvider: operation.providerAccount.provider,
      operationProviderResourceId: operation.providerResourceId,
      payment: operation.payment,
      plan: lockedPlan,
      planHash: lockedHash,
    })
    if (operation.payment.refunds.length > 0) {
      throw new ProviderCreditFinalizationError(
        "REFUND_CONFLICT",
        "Credits cannot be issued while a refund exists"
      )
    }
    const [location, classType] = await Promise.all([
      tx.location.findFirst({
        where: { id: plan.locationId, studioId: plan.studioId },
        select: { id: true, name: true },
      }),
      tx.classType.findFirst({
        where: { id: plan.classTypeId, studioId: plan.studioId },
        select: { id: true, name: true },
      }),
    ])
    if (
      !location ||
      !classType ||
      location.id !== plan.locationId ||
      classType.id !== plan.classTypeId
    ) {
      throw new ProviderCreditFinalizationError(
        "CHECKOUT_IDENTITY_MISMATCH",
        "Credit location or class type no longer matches the purchase"
      )
    }

    // A special offer bought without a class: a hold that ran out only counts
    // if the offer still has room (the same rule as booking checkouts).
    if (!(await specialOfferUseStillAvailable(tx, operation.payment.id))) {
      throw new ProviderCreditFinalizationError(
        "ENTITLEMENT_REPLAY_MISMATCH",
        "The special offer was fully used before this payment settled"
      )
    }
    await redeemPromotionForPayment(tx, operation.payment.id)
    await redeemSpecialOfferForPayment(tx, operation.payment.id)

    if (plan.purchaseKind === "gift_credits") {
      const recipient = plan.giftRecipient!
      const existing = operation.payment.giftPurchase
      if (existing) {
        const snapshot = existing.offerSnapshot as Record<string, unknown>
        if (
          existing.studioId !== plan.studioId ||
          existing.purchaserClientId !== plan.clientId ||
          (existing.status !== "READY_TO_CLAIM" &&
            existing.status !== "CLAIMED") ||
          existing.recipientFirstName !== recipient.firstName ||
          existing.recipientLastName !== recipient.lastName ||
          existing.recipientEmail.toLowerCase() !== recipient.email ||
          existing.personalMessage !== recipient.personalMessage ||
          existing.offerId !== plan.offerId ||
          existing.offerLabel !== plan.offerLabel ||
          existing.bookingType !== plan.bookingType ||
          existing.credits !== plan.creditsPurchased ||
          existing.expiresAfterDays !== plan.packExpiresAfterDays ||
          snapshot.providerCreditSettlementPlanHash !== planHash ||
          snapshot.providerAccountId !== operation.providerAccountId
        ) {
          throw new ProviderCreditFinalizationError(
            "ENTITLEMENT_REPLAY_MISMATCH",
            "Existing gift entitlement does not match this payment"
          )
        }
        return {
          kind: "giftPurchase" as const,
          paymentId: operation.payment.id,
          creditsPurchased: plan.creditsPurchased,
          locationName: plan.locationName,
          offerLabel: plan.offerLabel,
          recipientEmail: recipient.email,
          giftPurchaseId: existing.id,
          replay: true,
        }
      }
      const placeholder = createGiftClaimToken()
      const gift = await tx.giftPurchase.create({
        data: {
          studioId: plan.studioId,
          purchaserClientId: plan.clientId,
          paymentId: operation.payment.id,
          status: "READY_TO_CLAIM",
          recipientFirstName: recipient.firstName,
          recipientLastName: recipient.lastName,
          recipientEmail: recipient.email,
          personalMessage: recipient.personalMessage,
          claimTokenHash: placeholder.hash,
          claimTokenLastFour: placeholder.lastFour,
          offerId: plan.offerId,
          offerLabel: plan.offerLabel,
          bookingType: plan.bookingType,
          credits: plan.creditsPurchased,
          expiresAfterDays: plan.packExpiresAfterDays,
          claimExpiresAt: addGiftDays(new Date(), recipient.claimExpiresAfterDays),
          offerSnapshot: {
            locationId: plan.locationId,
            locationName: plan.locationName,
            classTypeId: plan.classTypeId,
            classTypeName: plan.classTypeName,
            offerId: plan.offerId,
            offerLabel: plan.offerLabel,
            bookingType: plan.bookingType,
            credits: plan.creditsPurchased,
            amountMinor: plan.paymentAmountMinor,
            currency: plan.currency,
            provider: operation.providerAccount.provider,
            providerAccountId: operation.providerAccountId,
            providerCreditSettlementPlanHash: planHash,
          },
        },
      })
      await tx.giftPurchaseEvent.createMany({
        data: [
          { studioId: plan.studioId, giftPurchaseId: gift.id, type: "CREATED" },
          {
            studioId: plan.studioId,
            giftPurchaseId: gift.id,
            type: "PAYMENT_CONFIRMED",
            metadata: {
              provider: operation.providerAccount.provider,
              providerAccountId: operation.providerAccountId,
              providerPaymentId: operation.providerResourceId,
            },
          },
        ],
      })
      return {
        kind: "giftPurchase" as const,
        paymentId: operation.payment.id,
        creditsPurchased: plan.creditsPurchased,
        locationName: plan.locationName,
        offerLabel: plan.offerLabel,
        recipientEmail: recipient.email,
        giftPurchaseId: gift.id,
        replay: false,
      }
    }

    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE "paymentId" = ${operation.payment.id} ORDER BY id FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientCreditLedger" WHERE "paymentId" = ${operation.payment.id} AND delta > 0 ORDER BY id FOR UPDATE`
    )
    const [grants, ledgers] = await Promise.all([
      tx.clientCreditGrant.findMany({
        where: { paymentId: operation.payment.id },
        select: {
          id: true,
          kind: true,
          title: true,
          totalCredits: true,
          startsAt: true,
          expiresAt: true,
          amountPaid: true,
          currency: true,
          source: true,
          metadata: true,
          studioId: true,
          clientId: true,
          locationId: true,
          paymentId: true,
          clientBookingPlanId: true,
        },
      }),
      tx.clientCreditLedger.findMany({
        where: { paymentId: operation.payment.id, delta: { gt: 0 } },
        select: {
          delta: true,
          reason: true,
          source: true,
          metadata: true,
          studioId: true,
          clientId: true,
          locationId: true,
          paymentId: true,
          bookingId: true,
          clientBookingPlanId: true,
          clientCreditGrantId: true,
          balanceAfter: true,
        },
      }),
    ])
    if (grants.length === 1 && ledgers.length === 1) {
      if (
        !exactCreditReplay({
          paymentId: operation.payment.id,
          plan,
          planHash,
          provider: operation.providerAccount.provider,
          providerAccountId: operation.providerAccountId,
          grant: grants[0],
          ledger: ledgers[0],
        })
      ) {
        throw new ProviderCreditFinalizationError(
          "ENTITLEMENT_REPLAY_MISMATCH",
          "Existing credit entitlement does not match this payment"
        )
      }
      const recurringPlan = providerCreditPurchaseAutoRenews(plan)
        ? await linkProviderNeutralCreditPlan({
            tx,
            plan,
            planHash,
            paymentId: operation.payment.id,
            grantId: grants[0].id,
            provider: operation.providerAccount.provider,
            providerAccountId: operation.providerAccountId,
            locationScoped: usesLocationScopedCredits(operation.payment.studio),
          })
        : null
      return {
        kind: "creditPurchase" as const,
        paymentId: operation.payment.id,
        creditsPurchased: plan.creditsPurchased,
        locationName: plan.locationName,
        offerLabel: plan.offerLabel,
        balanceAfter: ledgers[0].balanceAfter,
        recurringPlanId: recurringPlan?.planId || null,
        recurringActivationEligible:
          recurringPlan?.activationEligible || false,
        replay: true,
      }
    }
    if (grants.length !== 0 || ledgers.length !== 0) {
      throw new ProviderCreditFinalizationError(
        "ENTITLEMENT_REPLAY_MISMATCH",
        "Partial or duplicate credit entitlement requires manual review"
      )
    }

    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Client" WHERE id = ${plan.clientId} AND "studioId" = ${plan.studioId} FOR UPDATE`
    )
    if (plan.bookingType === "intro") {
      const introRule = await loadIntroOfferEligibility(tx, plan.studioId)
      const eligible = await isClientIntroEligible(tx, {
        studioId: plan.studioId,
        clientId: plan.clientId,
        rule: introRule,
        excludePaymentId: operation.payment.id,
      })
      if (!eligible) {
        throw new ProviderCreditFinalizationError(
          "ENTITLEMENT_REPLAY_MISMATCH",
          "Introductory credit eligibility changed before payment settled"
        )
      }
    }

    const evidence = {
      purchaseKind: "credits_only",
      providerCreditSettlementPlanHash: planHash,
      creditPurchaseAttemptId: plan.purchaseAttemptId,
      provider: operation.providerAccount.provider,
      providerAccountId: operation.providerAccountId,
      providerPaymentId: operation.providerResourceId!,
    }
    const granted = await grantClientCredits(tx, {
      studio: operation.payment.studio,
      studioId: plan.studioId,
      clientId: plan.clientId,
      locationId: plan.locationId,
      amount: plan.creditsPurchased,
      ledger: {
        reason:
          plan.bookingType === "recurring"
            ? "membership_initial_grant"
            : "credit_purchase",
        source: "provider_checkout",
        paymentId: operation.payment.id,
        metadata: evidence,
      },
      grant: {
        kind:
          plan.bookingType === "recurring"
            ? ClientCreditGrantKind.MEMBERSHIP
            : ClientCreditGrantKind.PACK,
        title: plan.offerLabel,
        startsAt: new Date(plan.purchaseStartedAt),
        expiresAt: expectedExpiry(plan),
        amountPaid: toMajorCurrencyAmount(plan.paymentAmountMinor, plan.currency),
        currency: plan.currency,
        metadata: {
          ...evidence,
          bookingType: plan.bookingType,
          offerId: plan.offerId,
          offerLabel: plan.offerLabel,
          classTypeId: plan.classTypeId,
          classTypeName: plan.classTypeName,
          locationId: plan.locationId,
          locationName: plan.locationName,
        },
      },
    })
    if (!granted.grantId) {
      throw new ProviderCreditFinalizationError(
        "ENTITLEMENT_REPLAY_MISMATCH",
        "Credit entitlement was not created"
      )
    }
    const recurringPlan = providerCreditPurchaseAutoRenews(plan)
      ? await linkProviderNeutralCreditPlan({
          tx,
          plan,
          planHash,
          paymentId: operation.payment.id,
          grantId: granted.grantId,
          provider: operation.providerAccount.provider,
          providerAccountId: operation.providerAccountId,
          locationScoped: usesLocationScopedCredits(operation.payment.studio),
        })
      : null
    return {
      kind: "creditPurchase" as const,
      paymentId: operation.payment.id,
      creditsPurchased: plan.creditsPurchased,
      locationName: plan.locationName,
      offerLabel: plan.offerLabel,
      balanceAfter: granted.balanceAfter,
      recurringPlanId: recurringPlan?.planId || null,
      recurringActivationEligible:
        recurringPlan?.activationEligible || false,
      replay: false,
    }
  }, { maxWait: 10_000, timeout: 30_000 })

  await verifyAndPersistCustomerSavedMethod({
    operation: {
      id: seed.id,
      studioId: seed.studioId,
      credentialVersionId: seed.credentialVersionId,
      requestMetadata: seed.requestMetadata,
      responseMetadata: seed.responseMetadata,
      providerAccount: seed.providerAccount,
    },
    payment: {
      id: seed.payment.id,
      studioId: seed.payment.studioId,
      clientId: seed.payment.clientId,
      locationId: seed.payment.locationId,
      providerCustomerRefId: seed.payment.providerCustomerRefId,
      providerTransactionId: seed.payment.providerTransactionId,
    },
  }).catch((error) => {
    console.error(
      "[PROVIDER CREDIT] Payment succeeded but the customer-present saved method was not recorded",
      error
    )
  })

  if (result.kind === "giftPurchase") {
    const delivery = await deliverGiftPurchase(result.giftPurchaseId).catch((error) => {
      console.error("[PROVIDER GIFT] Delivery failed after settled payment", error)
      return { delivered: false, skipped: false }
    })
    const gift = await db.giftPurchase.findUnique({
      where: { id: result.giftPurchaseId },
      select: { deliveryStatus: true },
    })
    return {
      ...result,
      delivered: gift?.deliveryStatus === "SENT" || delivery.delivered,
    }
  }
  if (providerCreditPurchaseAutoRenews(plan)) {
    if (!result.recurringPlanId || !result.recurringActivationEligible) {
      return {
        kind: result.kind,
        paymentId: result.paymentId,
        creditsPurchased: result.creditsPurchased,
        locationName: result.locationName,
        offerLabel: result.offerLabel,
        balanceAfter: result.balanceAfter,
        replay: result.replay,
      }
    }

    const recurringPlanKind =
      plan.bookingType === "recurring" ? "MEMBERSHIP" : "PACK"
    // Bought through a one-off-only processor: one paid period, no renewal.
    if (checkoutRequestIsOnePaidPeriod(seed.requestMetadata)) {
      await markProviderRecurringPurchaseOnePaidPeriod({
        studioId: plan.studioId,
        clientId: plan.clientId,
        planId: result.recurringPlanId,
        planKind: recurringPlanKind,
        paymentId: seed.payment.id,
        providerAccountId: seed.providerAccount.id,
        settlementPlanHash: planHash,
        settlementPlanHashKey: "providerCreditSettlementPlanHash",
        identityKey: "providerCreditRenewalIdentity",
      })
      return {
        kind: result.kind,
        paymentId: result.paymentId,
        creditsPurchased: result.creditsPurchased,
        locationName: result.locationName,
        offerLabel: result.offerLabel,
        balanceAfter: result.balanceAfter,
        replay: result.replay,
      }
    }
    let recurringAuthority: Awaited<
      ReturnType<typeof verifyAndPersistRecurringAuthority>
    >
    try {
      recurringAuthority = await verifyAndPersistRecurringAuthority({
        operation: {
          id: seed.id,
          studioId: seed.studioId,
          credentialVersionId: seed.credentialVersionId,
          requestMetadata: seed.requestMetadata,
          responseMetadata: seed.responseMetadata,
          providerAccount: seed.providerAccount,
        },
        payment: {
          id: seed.payment.id,
          studioId: seed.payment.studioId,
          clientId: seed.payment.clientId,
          locationId: seed.payment.locationId,
          providerCustomerRefId: seed.payment.providerCustomerRefId,
          providerTransactionId: seed.payment.providerTransactionId,
        },
      })
    } catch (error) {
      console.error(
        "[PROVIDER CREDIT] Paid credits settled but recurring authority could not be activated",
        error
      )
      const setupPaused = seed.payment.providerCustomerRefId
        ? await markProviderInitialRecurringSetupRequired({
            studioId: plan.studioId,
            clientId: plan.clientId,
            planId: result.recurringPlanId,
            planKind: recurringPlanKind,
            paymentId: seed.payment.id,
            providerAccountId: seed.providerAccount.id,
            providerCustomerId: seed.payment.providerCustomerRefId,
            settlementPlanHash: planHash,
            settlementPlanHashKey: "providerCreditSettlementPlanHash",
            identityKey: "providerCreditRenewalIdentity",
            currentPeriodStart:
              recurringPlanKind === "MEMBERSHIP"
                ? new Date(plan.purchaseStartedAt)
                : null,
            currentPeriodEnd:
              recurringPlanKind === "MEMBERSHIP"
                ? expectedExpiry(plan)
                : null,
            reviewMessage:
              recurringPlanKind === "MEMBERSHIP"
                ? PROVIDER_MEMBERSHIP_RECURRING_SETUP_MESSAGE
                : PROVIDER_PACK_RECURRING_SETUP_MESSAGE,
          })
            .then(() => true)
            .catch((setupError) => {
              console.error(
                "[PROVIDER CREDIT] Failed to preserve the separate recurring setup bridge",
                setupError
              )
              return false
            })
        : false
      if (!setupPaused) {
        await markProviderCreditPlanActivationReview({
          planId: result.recurringPlanId,
          paymentId: seed.payment.id,
          planKind: recurringPlanKind,
          reviewReason: "AUTHORITY_UNAVAILABLE",
        }).catch((reviewError) => {
          console.error(
            "[PROVIDER CREDIT] Failed to mark renewable pack for review",
            reviewError
          )
        })
      }
      return {
        kind: result.kind,
        paymentId: result.paymentId,
        creditsPurchased: result.creditsPurchased,
        locationName: result.locationName,
        offerLabel: result.offerLabel,
        balanceAfter: result.balanceAfter,
        replay: result.replay,
      }
    }

    try {
      const agreement = await createVerifiedProviderBillingAgreement({
        studioId: plan.studioId,
        clientId: plan.clientId,
        clientBookingPlanId: result.recurringPlanId,
        providerAccountId: seed.providerAccount.id,
        providerCustomerRefId: recurringAuthority.mandate.providerCustomerId,
        providerPaymentMethodRefId:
          recurringAuthority.mandate.providerPaymentMethodId,
        storedPaymentMandateId: recurringAuthority.mandate.id,
        billingMode: "CURRENT_SCHEDULED",
        effectiveFrom: new Date(plan.purchaseStartedAt),
        currentPeriodStart: new Date(plan.purchaseStartedAt),
        currentPeriodEnd: expectedExpiry(plan),
        metadata: {
          version: 1,
          source: "provider_credit_checkout",
          initialPaymentId: seed.payment.id,
          checkoutOperationId: seed.id,
          providerCreditSettlementPlanHash: planHash,
          planKind: recurringPlanKind,
        },
      })
      if (agreement.status !== "ACTIVE") {
        throw new Error("Renewable credit agreement did not become active")
      }
    } catch (error) {
      console.error(
        "[PROVIDER CREDIT] Paid credits settled but recurring agreement activation failed",
        error
      )
      await markProviderCreditPlanActivationReview({
        planId: result.recurringPlanId,
        paymentId: seed.payment.id,
        planKind: recurringPlanKind,
        reviewReason: "AGREEMENT_ACTIVATION_FAILED",
      }).catch((reviewError) => {
        console.error(
          "[PROVIDER CREDIT] Failed to mark renewable pack for review",
          reviewError
        )
      })
    }
  }
  return {
    kind: result.kind,
    paymentId: result.paymentId,
    creditsPurchased: result.creditsPurchased,
    locationName: result.locationName,
    offerLabel: result.offerLabel,
    balanceAfter: result.balanceAfter,
    replay: result.replay,
  }
}
