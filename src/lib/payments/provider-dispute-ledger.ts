import type {
  PaymentProviderName,
  ProviderWebhookEvent,
} from "./provider-types"

export const PAYMENT_DISPUTE_STATUSES = [
  "OPEN",
  "NEEDS_RESPONSE",
  "UNDER_REVIEW",
  "WON",
  "LOST",
  "CANCELED",
  "UNKNOWN",
] as const

export type PaymentDisputeStatus = (typeof PAYMENT_DISPUTE_STATUSES)[number]

export const TERMINAL_PAYMENT_DISPUTE_STATUSES = [
  "WON",
  "LOST",
  "CANCELED",
] as const satisfies readonly PaymentDisputeStatus[]

const TERMINAL_STATUSES = new Set<PaymentDisputeStatus>(
  TERMINAL_PAYMENT_DISPUTE_STATUSES
)

const NEEDS_RESPONSE_STATUSES = new Set([
  "NEEDS_RESPONSE",
  "RESPONSE_REQUIRED",
  "EVIDENCE_REQUIRED",
  "WARNING_NEEDS_RESPONSE",
  "INQUIRY_EVIDENCE_REQUIRED",
])

const UNDER_REVIEW_STATUSES = new Set([
  "UNDER_REVIEW",
  "PROCESSING",
  "EVIDENCE_UNDER_REVIEW",
  "WARNING_UNDER_REVIEW",
  "INQUIRY_PROCESSING",
])

const OPEN_STATUSES = new Set([
  "OPEN",
  "CREATED",
  "PENDING",
])

const TERMINAL_EVENT_STATUSES: Readonly<
  Partial<Record<PaymentProviderName, Readonly<Record<string, PaymentDisputeStatus>>>>
> = {
  ADYEN: {
    CHARGEBACK_REVERSED: "WON",
  },
  CHECKOUT_COM: {
    DISPUTE_WON: "WON",
    DISPUTE_LOST: "LOST",
    DISPUTE_CANCELED: "CANCELED",
    DISPUTE_CANCELLED: "CANCELED",
  },
  REVOLUT: {
    DISPUTE_WON: "WON",
    DISPUTE_LOST: "LOST",
    DISPUTE_CANCELED: "CANCELED",
    DISPUTE_CANCELLED: "CANCELED",
  },
  RYFT: {
    DISPUTE_WON: "WON",
    DISPUTE_LOST: "LOST",
    DISPUTE_CANCELED: "CANCELED",
    DISPUTE_CANCELLED: "CANCELED",
  },
}

const OPEN_EVENT_STATUSES: Readonly<Record<string, PaymentDisputeStatus>> = {
  CHARGE_DISPUTE_CREATED: "OPEN",
  DISPUTE_CREATED: "OPEN",
  NOTIFICATION_OF_CHARGEBACK: "OPEN",
  CHARGEBACK: "UNDER_REVIEW",
  DISPUTE_EVIDENCE_REQUIRED: "NEEDS_RESPONSE",
  DISPUTE_EVIDENCE_SUBMITTED: "UNDER_REVIEW",
}

export class ProviderDisputeLedgerError extends Error {
  readonly code = "PROVIDER_DISPUTE_LEDGER_ERROR"

  constructor(message: string) {
    super(message)
    this.name = "ProviderDisputeLedgerError"
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function cleanIdentifier(value: unknown, label: string) {
  if (typeof value !== "string") {
    throw new ProviderDisputeLedgerError(`${label} is missing`)
  }
  const cleaned = value.trim()
  if (!cleaned || cleaned.length > 300 || /\p{Cc}/u.test(cleaned)) {
    throw new ProviderDisputeLedgerError(`${label} is invalid`)
  }
  return cleaned
}

function optionalString(value: unknown, maxLength = 500) {
  if (typeof value !== "string") return null
  const cleaned = value.trim()
  if (!cleaned || cleaned.length > maxLength || /\p{Cc}/u.test(cleaned)) {
    return null
  }
  return cleaned
}

function normalizedToken(value: unknown) {
  const cleaned = optionalString(value, 200)
  return cleaned
    ? cleaned
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
    : ""
}

function valueAt(
  record: Readonly<Record<string, unknown>>,
  path: readonly string[]
): unknown {
  let current: unknown = record
  for (const key of path) {
    if (!isPlainObject(current)) return undefined
    current = current[key]
  }
  return current
}

function firstString(
  record: Readonly<Record<string, unknown>>,
  paths: readonly (readonly string[])[],
  maxLength = 300
) {
  for (const path of paths) {
    const value = optionalString(valueAt(record, path), maxLength)
    if (value) return value
  }
  return null
}

function optionalDate(value: unknown) {
  if (!(typeof value === "string" || typeof value === "number")) return null
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) ? parsed : null
}

function disputeMoney(payload: Readonly<Record<string, unknown>>) {
  const amountObject = isPlainObject(payload.amount) ? payload.amount : null
  const amountCandidate = amountObject?.value ?? payload.amountMinor ?? payload.amount
  const currencyCandidate = amountObject?.currency ?? payload.currency
  if (
    typeof amountCandidate !== "number" ||
    !Number.isSafeInteger(amountCandidate) ||
    amountCandidate <= 0
  ) {
    return { amountMinor: null, currency: null }
  }
  const currency = optionalString(currencyCandidate, 3)?.toLowerCase() || null
  if (!currency || !/^[a-z]{3}$/.test(currency)) {
    return { amountMinor: null, currency: null }
  }
  return { amountMinor: amountCandidate, currency }
}

function providerPaymentIdHint(
  provider: PaymentProviderName,
  payload: Readonly<Record<string, unknown>>
) {
  const paths: Readonly<Partial<Record<PaymentProviderName, readonly (readonly string[])[]>>> = {
    STRIPE: [["paymentIntentId"]],
    ADYEN: [["originalReference"]],
    PAYPAL_BRAINTREE: [["transactionId"]],
    SQUARE: [["providerPaymentId"]],
    REVOLUT: [["orderId"]],
    RYFT: [["paymentSessionId"]],
  }
  // Checkout.com's current normalized dispute payload does not expose a
  // separately verified parent payment id. Treating data.id as both dispute
  // and payment identity would be unsafe, so it deliberately produces no hint.
  return firstString(payload, paths[provider] || [])
}

function localPaymentIdHint(
  provider: PaymentProviderName,
  payload: Readonly<Record<string, unknown>>
) {
  const providerPaths: Readonly<
    Partial<Record<PaymentProviderName, readonly (readonly string[])[]>>
  > = {
    ADYEN: [["merchantReference"]],
    CHECKOUT_COM: [["reference"]],
    REVOLUT: [["merchantReference"]],
    RYFT: [["metadata", "localPaymentId"]],
    SQUARE: [["referenceId"]],
  }
  return firstString(payload, [
    ["paymentId"],
    ["metadata", "paymentId"],
    ["metadata", "localPaymentId"],
    ...(providerPaths[provider] || []),
  ])
}

function canonicalDisputeStatus(event: ProviderWebhookEvent): PaymentDisputeStatus {
  const providerStatus = normalizedToken(event.normalizedStatus)
  if (providerStatus === "WON") return "WON"
  if (providerStatus === "LOST") return "LOST"
  if (providerStatus === "CANCELED" || providerStatus === "CANCELLED") {
    return "CANCELED"
  }
  if (NEEDS_RESPONSE_STATUSES.has(providerStatus)) return "NEEDS_RESPONSE"
  if (UNDER_REVIEW_STATUSES.has(providerStatus)) return "UNDER_REVIEW"
  if (OPEN_STATUSES.has(providerStatus)) return "OPEN"

  const eventStatus = normalizedToken(event.eventType)
  const exactProviderTerminal = TERMINAL_EVENT_STATUSES[event.provider]?.[eventStatus]
  if (exactProviderTerminal) return exactProviderTerminal
  return OPEN_EVENT_STATUSES[eventStatus] || "UNKNOWN"
}

export type NormalizedProviderDisputeEvent = Readonly<{
  provider: PaymentProviderName
  accountScopeId: string
  providerDisputeId: string
  localPaymentIdHint: string | null
  providerPaymentIdHint: string | null
  providerStatus: string
  providerEventType: string
  status: PaymentDisputeStatus
  amountMinor: number | null
  currency: string | null
  reason: string | null
  evidenceDueAt: Date | null
  providerEventId: string
  providerCreatedAt: Date | null
}>

/**
 * Converts one already-authenticated provider webhook into a deliberately
 * small dispute shape. Unrecognized states are retained as UNKNOWN and never
 * guessed closed. The signed webhook payload remains in ProviderWebhookEvent.
 */
export function normalizeProviderDisputeWebhookEvent(
  event: ProviderWebhookEvent
): NormalizedProviderDisputeEvent {
  if (event.resourceType !== "DISPUTE") {
    throw new ProviderDisputeLedgerError("Webhook event is not a dispute")
  }
  const payload = isPlainObject(event.payload) ? event.payload : {}
  const providerDisputeId = cleanIdentifier(
    event.resourceId || payload.disputeId,
    "Provider dispute id"
  )
  const providerReferenceHint = providerPaymentIdHint(event.provider, payload)
  const localReferenceHint = localPaymentIdHint(event.provider, payload)
  if (providerReferenceHint === providerDisputeId) {
    throw new ProviderDisputeLedgerError(
      "Provider dispute id is not distinct from its payment reference"
    )
  }
  const providerEventId = cleanIdentifier(
    event.providerEventId,
    "Provider event id"
  )
  const providerEventType = cleanIdentifier(
    event.eventType,
    "Provider event type"
  )
  const providerStatus =
    optionalString(event.normalizedStatus, 200) || providerEventType
  const money = disputeMoney(payload)
  const evidenceDueAt = optionalDate(
    payload.evidenceDueAt ?? payload.evidence_due_by ?? payload.dueAt
  )
  const providerCreatedAt =
    event.providerCreatedAt && Number.isFinite(event.providerCreatedAt.getTime())
      ? new Date(event.providerCreatedAt)
      : null

  return Object.freeze({
    provider: event.provider,
    accountScopeId: cleanIdentifier(event.accountScopeId, "Provider account scope"),
    providerDisputeId,
    localPaymentIdHint: localReferenceHint,
    providerPaymentIdHint: providerReferenceHint,
    providerStatus,
    providerEventType,
    status: canonicalDisputeStatus(event),
    amountMinor: money.amountMinor,
    currency: money.currency,
    reason: firstString(payload, [["reason"]], 500),
    evidenceDueAt,
    providerEventId,
    providerCreatedAt,
  })
}

export type ProviderDisputeLedgerScope = Readonly<{
  studioId: string
  providerAccountId: string
  paymentId: string
  provider: PaymentProviderName
  accountScopeId: string
  providerPaymentId: string
  providerPaymentReferences: readonly string[]
}>

/**
 * Keeps a dispute's provider-payment identity stable when the local Payment is
 * later enriched with a transaction or charge id. An existing reference may
 * only be retained while it is still an exact alias of that same Payment.
 */
export function selectStableProviderDisputePaymentId(input: {
  providerPaymentReferences: readonly string[]
  preferredProviderPaymentId: string | null
  existingProviderPaymentId?: string | null
}) {
  const references = Object.freeze(
    [
      ...new Set(
        input.providerPaymentReferences.map((reference) =>
          cleanIdentifier(reference, "Provider payment reference")
        )
      ),
    ]
  )
  if (
    input.existingProviderPaymentId !== null &&
    input.existingProviderPaymentId !== undefined
  ) {
    const existing = cleanIdentifier(
      input.existingProviderPaymentId,
      "Stored provider payment id"
    )
    if (!references.includes(existing)) {
      throw new ProviderDisputeLedgerError(
        "Stored provider payment id is not a resolved payment reference"
      )
    }
    return existing
  }
  const preferred = cleanIdentifier(
    input.preferredProviderPaymentId,
    "Preferred provider payment id"
  )
  if (!references.includes(preferred)) {
    throw new ProviderDisputeLedgerError(
      "Preferred provider payment id is not a resolved payment reference"
    )
  }
  return preferred
}

export type ExistingProviderDispute = Readonly<{
  studioId: string
  providerAccountId: string
  paymentId: string
  providerDisputeId: string
  providerPaymentId: string
  status: PaymentDisputeStatus
  amountMinor: number | null
  currency: string | null
  reason: string | null
  evidenceDueAt: Date | null
  openedAt: Date
  closedAt: Date | null
  lastProviderEventId: string
  lastProviderEventCreatedAt: Date | null
  metadata: unknown
}>

type ProviderDisputeCreateData = Readonly<{
  studioId: string
  providerAccountId: string
  paymentId: string
  providerDisputeId: string
  providerPaymentId: string
  status: PaymentDisputeStatus
  providerStatus: string
  providerEventType: string
  amountMinor: number | null
  currency: string | null
  reason: string | null
  evidenceDueAt: Date | null
  openedAt: Date
  closedAt: Date | null
  lastProviderEventId: string
  lastProviderEventCreatedAt: Date | null
  metadata: Readonly<Record<string, unknown>>
}>

type ProviderDisputeUpdateData = Omit<
  ProviderDisputeCreateData,
  | "studioId"
  | "providerAccountId"
  | "paymentId"
  | "providerDisputeId"
  | "providerPaymentId"
  | "openedAt"
>

export type ProviderDisputeUpsertPlan =
  | Readonly<{
      kind: "CREATE"
      create: ProviderDisputeCreateData
      reviewReason: null
    }>
  | Readonly<{
      kind: "UPDATE"
      update: ProviderDisputeUpdateData
      reviewReason: "EVENT_ORDER_UNKNOWN" | null
    }>
  | Readonly<{ kind: "IGNORE_DUPLICATE"; reviewReason: null }>
  | Readonly<{ kind: "IGNORE_STALE"; reviewReason: null }>

function validDate(value: Date, label: string) {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new ProviderDisputeLedgerError(`${label} is invalid`)
  }
  return new Date(value)
}

function mergedMetadata(
  existing: unknown,
  event: NormalizedProviderDisputeEvent,
  reviewReason: "EVENT_ORDER_UNKNOWN" | null
) {
  const current = isPlainObject(existing) ? existing : {}
  return Object.freeze({
    ...current,
    disputeNormalization: Object.freeze({
      version: 1,
      provider: event.provider,
      providerStatusRecognized: event.status !== "UNKNOWN",
      providerPaymentIdHint: event.providerPaymentIdHint,
      localPaymentIdHint: event.localPaymentIdHint,
      reviewReason,
    }),
  })
}

function closedAtFor(
  status: PaymentDisputeStatus,
  eventAt: Date | null,
  observedAt: Date,
  openedAt: Date
) {
  if (!TERMINAL_STATUSES.has(status)) return null
  const candidate = eventAt || observedAt
  return new Date(Math.max(candidate.getTime(), openedAt.getTime()))
}

/**
 * Produces a persistence plan after the caller has resolved the exact local
 * payment and merchant account. It never calls Prisma or a provider. A newer
 * unknown state, or an event whose order cannot be proved, reopens the local
 * ledger as UNKNOWN so account retirement remains blocked.
 */
export function planProviderDisputeUpsert(input: {
  scope: ProviderDisputeLedgerScope
  event: NormalizedProviderDisputeEvent
  existing: ExistingProviderDispute | null
  observedAt: Date
}): ProviderDisputeUpsertPlan {
  const observedAt = validDate(input.observedAt, "Dispute observation time")
  const scope = {
    studioId: cleanIdentifier(input.scope.studioId, "Studio id"),
    providerAccountId: cleanIdentifier(
      input.scope.providerAccountId,
      "Provider account id"
    ),
    paymentId: cleanIdentifier(input.scope.paymentId, "Payment id"),
    providerPaymentId: cleanIdentifier(
      input.scope.providerPaymentId,
      "Provider payment id"
    ),
    accountScopeId: cleanIdentifier(
      input.scope.accountScopeId,
      "Provider account scope"
    ),
    providerPaymentReferences: Object.freeze(
      input.scope.providerPaymentReferences.map((reference) =>
        cleanIdentifier(reference, "Provider payment reference")
      )
    ),
  }
  if (
    input.scope.provider !== input.event.provider ||
    scope.accountScopeId !== input.event.accountScopeId
  ) {
    throw new ProviderDisputeLedgerError(
      "Dispute event does not belong to the resolved provider account"
    )
  }
  if (!scope.providerPaymentReferences.includes(scope.providerPaymentId)) {
    throw new ProviderDisputeLedgerError(
      "Canonical provider payment id is not a resolved payment reference"
    )
  }
  const localPaymentMatches = input.event.localPaymentIdHint === scope.paymentId
  const providerPaymentMatches = Boolean(
    input.event.providerPaymentIdHint &&
      scope.providerPaymentReferences.includes(input.event.providerPaymentIdHint)
  )
  if (!localPaymentMatches && !providerPaymentMatches) {
    throw new ProviderDisputeLedgerError(
      "Dispute event lacks an exact resolved payment identity"
    )
  }

  const eventAt = input.event.providerCreatedAt
    ? validDate(input.event.providerCreatedAt, "Provider dispute event time")
    : null

  if (!input.existing) {
    const openedAt = eventAt || observedAt
    return Object.freeze({
      kind: "CREATE" as const,
      create: Object.freeze({
        studioId: scope.studioId,
        providerAccountId: scope.providerAccountId,
        paymentId: scope.paymentId,
        providerDisputeId: input.event.providerDisputeId,
        providerPaymentId: scope.providerPaymentId,
        status: input.event.status,
        providerStatus: input.event.providerStatus,
        providerEventType: input.event.providerEventType,
        amountMinor: input.event.amountMinor,
        currency: input.event.currency,
        reason: input.event.reason,
        evidenceDueAt: input.event.evidenceDueAt,
        openedAt,
        closedAt: closedAtFor(
          input.event.status,
          eventAt,
          observedAt,
          openedAt
        ),
        lastProviderEventId: input.event.providerEventId,
        lastProviderEventCreatedAt: eventAt,
        metadata: mergedMetadata(null, input.event, null),
      }),
      reviewReason: null,
    })
  }

  const existing = input.existing
  if (
    existing.studioId !== scope.studioId ||
    existing.providerAccountId !== scope.providerAccountId ||
    existing.paymentId !== scope.paymentId ||
    existing.providerDisputeId !== input.event.providerDisputeId ||
    existing.providerPaymentId !== scope.providerPaymentId
  ) {
    throw new ProviderDisputeLedgerError(
      "Existing dispute identity does not match the resolved payment scope"
    )
  }
  if (existing.lastProviderEventId === input.event.providerEventId) {
    return Object.freeze({
      kind: "IGNORE_DUPLICATE" as const,
      reviewReason: null,
    })
  }

  const previousEventAt = existing.lastProviderEventCreatedAt
    ? validDate(
        existing.lastProviderEventCreatedAt,
        "Stored provider dispute event time"
      )
    : null
  if (
    previousEventAt &&
    eventAt &&
    eventAt.getTime() < previousEventAt.getTime()
  ) {
    return Object.freeze({ kind: "IGNORE_STALE" as const, reviewReason: null })
  }
  const orderUnknown =
    !previousEventAt ||
    !eventAt ||
    eventAt.getTime() === previousEventAt.getTime()
  const nextStatus = orderUnknown ? "UNKNOWN" : input.event.status
  const reviewReason = orderUnknown ? "EVENT_ORDER_UNKNOWN" : null
  const openedAt = validDate(existing.openedAt, "Stored dispute open time")

  return Object.freeze({
    kind: "UPDATE" as const,
    update: Object.freeze({
      status: nextStatus,
      providerStatus: input.event.providerStatus,
      providerEventType: input.event.providerEventType,
      amountMinor: input.event.amountMinor ?? existing.amountMinor,
      currency: input.event.currency ?? existing.currency,
      reason: input.event.reason ?? existing.reason,
      evidenceDueAt: input.event.evidenceDueAt ?? existing.evidenceDueAt,
      closedAt: closedAtFor(nextStatus, eventAt, observedAt, openedAt),
      lastProviderEventId: input.event.providerEventId,
      lastProviderEventCreatedAt: eventAt,
      metadata: mergedMetadata(existing.metadata, input.event, reviewReason),
    }),
    reviewReason,
  })
}
