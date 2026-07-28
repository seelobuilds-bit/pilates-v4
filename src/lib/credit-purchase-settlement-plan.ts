import { createHash } from "node:crypto"
import { normalizeCurrencyCode } from "./currency-minor-units"
import type { StripeProcessor } from "./stripe-payment-processor"

export const CREDIT_PURCHASE_SETTLEMENT_PLAN_VERSION = 1 as const
export const LEGACY_CREDIT_PURCHASE_SETTLEMENT_PLAN_VERSION = 1 as const
export const HISTORICAL_BACKUP_BOOKING_RESOLUTION_VERSION = 1 as const

const MAX_PAYMENT_AMOUNT_MINOR = 100_000_000
const MAX_CREDITS_PER_PURCHASE = 1_000
const MAX_EXPIRY_DAYS = 3_650
const MAX_BILLING_INTERVAL_COUNT = 120
const MAX_PROVIDER_METADATA_ENTRIES = 50
const MAX_PROVIDER_METADATA_VALUE_LENGTH = 500

export type CreditPurchaseBookingType =
  | "single"
  | "intro"
  | "pack"
  | "recurring"

export type CreditPurchaseSettlementPlanV1 = {
  version: typeof CREDIT_PURCHASE_SETTLEMENT_PLAN_VERSION
  kind: "credit_purchase"
  purchaseKind: "credits_only"
  purchaseAttemptId: string
  purchaseStartedAt: string
  paymentId: string
  studioId: string
  clientId: string
  locationId: string
  locationName: string
  classTypeId: string
  classTypeName: string
  currency: string
  paymentAmountMinor: number
  processor: StripeProcessor
  accountScopeId: string
  bookingType: CreditPurchaseBookingType
  offerId: string
  offerLabel: string
  creditsPurchased: number
  autoRenew: boolean
  packExpiresAfterDays: number | null
  recurringInterval: "week" | "month" | null
  recurringIntervalCount: number | null
  currentIntervalStart: string
  currentIntervalEnd: string | null
  nextChargeAt: string | null
}

/**
 * A deliberately separate schema for the finite, allowlisted credits-only
 * PaymentIntents created before durable settlement plans were introduced.
 *
 * The complete provider metadata map is sealed into the hashed database plan.
 * Settlement accepts it only when Stripe returns the exact same key/value map;
 * this exception therefore cannot weaken validation for new durable plans.
 */
export type LegacyCreditPurchaseSettlementPlanV1 = Omit<
  CreditPurchaseSettlementPlanV1,
  "version" | "kind"
> & {
  version: typeof LEGACY_CREDIT_PURCHASE_SETTLEMENT_PLAN_VERSION
  kind: "legacy_credit_purchase"
  paymentIntentId: string
  exactProviderMetadata: Record<string, string>
}

export type SettleableCreditPurchasePlanV1 =
  | CreditPurchaseSettlementPlanV1
  | LegacyCreditPurchaseSettlementPlanV1

/**
 * A narrow, immutable exception for a payment which was manually made whole
 * before durable credit-purchase plans existed. It prevents a delayed legacy
 * webhook from issuing the same value a second time. The referenced grant and
 * bookings are re-validated every time the webhook is replayed.
 */
export type HistoricalBackupBookingResolutionPlanV1 = {
  version: typeof HISTORICAL_BACKUP_BOOKING_RESOLUTION_VERSION
  kind: "historical_backup_booking_resolution"
  paymentId: string
  paymentIntentId: string
  studioId: string
  clientId: string
  currency: string
  paymentAmountMinor: number
  processor: StripeProcessor
  accountScopeId: string
  creditsResolved: number
  manualGrantId: string
  manualIssuanceLedgerId: string
  bookingIds: string[]
  bookingDebitLedgerIds: string[]
  locationId: string
  classSessionId: string
  bookingGroupId: string
  resolvedAt: string
}

export type CreditPurchaseStoredSettlementPlan =
  | CreditPurchaseSettlementPlanV1
  | LegacyCreditPurchaseSettlementPlanV1
  | HistoricalBackupBookingResolutionPlanV1

type BuildCreditPurchaseSettlementPlanInput = Omit<
  CreditPurchaseSettlementPlanV1,
  "version" | "kind" | "purchaseKind"
>

type BuildHistoricalBackupBookingResolutionPlanInput = Omit<
  HistoricalBackupBookingResolutionPlanV1,
  "version" | "kind"
>

type BuildLegacyCreditPurchaseSettlementPlanInput = Omit<
  LegacyCreditPurchaseSettlementPlanV1,
  "version" | "kind" | "purchaseKind"
>

const CREDIT_PURCHASE_PLAN_KEYS = [
  "version",
  "kind",
  "purchaseKind",
  "purchaseAttemptId",
  "purchaseStartedAt",
  "paymentId",
  "studioId",
  "clientId",
  "locationId",
  "locationName",
  "classTypeId",
  "classTypeName",
  "currency",
  "paymentAmountMinor",
  "processor",
  "accountScopeId",
  "bookingType",
  "offerId",
  "offerLabel",
  "creditsPurchased",
  "autoRenew",
  "packExpiresAfterDays",
  "recurringInterval",
  "recurringIntervalCount",
  "currentIntervalStart",
  "currentIntervalEnd",
  "nextChargeAt",
] as const

const LEGACY_CREDIT_PURCHASE_PLAN_KEYS = [
  ...CREDIT_PURCHASE_PLAN_KEYS,
  "paymentIntentId",
  "exactProviderMetadata",
] as const

const HISTORICAL_RESOLUTION_PLAN_KEYS = [
  "version",
  "kind",
  "paymentId",
  "paymentIntentId",
  "studioId",
  "clientId",
  "currency",
  "paymentAmountMinor",
  "processor",
  "accountScopeId",
  "creditsResolved",
  "manualGrantId",
  "manualIssuanceLedgerId",
  "bookingIds",
  "bookingDebitLedgerIds",
  "locationId",
  "classSessionId",
  "bookingGroupId",
  "resolvedAt",
] as const

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} is missing or invalid`)
  }
  return value as Record<string, unknown>
}

function requireExactObjectKeys(
  record: Record<string, unknown>,
  expectedKeys: readonly string[],
  label: string
) {
  const actual = Object.keys(record).sort()
  const expected = [...expectedKeys].sort()
  if (canonicalJson(actual) !== canonicalJson(expected)) {
    throw new Error(`${label} contains missing or unknown fields`)
  }
}

function requireString(value: unknown, label: string) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${label} is required`)
  }
  const normalized = value.trim()
  if (normalized.length > 500) throw new Error(`${label} is too long`)
  return normalized
}

function requireAttemptId(value: unknown) {
  const attemptId = requireString(value, "purchaseAttemptId")
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(attemptId)) {
    throw new Error("purchaseAttemptId is invalid")
  }
  return attemptId
}

function requirePositiveInteger(value: unknown, label: string, maximum: number) {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > maximum) {
    throw new Error(`${label} must be a positive integer`)
  }
  return parsed
}

function optionalPositiveInteger(value: unknown, label: string, maximum: number) {
  if (value === null || value === undefined) return null
  return requirePositiveInteger(value, label, maximum)
}

function requireBoolean(value: unknown, label: string) {
  if (typeof value !== "boolean") throw new Error(`${label} must be a boolean`)
  return value
}

function requireIsoDate(value: unknown, label: string) {
  const text = requireString(value, label)
  const parsed = new Date(text)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== text) {
    throw new Error(`${label} must be a canonical ISO date`)
  }
  return text
}

function optionalIsoDate(value: unknown, label: string) {
  if (value === null || value === undefined) return null
  return requireIsoDate(value, label)
}

function requireProcessor(value: unknown): StripeProcessor {
  if (value !== "PRIMARY" && value !== "BACKUP") {
    throw new Error("processor is invalid")
  }
  return value
}

function requireCurrency(value: unknown) {
  const currency = normalizeCurrencyCode(requireString(value, "currency"))
  if (!/^[a-z]{3}$/.test(currency)) throw new Error("currency is invalid")
  return currency
}

function requireAccountScopeId(value: unknown) {
  const accountScopeId = requireString(value, "accountScopeId")
  if (!/^acct_[A-Za-z0-9]+$/.test(accountScopeId)) {
    throw new Error("accountScopeId is invalid")
  }
  return accountScopeId
}

function requirePaymentIntentId(value: unknown) {
  const paymentIntentId = requireString(value, "paymentIntentId")
  if (!/^pi_[A-Za-z0-9]+$/.test(paymentIntentId)) {
    throw new Error("paymentIntentId is invalid")
  }
  return paymentIntentId
}

function requireExactProviderMetadata(value: unknown) {
  const metadata = requireRecord(value, "exactProviderMetadata")
  const keys = Object.keys(metadata).sort()
  if (keys.length === 0 || keys.length > MAX_PROVIDER_METADATA_ENTRIES) {
    throw new Error("exactProviderMetadata entry count is invalid")
  }
  const result: Record<string, string> = {}
  for (const key of keys) {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(key)) {
      throw new Error(`exactProviderMetadata key ${key} is invalid`)
    }
    const entry = metadata[key]
    if (
      typeof entry !== "string" ||
      entry.length > MAX_PROVIDER_METADATA_VALUE_LENGTH
    ) {
      throw new Error(`exactProviderMetadata value ${key} is invalid`)
    }
    result[key] = entry
  }
  return result
}

function requireBookingType(value: unknown): CreditPurchaseBookingType {
  if (
    value !== "single" &&
    value !== "intro" &&
    value !== "pack" &&
    value !== "recurring"
  ) {
    throw new Error("bookingType is invalid")
  }
  return value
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

function addDays(startIso: string, days: number | null) {
  if (!days) return null
  const next = new Date(startIso)
  next.setUTCDate(next.getUTCDate() + days)
  return next.toISOString()
}

function parseCreditPurchasePlan(record: Record<string, unknown>) {
  requireExactObjectKeys(
    record,
    CREDIT_PURCHASE_PLAN_KEYS,
    "Credit purchase settlement plan"
  )
  if (record.version !== CREDIT_PURCHASE_SETTLEMENT_PLAN_VERSION) {
    throw new Error("Credit purchase settlement plan version is unsupported")
  }
  if (record.purchaseKind !== "credits_only") {
    throw new Error("Credit purchase settlement plan kind is invalid")
  }

  const purchaseStartedAt = requireIsoDate(
    record.purchaseStartedAt,
    "purchaseStartedAt"
  )
  const bookingType = requireBookingType(record.bookingType)
  const creditsPurchased = requirePositiveInteger(
    record.creditsPurchased,
    "creditsPurchased",
    MAX_CREDITS_PER_PURCHASE
  )
  const autoRenew = requireBoolean(record.autoRenew, "autoRenew")
  const packExpiresAfterDays = optionalPositiveInteger(
    record.packExpiresAfterDays,
    "packExpiresAfterDays",
    MAX_EXPIRY_DAYS
  )
  const recurringInterval =
    record.recurringInterval === null || record.recurringInterval === undefined
      ? null
      : record.recurringInterval === "week" || record.recurringInterval === "month"
        ? record.recurringInterval
        : (() => {
            throw new Error("recurringInterval is invalid")
          })()
  const recurringIntervalCount = optionalPositiveInteger(
    record.recurringIntervalCount,
    "recurringIntervalCount",
    MAX_BILLING_INTERVAL_COUNT
  )
  const currentIntervalStart = requireIsoDate(
    record.currentIntervalStart,
    "currentIntervalStart"
  )
  const currentIntervalEnd = optionalIsoDate(
    record.currentIntervalEnd,
    "currentIntervalEnd"
  )
  const nextChargeAt = optionalIsoDate(record.nextChargeAt, "nextChargeAt")

  if (currentIntervalStart !== purchaseStartedAt) {
    throw new Error("Credit purchase interval does not start at purchase time")
  }
  if (bookingType === "recurring") {
    if (
      !autoRenew ||
      !recurringInterval ||
      !recurringIntervalCount ||
      !currentIntervalEnd ||
      !nextChargeAt ||
      new Date(currentIntervalEnd) <= new Date(currentIntervalStart) ||
      nextChargeAt !== currentIntervalEnd ||
      packExpiresAfterDays !== null
    ) {
      throw new Error("Recurring credit purchase settlement fields are invalid")
    }
  } else if (
    recurringInterval !== null ||
    recurringIntervalCount !== null ||
    currentIntervalEnd !== null ||
    nextChargeAt !== null ||
    (bookingType !== "pack" && autoRenew) ||
    ((bookingType === "single") && packExpiresAfterDays !== null)
  ) {
    throw new Error("Non-recurring credit purchase settlement fields are invalid")
  }
  if (bookingType === "single" && creditsPurchased !== 1) {
    throw new Error("A single credit purchase must issue exactly one credit")
  }

  return {
    version: CREDIT_PURCHASE_SETTLEMENT_PLAN_VERSION,
    kind: "credit_purchase" as const,
    purchaseKind: "credits_only" as const,
    purchaseAttemptId: requireAttemptId(record.purchaseAttemptId),
    purchaseStartedAt,
    paymentId: requireString(record.paymentId, "paymentId"),
    studioId: requireString(record.studioId, "studioId"),
    clientId: requireString(record.clientId, "clientId"),
    locationId: requireString(record.locationId, "locationId"),
    locationName: requireString(record.locationName, "locationName"),
    classTypeId: requireString(record.classTypeId, "classTypeId"),
    classTypeName: requireString(record.classTypeName, "classTypeName"),
    currency: requireCurrency(record.currency),
    paymentAmountMinor: requirePositiveInteger(
      record.paymentAmountMinor,
      "paymentAmountMinor",
      MAX_PAYMENT_AMOUNT_MINOR
    ),
    processor: requireProcessor(record.processor),
    accountScopeId: requireAccountScopeId(record.accountScopeId),
    bookingType,
    offerId: requireString(record.offerId, "offerId"),
    offerLabel: requireString(record.offerLabel, "offerLabel"),
    creditsPurchased,
    autoRenew,
    packExpiresAfterDays,
    recurringInterval,
    recurringIntervalCount,
    currentIntervalStart,
    currentIntervalEnd,
    nextChargeAt,
  } satisfies CreditPurchaseSettlementPlanV1
}

function parseLegacyCreditPurchasePlan(record: Record<string, unknown>) {
  requireExactObjectKeys(
    record,
    LEGACY_CREDIT_PURCHASE_PLAN_KEYS,
    "Legacy credit purchase settlement plan"
  )
  if (record.version !== LEGACY_CREDIT_PURCHASE_SETTLEMENT_PLAN_VERSION) {
    throw new Error("Legacy credit purchase settlement plan version is unsupported")
  }
  const commonRecord = Object.fromEntries(
    CREDIT_PURCHASE_PLAN_KEYS.map((key) => [key, record[key]])
  )
  const common = parseCreditPurchasePlan({
    ...commonRecord,
    version: CREDIT_PURCHASE_SETTLEMENT_PLAN_VERSION,
    kind: "credit_purchase",
  })
  const paymentIntentId = requirePaymentIntentId(record.paymentIntentId)
  const exactProviderMetadata = requireExactProviderMetadata(
    record.exactProviderMetadata
  )

  const expectedMetadataKeys = [
    "autoRenew",
    "bookingType",
    "classTypeId",
    "classTypeName",
    "clientId",
    "creditsPurchased",
    "currentIntervalEnd",
    "currentIntervalStart",
    ...(common.processor === "BACKUP" ? ["currentStripeProcessor"] : []),
    "locationId",
    "locationName",
    "nextChargeAt",
    "offerId",
    "offerLabel",
    "packExpiresAfterDays",
    "packSize",
    "purchaseKind",
    "recurringInterval",
    "recurringIntervalCount",
    "studioId",
  ].sort()
  if (
    canonicalJson(Object.keys(exactProviderMetadata).sort()) !==
    canonicalJson(expectedMetadataKeys)
  ) {
    throw new Error("Legacy credit provider metadata key set is invalid")
  }

  if (
    exactProviderMetadata.purchaseKind !== "credits_only" ||
    exactProviderMetadata.clientId !== common.clientId ||
    exactProviderMetadata.studioId !== common.studioId ||
    exactProviderMetadata.locationId !== common.locationId ||
    exactProviderMetadata.locationName !== common.locationName ||
    exactProviderMetadata.classTypeId !== common.classTypeId ||
    exactProviderMetadata.classTypeName !== common.classTypeName ||
    exactProviderMetadata.bookingType !== common.bookingType ||
    exactProviderMetadata.offerId !== common.offerId ||
    exactProviderMetadata.offerLabel !== common.offerLabel ||
    exactProviderMetadata.creditsPurchased !== String(common.creditsPurchased) ||
    exactProviderMetadata.packSize !==
      (common.bookingType === "pack" || common.bookingType === "intro"
        ? String(common.creditsPurchased)
        : "") ||
    !(
      exactProviderMetadata.autoRenew === String(common.autoRenew) ||
      (!common.autoRenew && exactProviderMetadata.autoRenew === "")
    ) ||
    exactProviderMetadata.packExpiresAfterDays !==
      (common.packExpiresAfterDays === null
        ? ""
        : String(common.packExpiresAfterDays)) ||
    exactProviderMetadata.recurringInterval !==
      (common.recurringInterval || "") ||
    exactProviderMetadata.recurringIntervalCount !==
      (common.recurringIntervalCount
        ? String(common.recurringIntervalCount)
        : "") ||
    exactProviderMetadata.currentIntervalStart !== common.currentIntervalStart ||
    exactProviderMetadata.currentIntervalEnd !==
      (common.currentIntervalEnd || "") ||
    exactProviderMetadata.nextChargeAt !== (common.nextChargeAt || "") ||
    (common.processor === "BACKUP"
      ? exactProviderMetadata.currentStripeProcessor !== "backup"
      : Object.hasOwn(exactProviderMetadata, "currentStripeProcessor"))
  ) {
    throw new Error("Legacy credit provider metadata does not match its plan")
  }
  if (
    Object.hasOwn(exactProviderMetadata, "creditSettlementPlanVersion") ||
    Object.hasOwn(exactProviderMetadata, "creditSettlementPlanHash") ||
    Object.hasOwn(exactProviderMetadata, "creditPurchaseAttemptId")
  ) {
    throw new Error("A durable provider plan cannot use the legacy exception")
  }

  return {
    ...common,
    version: LEGACY_CREDIT_PURCHASE_SETTLEMENT_PLAN_VERSION,
    kind: "legacy_credit_purchase" as const,
    paymentIntentId,
    exactProviderMetadata,
  } satisfies LegacyCreditPurchaseSettlementPlanV1
}

function parseHistoricalResolutionPlan(record: Record<string, unknown>) {
  requireExactObjectKeys(
    record,
    HISTORICAL_RESOLUTION_PLAN_KEYS,
    "Historical backup booking resolution plan"
  )
  if (record.version !== HISTORICAL_BACKUP_BOOKING_RESOLUTION_VERSION) {
    throw new Error("Historical backup credit resolution version is unsupported")
  }
  if (!Array.isArray(record.bookingIds) || !Array.isArray(record.bookingDebitLedgerIds)) {
    throw new Error("Historical backup booking resolution IDs are invalid")
  }
  const bookingIds = record.bookingIds.map((id, index) =>
    requireString(id, `bookingIds[${index}]`)
  )
  if (
    bookingIds.length === 0 ||
    new Set(bookingIds).size !== bookingIds.length ||
    [...bookingIds].sort().some((id, index) => id !== bookingIds[index])
  ) {
    throw new Error("Historical backup booking IDs must be unique and sorted")
  }
  const creditsResolved = requirePositiveInteger(
    record.creditsResolved,
    "creditsResolved",
    MAX_CREDITS_PER_PURCHASE
  )
  const bookingDebitLedgerIds = record.bookingDebitLedgerIds.map((id, index) =>
    requireString(id, `bookingDebitLedgerIds[${index}]`)
  )
  if (
    bookingIds.length !== creditsResolved ||
    bookingDebitLedgerIds.length !== creditsResolved ||
    new Set(bookingDebitLedgerIds).size !== bookingDebitLedgerIds.length ||
    [...bookingDebitLedgerIds]
      .sort()
      .some((id, index) => id !== bookingDebitLedgerIds[index])
  ) {
    throw new Error("Historical backup resolution must have one booking per credit")
  }

  return {
    version: HISTORICAL_BACKUP_BOOKING_RESOLUTION_VERSION,
    kind: "historical_backup_booking_resolution" as const,
    paymentId: requireString(record.paymentId, "paymentId"),
    paymentIntentId: requireString(record.paymentIntentId, "paymentIntentId"),
    studioId: requireString(record.studioId, "studioId"),
    clientId: requireString(record.clientId, "clientId"),
    currency: requireCurrency(record.currency),
    paymentAmountMinor: requirePositiveInteger(
      record.paymentAmountMinor,
      "paymentAmountMinor",
      MAX_PAYMENT_AMOUNT_MINOR
    ),
    processor: requireProcessor(record.processor),
    accountScopeId: requireAccountScopeId(record.accountScopeId),
    creditsResolved,
    manualGrantId: requireString(record.manualGrantId, "manualGrantId"),
    manualIssuanceLedgerId: requireString(
      record.manualIssuanceLedgerId,
      "manualIssuanceLedgerId"
    ),
    bookingIds,
    bookingDebitLedgerIds,
    locationId: requireString(record.locationId, "locationId"),
    classSessionId: requireString(record.classSessionId, "classSessionId"),
    bookingGroupId: requireString(record.bookingGroupId, "bookingGroupId"),
    resolvedAt: requireIsoDate(record.resolvedAt, "resolvedAt"),
  } satisfies HistoricalBackupBookingResolutionPlanV1
}

export function parseCreditPurchaseStoredSettlementPlan(
  value: unknown
): CreditPurchaseStoredSettlementPlan {
  const record = requireRecord(value, "Credit purchase settlement plan")
  if (record.kind === "credit_purchase") return parseCreditPurchasePlan(record)
  if (record.kind === "legacy_credit_purchase") {
    return parseLegacyCreditPurchasePlan(record)
  }
  if (record.kind === "historical_backup_booking_resolution") {
    return parseHistoricalResolutionPlan(record)
  }
  throw new Error("Credit purchase settlement plan kind is unsupported")
}

export function hashCreditPurchaseStoredSettlementPlan(
  plan: CreditPurchaseStoredSettlementPlan
) {
  const parsed = parseCreditPurchaseStoredSettlementPlan(plan)
  return createHash("sha256").update(canonicalJson(parsed)).digest("hex")
}

/**
 * The complete metadata contract for newly-created credit purchases.
 *
 * Keeping this beside the strict plan parser prevents the create route and the
 * settlement helper from silently drifting onto different key sets. Stripe
 * metadata is accepted only when every key and value exactly matches this map.
 */
export function buildCreditPurchaseProviderMetadata(
  plan: CreditPurchaseSettlementPlanV1,
  planHash: string
): Record<string, string> {
  const parsed = parseCreditPurchasePlan(plan)
  if (
    !/^[a-f0-9]{64}$/.test(planHash) ||
    planHash !== hashCreditPurchaseStoredSettlementPlan(parsed)
  ) {
    throw new Error("Credit purchase settlement plan hash is invalid")
  }
  return {
    purchaseKind: "credits_only",
    paymentId: parsed.paymentId,
    clientId: parsed.clientId,
    studioId: parsed.studioId,
    locationId: parsed.locationId,
    locationName: parsed.locationName,
    classTypeId: parsed.classTypeId,
    classTypeName: parsed.classTypeName,
    bookingType: parsed.bookingType,
    offerId: parsed.offerId,
    offerLabel: parsed.offerLabel,
    creditsPurchased: String(parsed.creditsPurchased),
    packSize:
      parsed.bookingType === "pack" || parsed.bookingType === "intro"
        ? String(parsed.creditsPurchased)
        : "",
    autoRenew: String(parsed.autoRenew),
    packExpiresAfterDays: parsed.packExpiresAfterDays
      ? String(parsed.packExpiresAfterDays)
      : "",
    recurringInterval: parsed.recurringInterval || "",
    recurringIntervalCount: parsed.recurringIntervalCount
      ? String(parsed.recurringIntervalCount)
      : "",
    currentIntervalStart: parsed.currentIntervalStart,
    currentIntervalEnd: parsed.currentIntervalEnd || "",
    nextChargeAt: parsed.nextChargeAt || "",
    creditSettlementPlanVersion: String(parsed.version),
    creditSettlementPlanHash: planHash,
    creditPurchaseAttemptId: parsed.purchaseAttemptId,
    creditProcessor: parsed.processor,
    creditAccountScopeId: parsed.accountScopeId,
    currentStripeProcessor:
      parsed.processor === "BACKUP" ? "backup" : "primary",
  }
}

export function matchesCreditPurchaseProviderMetadata(
  value: unknown,
  plan: CreditPurchaseSettlementPlanV1,
  planHash: string
) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  let expected: Record<string, string>
  try {
    expected = buildCreditPurchaseProviderMetadata(plan, planHash)
  } catch {
    return false
  }
  const actual = value as Record<string, unknown>
  const expectedKeys = Object.keys(expected).sort()
  const actualKeys = Object.keys(actual).sort()
  return (
    canonicalJson(actualKeys) === canonicalJson(expectedKeys) &&
    expectedKeys.every((key) => actual[key] === expected[key])
  )
}

export function buildCreditPurchaseSettlementPlan(
  input: BuildCreditPurchaseSettlementPlanInput
): CreditPurchaseSettlementPlanV1 {
  return parseCreditPurchasePlan({
    version: CREDIT_PURCHASE_SETTLEMENT_PLAN_VERSION,
    kind: "credit_purchase",
    purchaseKind: "credits_only",
    ...input,
  })
}

export function buildHistoricalBackupBookingResolutionPlan(
  input: BuildHistoricalBackupBookingResolutionPlanInput
): HistoricalBackupBookingResolutionPlanV1 {
  return parseHistoricalResolutionPlan({
    version: HISTORICAL_BACKUP_BOOKING_RESOLUTION_VERSION,
    kind: "historical_backup_booking_resolution",
    ...input,
    bookingIds: [...input.bookingIds].sort(),
    bookingDebitLedgerIds: [...input.bookingDebitLedgerIds].sort(),
  })
}

export function buildLegacyCreditPurchaseSettlementPlan(
  input: BuildLegacyCreditPurchaseSettlementPlanInput
): LegacyCreditPurchaseSettlementPlanV1 {
  return parseLegacyCreditPurchasePlan({
    version: LEGACY_CREDIT_PURCHASE_SETTLEMENT_PLAN_VERSION,
    kind: "legacy_credit_purchase",
    purchaseKind: "credits_only",
    ...input,
  })
}

export function creditPurchaseExpiresAt(plan: SettleableCreditPurchasePlanV1) {
  return addDays(plan.purchaseStartedAt, plan.packExpiresAfterDays)
}
