export const SUBSCRIPTION_RECONCILIATION_VERSION = 2

const MAX_MISSED_CYCLES = 240
const SUCCESSFUL_PAYMENT_STATUSES = new Set(["SUCCEEDED"])
const SETTLED_PAYMENT_STATUSES = new Set([
  "SUCCEEDED",
  "PARTIALLY_REFUNDED",
  "REFUNDED",
])
const REFUNDED_PAYMENT_STATUSES = new Set([
  "PARTIALLY_REFUNDED",
  "REFUNDED",
])
const TERMINAL_PLAN_STATUSES = new Set([
  "cancelled",
  "canceled",
  "ended",
  "expired",
  "inactive",
  "refunded",
])
const PAYMENT_ACTION_STATUSES = new Set([
  "authentication_required",
  "manual_review",
  "past_due",
  "payment_method_required",
  "pending_payment",
  "unpaid",
])
const CURRENT_PROVIDER_AGREEMENT_STATUSES = new Set([
  "PENDING",
  "ACTIVE",
  "PAUSED",
  "BROKEN",
])

type DateLike = Date | string

export type ReconciliationPaymentInput = {
  id: string
  amount: number
  currency: string
  status: string
  createdAt: DateLike
  stripePaymentIntentId?: string | null
  stripeConnectedAccountId?: string | null
  stripeProcessor?: string | null
  amountMinor?: number | null
  provider?: string | null
  providerSessionId?: string | null
  providerTransactionId?: string | null
  providerChargeId?: string | null
  providerAccount?: ReconciliationProviderAccountInput | null
  providerCustomerRef?: ReconciliationProviderCustomerInput | null
  providerPaymentMethodRef?: ReconciliationProviderPaymentMethodInput | null
}

export type ReconciliationProviderAccountInput = {
  id: string
  provider: string
  externalMerchantAccountId: string
  status: string
}

export type ReconciliationProviderCustomerInput = {
  id: string
  externalCustomerId: string
  status: string
}

export type ReconciliationProviderPaymentMethodInput = {
  id: string
  externalPaymentMethodId: string
  status: string
  reusable?: boolean | null
}

export type ReconciliationStoredPaymentMandateInput = {
  id: string
  externalMandateId?: string | null
  usage: string
  status: string
}

export type ReconciliationPaymentOperationInput = {
  id: string
  type: string
  status: string
  providerResourceId?: string | null
  providerRequestId?: string | null
  amountMinor?: number | null
  currency?: string | null
  lastAttemptAt?: DateLike | null
  nextRetryAt?: DateLike | null
  completedAt?: DateLike | null
  lastErrorCode?: string | null
  createdAt: DateLike
  updatedAt: DateLike
  providerAccount: ReconciliationProviderAccountInput
  providerBillingAgreement?: { id: string } | null
  payment?: ReconciliationPaymentInput | null
}

export type ReconciliationProviderBillingAgreementInput = {
  id: string
  version: number
  billingMode: string
  externalSubscriptionId?: string | null
  status: string
  effectiveFrom?: DateLike | null
  effectiveUntil?: DateLike | null
  currentPeriodStart?: DateLike | null
  currentPeriodEnd?: DateLike | null
  cancelAtPeriodEnd: boolean
  canceledAt?: DateLike | null
  createdAt: DateLike
  updatedAt: DateLike
  providerAccount: ReconciliationProviderAccountInput
  providerCustomer: ReconciliationProviderCustomerInput
  providerPaymentMethod?: ReconciliationProviderPaymentMethodInput | null
  storedPaymentMandate?: ReconciliationStoredPaymentMandateInput | null
  operations: ReconciliationPaymentOperationInput[]
}

export type ReconciliationBillingAttemptInput = {
  id: string
  billingPeriodStart: DateLike
  billingPeriodEnd?: DateLike | null
  attemptNumber: number
  scheduledFor: DateLike
  attemptedAt?: DateLike | null
  completedAt?: DateLike | null
  status: string
  declineCode?: string | null
  errorCode?: string | null
  outcomeType?: string | null
  failureBucket?: string | null
  retryDecision?: string | null
  stripePaymentIntentId?: string | null
  stripeChargeId?: string | null
  memberNotificationSentAt?: DateLike | null
  payment?: ReconciliationPaymentInput | null
  paymentOperation?: ReconciliationPaymentOperationInput | null
  providerBillingAgreement?: { id: string } | null
}

export type ReconciliationCreditGrantInput = {
  id: string
  kind: string
  status: string
  totalCredits: number
  remainingCredits: number
  startsAt: DateLike
  expiresAt?: DateLike | null
  grantedAt: DateLike
  paymentId?: string | null
  payment?: ReconciliationPaymentInput | null
}

export type ReconciliationCreditLedgerInput = {
  id: string
  delta: number
  reason: string
  createdAt: DateLike
  bookingId?: string | null
  booking?: {
    id: string
    status: string
    classSession: {
      startTime: DateLike
      location?: { id: string; name: string } | null
    }
  } | null
}

export type ReconciliationBookingPlanInput = {
  id: string
  kind: string
  status: string
  title: string
  autoRenew: boolean
  creditsPerRenewal?: number | null
  creditsPerInterval?: number | null
  pricePerCycle?: number | null
  currency: string
  billingInterval?: string | null
  billingIntervalCount?: number | null
  startDate?: DateLike | null
  endDate?: DateLike | null
  currentIntervalStart?: DateLike | null
  currentIntervalEnd?: DateLike | null
  nextChargeAt?: DateLike | null
  lastBillingAttemptAt?: DateLike | null
  failedBillingAt?: DateLike | null
  billingFailureMessage?: string | null
  stripeSubscriptionId?: string | null
  stripePaymentMethodId?: string | null
  stripeConnectedAccountId?: string | null
  stripeCustomerId?: string | null
  stripeProcessor?: string | null
  locationId?: string | null
  locationName?: string | null
  source?: string | null
  sourceFile?: string | null
  sourceRow?: number | null
  lastRenewedAt?: DateLike | null
  cancelledAt?: DateLike | null
  createdAt: DateLike
  updatedAt: DateLike
  studio: { id: string; name: string; subdomain: string }
  client: {
    id: string
    email: string
    firstName: string
    lastName: string
    isActive: boolean
    credits: number
  }
  billingAttempts: ReconciliationBillingAttemptInput[]
  creditGrants: ReconciliationCreditGrantInput[]
  creditLedger: ReconciliationCreditLedgerInput[]
  providerBillingAgreements?: ReconciliationProviderBillingAgreementInput[]
}

type ReconciliationPersonInput = {
  id: string
  email: string
  firstName: string
  lastName: string
}

export type ReconciliationVaultSubscriberInput = {
  id: string
  status: string
  interval: string
  startedAt: DateLike
  currentPeriodStart: DateLike
  currentPeriodEnd: DateLike
  cancelledAt?: DateLike | null
  stripeSubscriptionId?: string | null
  stripeConnectedAccountId?: string | null
  stripeProcessor?: string | null
  paidAmount?: number | null
  createdAt: DateLike
  updatedAt: DateLike
  providerBillingAgreements?: ReconciliationProviderBillingAgreementInput[]
  client?: ReconciliationPersonInput | null
  teacher?: { id: string; user: ReconciliationPersonInput } | null
  user?: ReconciliationPersonInput | null
  plan: {
    id: string
    name: string
    currency: string
    studio: { id: string; name: string; subdomain: string }
  }
}

export type ReconciliationVaultBundleSubscriptionInput = {
  id: string
  status: string
  startedAt: DateLike
  currentPeriodStart: DateLike
  currentPeriodEnd: DateLike
  cancelledAt?: DateLike | null
  stripeSubscriptionId?: string | null
  providerBillingAgreements?: ReconciliationProviderBillingAgreementInput[]
  client?: ReconciliationPersonInput | null
  teacher?: { id: string; user: ReconciliationPersonInput } | null
  user?: ReconciliationPersonInput | null
  bundle: {
    id: string
    title: string
    currency: string
    subscriptionInterval?: string | null
    studio: { id: string; name: string; subdomain: string }
  }
}

export type SubscriptionReconciliationInput = {
  asOf: DateLike
  studioFilter: string | null
  includePersonalData: boolean
  bookingPlans: ReconciliationBookingPlanInput[]
  vaultSubscribers: ReconciliationVaultSubscriberInput[]
  vaultBundleSubscriptions: ReconciliationVaultBundleSubscriptionInput[]
}

type MissedCycleAssessment = {
  count: number | null
  firstDueAt: string | null
  lastDueAt: string | null
  nextUndueAt: string | null
  truncated: boolean
  basis:
    | "LOCAL_SCHEDULE"
    | "BALANCE_TRIGGERED_NOT_SCHEDULED"
    | "NOT_EXPECTED_TO_RENEW"
    | "PROVIDER_MANAGED_NOT_QUERIED"
    | "MISSING_OR_INVALID_SCHEDULE"
}

function normalizedStatus(status: string | null | undefined) {
  return String(status || "unknown").trim().toLowerCase()
}

function dateValue(value: DateLike | null | undefined) {
  if (!value) return null
  const parsed = value instanceof Date ? new Date(value) : new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function iso(value: DateLike | null | undefined) {
  return dateValue(value)?.toISOString() || null
}

function addBillingInterval(start: Date, interval: string, count: number) {
  const next = new Date(start)
  if (interval === "month") {
    next.setUTCMonth(next.getUTCMonth() + count)
  } else if (interval === "week") {
    next.setUTCDate(next.getUTCDate() + count * 7)
  } else {
    return null
  }
  return next.getTime() > start.getTime() ? next : null
}

export function calculateMissedCycles(input: {
  asOf: DateLike
  nextChargeAt?: DateLike | null
  billingInterval?: string | null
  billingIntervalCount?: number | null
  expectedToRenew: boolean
  isProviderManaged: boolean
  isBalanceTriggeredPack: boolean
}): MissedCycleAssessment {
  if (!input.expectedToRenew) {
    return {
      count: 0,
      firstDueAt: null,
      lastDueAt: null,
      nextUndueAt: iso(input.nextChargeAt),
      truncated: false,
      basis: "NOT_EXPECTED_TO_RENEW",
    }
  }
  if (input.isBalanceTriggeredPack) {
    return {
      count: null,
      firstDueAt: null,
      lastDueAt: null,
      nextUndueAt: null,
      truncated: false,
      basis: "BALANCE_TRIGGERED_NOT_SCHEDULED",
    }
  }
  if (input.isProviderManaged) {
    return {
      count: null,
      firstDueAt: null,
      lastDueAt: null,
      nextUndueAt: iso(input.nextChargeAt),
      truncated: false,
      basis: "PROVIDER_MANAGED_NOT_QUERIED",
    }
  }

  const asOf = dateValue(input.asOf)
  const firstDue = dateValue(input.nextChargeAt)
  const interval = String(input.billingInterval || "").toLowerCase()
  const rawCount = Number(input.billingIntervalCount)
  const intervalCount = Number.isFinite(rawCount) && rawCount > 0
    ? Math.round(rawCount)
    : 0
  if (!asOf || !firstDue || !["week", "month"].includes(interval) || intervalCount < 1) {
    return {
      count: null,
      firstDueAt: iso(input.nextChargeAt),
      lastDueAt: null,
      nextUndueAt: null,
      truncated: false,
      basis: "MISSING_OR_INVALID_SCHEDULE",
    }
  }

  if (firstDue > asOf) {
    return {
      count: 0,
      firstDueAt: null,
      lastDueAt: null,
      nextUndueAt: firstDue.toISOString(),
      truncated: false,
      basis: "LOCAL_SCHEDULE",
    }
  }

  let count = 0
  let cursor = firstDue
  let lastDue: Date | null = null
  while (cursor <= asOf && count < MAX_MISSED_CYCLES) {
    count += 1
    lastDue = cursor
    const next = addBillingInterval(cursor, interval, intervalCount)
    if (!next) break
    cursor = next
  }

  return {
    count,
    firstDueAt: firstDue.toISOString(),
    lastDueAt: lastDue?.toISOString() || null,
    nextUndueAt: cursor > asOf ? cursor.toISOString() : null,
    truncated: cursor <= asOf,
    basis: "LOCAL_SCHEDULE",
  }
}

function maskEmail(email: string) {
  const normalized = email.trim()
  const at = normalized.lastIndexOf("@")
  if (at <= 0) return "redacted"
  return `${normalized[0] || "*"}***@${normalized.slice(at + 1)}`
}

function personOutput(
  person: ReconciliationPersonInput | null | undefined,
  includePersonalData: boolean,
) {
  if (!person) return null
  return {
    id: person.id,
    email: includePersonalData ? person.email : maskEmail(person.email),
    name: includePersonalData ? `${person.firstName} ${person.lastName}`.trim() : null,
  }
}

function planPrimaryClassification(
  plan: ReconciliationBookingPlanInput,
  billingMode: string,
) {
  const kind = plan.kind.toUpperCase()
  if (billingMode === "PROVIDER_MANAGED") return "PROVIDER_MANAGED_BOOKING_PLAN"
  if (kind === "MEMBERSHIP") return "INTERNAL_MEMBERSHIP"
  if (kind === "PACK" && plan.autoRenew) return "AUTO_RENEW_PACK"
  if (kind === "PACK") return "NON_RENEWING_PACK"
  if (kind === "WEEKLY") return "LEGACY_WEEKLY_PLAN"
  if (kind === "RECURRING") return "LEGACY_RECURRING_PLAN"
  if (kind === "CLASS_PACK") return "LEGACY_CLASS_PACK"
  if (kind === "VAULT") return "LEGACY_VAULT_PLAN"
  return "OTHER_BOOKING_PLAN"
}

function isImportedPlan(plan: ReconciliationBookingPlanInput) {
  const source = `${plan.source || ""} ${plan.sourceFile || ""}`.toLowerCase()
  return Boolean(plan.sourceFile || plan.sourceRow !== null && plan.sourceRow !== undefined || source.includes("import"))
}

function deduplicatedLinkedPayments(plan: ReconciliationBookingPlanInput) {
  const payments = new Map<string, ReconciliationPaymentInput>()
  for (const attempt of plan.billingAttempts) {
    if (attempt.payment) payments.set(attempt.payment.id, attempt.payment)
  }
  for (const grant of plan.creditGrants) {
    if (grant.payment) payments.set(grant.payment.id, grant.payment)
  }
  for (const operation of collectProviderOperations(
    plan.providerBillingAgreements || [],
    plan.billingAttempts,
  )) {
    if (operation.payment) payments.set(operation.payment.id, operation.payment)
  }
  return Array.from(payments.values())
}

function latestByDate<T>(records: T[], readDate: (record: T) => DateLike | null | undefined) {
  return records.reduce<T | null>((latest, record) => {
    if (!latest) return record
    const latestDate = dateValue(readDate(latest))
    const recordDate = dateValue(readDate(record))
    return recordDate && (!latestDate || recordDate > latestDate) ? record : latest
  }, null)
}

function earliestByDate<T>(records: T[], readDate: (record: T) => DateLike | null | undefined) {
  return records.reduce<T | null>((earliest, record) => {
    if (!earliest) return record
    const earliestDate = dateValue(readDate(earliest))
    const recordDate = dateValue(readDate(record))
    return recordDate && (!earliestDate || recordDate < earliestDate) ? record : earliest
  }, null)
}

function upper(value: string | null | undefined) {
  return String(value || "UNKNOWN").trim().toUpperCase()
}

function collectProviderOperations(
  agreements: ReconciliationProviderBillingAgreementInput[],
  attempts: ReconciliationBillingAttemptInput[] = [],
) {
  const operations = new Map<string, ReconciliationPaymentOperationInput>()
  for (const agreement of agreements) {
    for (const operation of agreement.operations || []) operations.set(operation.id, operation)
  }
  for (const attempt of attempts) {
    if (attempt.paymentOperation) operations.set(attempt.paymentOperation.id, attempt.paymentOperation)
  }
  return Array.from(operations.values()).sort((left, right) => {
    const leftTime = dateValue(left.createdAt)?.getTime() || 0
    const rightTime = dateValue(right.createdAt)?.getTime() || 0
    return leftTime - rightTime || left.id.localeCompare(right.id)
  })
}

function selectProviderBillingAgreement(
  agreements: ReconciliationProviderBillingAgreementInput[],
) {
  const ordered = [...agreements].sort((left, right) => {
    if (left.version !== right.version) return right.version - left.version
    const leftTime = dateValue(left.updatedAt)?.getTime() || 0
    const rightTime = dateValue(right.updatedAt)?.getTime() || 0
    return rightTime - leftTime || left.id.localeCompare(right.id)
  })
  const current = ordered.filter((agreement) =>
    CURRENT_PROVIDER_AGREEMENT_STATUSES.has(upper(agreement.status)),
  )
  return {
    selected: current[0] || ordered[0] || null,
    currentCount: current.length,
    ambiguous: current.length > 1,
  }
}

function resolveBillingAuthority(input: {
  agreements: ReconciliationProviderBillingAgreementInput[]
  legacyStripeSubscriptionId?: string | null
  hasLocalRenewalSchedule: boolean
}) {
  const selection = selectProviderBillingAgreement(input.agreements)
  const selectedMode = upper(selection.selected?.billingMode)
  if (selection.ambiguous || (selection.selected && !["CURRENT_SCHEDULED", "PROVIDER_MANAGED"].includes(selectedMode))) {
    return {
      ...selection,
      mode: "UNKNOWN" as const,
      source: "AMBIGUOUS_OR_INVALID_PROVIDER_AGREEMENT" as const,
    }
  }
  if (selection.selected) {
    return {
      ...selection,
      mode: selectedMode as "CURRENT_SCHEDULED" | "PROVIDER_MANAGED",
      source: "PROVIDER_BILLING_AGREEMENT" as const,
    }
  }
  if (input.legacyStripeSubscriptionId) {
    return {
      ...selection,
      mode: "PROVIDER_MANAGED" as const,
      source: "LEGACY_STRIPE_SUBSCRIPTION_REFERENCE" as const,
    }
  }
  return {
    ...selection,
    mode: input.hasLocalRenewalSchedule ? "CURRENT_SCHEDULED" as const : "NOT_APPLICABLE" as const,
    source: input.hasLocalRenewalSchedule
      ? "LEGACY_LOCAL_SCHEDULE" as const
      : "NO_RENEWAL_AUTHORITY" as const,
  }
}

function providerReferences(
  agreement: ReconciliationProviderBillingAgreementInput | null,
  legacy: {
    stripeSubscriptionId?: string | null
    stripePaymentMethodId?: string | null
    stripeConnectedAccountId?: string | null
    stripeCustomerId?: string | null
    stripeProcessor?: string | null
  } = {},
) {
  if (agreement) {
    return {
      source: "PROVIDER_BILLING_AGREEMENT" as const,
      provider: agreement.providerAccount.provider,
      processor: null,
      providerAccountId: agreement.providerAccount.id,
      externalMerchantAccountId: agreement.providerAccount.externalMerchantAccountId,
      providerAccountStatus: agreement.providerAccount.status,
      providerCustomerId: agreement.providerCustomer.id,
      externalCustomerId: agreement.providerCustomer.externalCustomerId,
      providerCustomerStatus: agreement.providerCustomer.status,
      providerPaymentMethodId: agreement.providerPaymentMethod?.id || null,
      externalPaymentMethodId: agreement.providerPaymentMethod?.externalPaymentMethodId || null,
      providerPaymentMethodStatus: agreement.providerPaymentMethod?.status || null,
      billingAgreementId: agreement.id,
      externalSubscriptionId: agreement.externalSubscriptionId || null,
      storedPaymentMandateId: agreement.storedPaymentMandate?.id || null,
      externalMandateId: agreement.storedPaymentMandate?.externalMandateId || null,
      storedPaymentMandateStatus: agreement.storedPaymentMandate?.status || null,
      // Compatibility aliases for the original v1 report. Explicit local and
      // external fields above should be preferred by new consumers.
      accountId: agreement.providerAccount.externalMerchantAccountId,
      customerId: agreement.providerCustomer.externalCustomerId,
      paymentMethodId: agreement.providerPaymentMethod?.externalPaymentMethodId || null,
      subscriptionId: agreement.externalSubscriptionId || null,
    }
  }
  const hasLegacyReference = Boolean(
    legacy.stripeSubscriptionId ||
    legacy.stripePaymentMethodId ||
    legacy.stripeConnectedAccountId ||
    legacy.stripeCustomerId,
  )
  return {
    source: hasLegacyReference ? "LEGACY_STRIPE_FIELDS" as const : "NONE" as const,
    provider: hasLegacyReference ? "STRIPE" : null,
    processor: legacy.stripeProcessor || null,
    providerAccountId: null,
    externalMerchantAccountId: legacy.stripeConnectedAccountId || null,
    providerAccountStatus: null,
    providerCustomerId: null,
    externalCustomerId: legacy.stripeCustomerId || null,
    providerCustomerStatus: null,
    providerPaymentMethodId: null,
    externalPaymentMethodId: legacy.stripePaymentMethodId || null,
    providerPaymentMethodStatus: null,
    billingAgreementId: null,
    externalSubscriptionId: legacy.stripeSubscriptionId || null,
    storedPaymentMandateId: null,
    externalMandateId: null,
    storedPaymentMandateStatus: null,
    accountId: legacy.stripeConnectedAccountId || null,
    customerId: legacy.stripeCustomerId || null,
    paymentMethodId: legacy.stripePaymentMethodId || null,
    subscriptionId: legacy.stripeSubscriptionId || null,
  }
}

function operationOutput(operation: ReconciliationPaymentOperationInput) {
  return {
    id: operation.id,
    type: operation.type,
    status: operation.status,
    provider: operation.providerAccount.provider,
    providerAccountId: operation.providerAccount.id,
    externalMerchantAccountId: operation.providerAccount.externalMerchantAccountId,
    billingAgreementId: operation.providerBillingAgreement?.id || null,
    providerResourceId: operation.providerResourceId || null,
    providerRequestId: operation.providerRequestId || null,
    amountMinor: operation.amountMinor ?? null,
    currency: operation.currency || null,
    lastAttemptAt: iso(operation.lastAttemptAt),
    nextRetryAt: iso(operation.nextRetryAt),
    completedAt: iso(operation.completedAt),
    lastErrorCode: operation.lastErrorCode || null,
    createdAt: iso(operation.createdAt),
    updatedAt: iso(operation.updatedAt),
    paymentId: operation.payment?.id || null,
  }
}

function agreementOutput(agreement: ReconciliationProviderBillingAgreementInput) {
  const operations = collectProviderOperations([agreement])
  return {
    id: agreement.id,
    version: agreement.version,
    billingMode: agreement.billingMode,
    status: agreement.status,
    externalSubscriptionId: agreement.externalSubscriptionId || null,
    effectiveFrom: iso(agreement.effectiveFrom),
    effectiveUntil: iso(agreement.effectiveUntil),
    currentPeriodStart: iso(agreement.currentPeriodStart),
    currentPeriodEnd: iso(agreement.currentPeriodEnd),
    cancelAtPeriodEnd: agreement.cancelAtPeriodEnd,
    canceledAt: iso(agreement.canceledAt),
    providerReferences: providerReferences(agreement),
    operations: operations.map(operationOutput),
  }
}

function paymentOutput(payment: ReconciliationPaymentInput | null) {
  if (!payment) return null
  return {
    id: payment.id,
    amount: payment.amount,
    amountMinor: payment.amountMinor ?? null,
    currency: payment.currency,
    currentStatus: payment.status,
    createdAt: iso(payment.createdAt),
    provider:
      payment.provider ||
      payment.providerAccount?.provider ||
      (payment.stripePaymentIntentId ? "STRIPE" : null),
    providerSessionId: payment.providerSessionId || null,
    providerTransactionId: payment.providerTransactionId || null,
    providerChargeId: payment.providerChargeId || null,
    providerAccountId: payment.providerAccount?.id || null,
    externalMerchantAccountId:
      payment.providerAccount?.externalMerchantAccountId || payment.stripeConnectedAccountId || null,
    providerCustomerId: payment.providerCustomerRef?.id || null,
    externalCustomerId: payment.providerCustomerRef?.externalCustomerId || null,
    providerPaymentMethodId: payment.providerPaymentMethodRef?.id || null,
    externalPaymentMethodId:
      payment.providerPaymentMethodRef?.externalPaymentMethodId || null,
    paymentIntentId: payment.stripePaymentIntentId || null,
    accountId: payment.stripeConnectedAccountId || null,
    processor: payment.stripeProcessor || null,
  }
}

function providerBillingState(input: {
  authorityMode: string
  authoritySource: string
  selectedAgreement: ReconciliationProviderBillingAgreementInput | null
  operations: ReconciliationPaymentOperationInput[]
  attempts?: ReconciliationBillingAttemptInput[]
  localStatus: string
}) {
  const outcomeUnknown = input.operations.some((operation) => upper(operation.status) === "OUTCOME_UNKNOWN") ||
    (input.attempts || []).some((attempt) =>
      upper(attempt.retryDecision) === "PROVIDER_OUTCOME_UNKNOWN" ||
      upper(attempt.outcomeType) === "OUTCOME_UNKNOWN",
    )
  const agreementStatus = upper(input.selectedAgreement?.status)
  const localStatus = upper(input.localStatus)
  if (outcomeUnknown) return "OUTCOME_UNKNOWN" as const
  if (agreementStatus === "BROKEN" || localStatus === "BROKEN") return "BROKEN" as const
  if (agreementStatus === "PAUSED" || localStatus === "PAUSED") return "PAUSED" as const
  if (input.authorityMode === "UNKNOWN") return "UNKNOWN" as const
  if (input.authoritySource === "LEGACY_STRIPE_SUBSCRIPTION_REFERENCE") return "UNKNOWN" as const
  if (input.selectedAgreement) {
    if (["ACTIVE", "PENDING", "CANCELED", "SUPERSEDED"].includes(agreementStatus)) {
      return agreementStatus as "ACTIVE" | "PENDING" | "CANCELED" | "SUPERSEDED"
    }
    return "UNKNOWN" as const
  }
  return input.authorityMode === "CURRENT_SCHEDULED" ? "LOCAL_SCHEDULED" as const : "NOT_APPLICABLE" as const
}

function buildBookingPlanRecord(
  plan: ReconciliationBookingPlanInput,
  asOf: Date,
  includePersonalData: boolean,
) {
  const status = normalizedStatus(plan.status)
  const imported = isImportedPlan(plan)
  const inactiveOrCancelled = TERMINAL_PLAN_STATUSES.has(status) || Boolean(plan.cancelledAt)
  const agreements = plan.providerBillingAgreements || []
  const authority = resolveBillingAuthority({
    agreements,
    legacyStripeSubscriptionId: plan.stripeSubscriptionId,
    hasLocalRenewalSchedule: plan.autoRenew,
  })
  const selectedAgreementStatus = upper(authority.selected?.status)
  const expectedToRenew = plan.autoRenew &&
    !inactiveOrCancelled &&
    status !== "ending" &&
    status !== "paused" &&
    selectedAgreementStatus !== "PAUSED" &&
    !["CANCELED", "SUPERSEDED"].includes(selectedAgreementStatus)
  const isProviderManaged = authority.mode === "PROVIDER_MANAGED" || authority.mode === "UNKNOWN"
  const primaryClassification = planPrimaryClassification(plan, authority.mode)
  const isBalanceTriggeredPack = primaryClassification === "AUTO_RENEW_PACK"
  const providerOperations = collectProviderOperations(agreements, plan.billingAttempts)
  const billingState = providerBillingState({
    authorityMode: authority.mode,
    authoritySource: authority.source,
    selectedAgreement: authority.selected,
    operations: providerOperations,
    attempts: plan.billingAttempts,
    localStatus: plan.status,
  })
  const resolvedProviderReferences = providerReferences(authority.selected, {
    stripeSubscriptionId: plan.stripeSubscriptionId,
    stripePaymentMethodId: plan.stripePaymentMethodId,
    stripeConnectedAccountId: plan.stripeConnectedAccountId,
    stripeCustomerId: plan.stripeCustomerId,
    stripeProcessor: plan.stripeProcessor,
  })
  const attemptsByPeriod = new Map<string, ReconciliationBillingAttemptInput[]>()
  for (const attempt of plan.billingAttempts) {
    const period = iso(attempt.billingPeriodStart)
    if (!period) continue
    attemptsByPeriod.set(period, [...(attemptsByPeriod.get(period) || []), attempt])
  }
  const oldestUnresolvedAttemptPeriod = Array.from(attemptsByPeriod.entries())
    .filter(([, attempts]) => !attempts.some((attempt) => attempt.status.toUpperCase() === "SUCCEEDED"))
    .map(([period]) => period)
    .sort()[0] || null
  // During dunning nextChargeAt is temporarily moved to a retry window. The
  // unpaid billing period remains the correct anchor for counting missed cycles.
  const scheduleAnchor = oldestUnresolvedAttemptPeriod || plan.nextChargeAt
  const missedCycles = calculateMissedCycles({
    asOf,
    nextChargeAt: scheduleAnchor,
    billingInterval: plan.billingInterval,
    billingIntervalCount: plan.billingIntervalCount,
    expectedToRenew,
    isProviderManaged,
    isBalanceTriggeredPack,
  })

  const tags: string[] = []
  if (imported) tags.push("IMPORTED")
  if (inactiveOrCancelled) tags.push("INACTIVE_OR_CANCELLED")
  if (!plan.autoRenew) tags.push("RENEWAL_DISABLED")
  if (PAYMENT_ACTION_STATUSES.has(status)) tags.push("PAYMENT_ACTION_REQUIRED")
  if (!plan.client.isActive) tags.push("CLIENT_INACTIVE")
  if (billingState === "UNKNOWN") tags.push("PROVIDER_STATE_UNKNOWN")
  if (billingState === "PAUSED") tags.push("PROVIDER_BILLING_PAUSED")
  if (billingState === "BROKEN") tags.push("PROVIDER_BILLING_BROKEN")
  if (billingState === "OUTCOME_UNKNOWN") tags.push("PROVIDER_OUTCOME_UNKNOWN")

  const linkedPayments = deduplicatedLinkedPayments(plan)
  const lastSuccessfulPayment = latestByDate(
    linkedPayments.filter((payment) => SUCCESSFUL_PAYMENT_STATUSES.has(payment.status.toUpperCase())),
    (payment) => payment.createdAt,
  )
  const lastSettledPayment = latestByDate(
    linkedPayments.filter((payment) => SETTLED_PAYMENT_STATUSES.has(payment.status.toUpperCase())),
    (payment) => payment.createdAt,
  )
  const lastAttempt = latestByDate(plan.billingAttempts, (attempt) =>
    attempt.attemptedAt || attempt.scheduledFor,
  )

  const countedGrants = plan.creditGrants.filter(
    (grant) => !["VOID", "REFUNDED"].includes(grant.status.toUpperCase()),
  )
  const creditLedgerDebits = plan.creditLedger
    .filter((entry) => entry.delta < 0)
    .reduce((sum, entry) => sum + Math.abs(entry.delta), 0)
  const creditLedgerCredits = plan.creditLedger
    .filter((entry) => entry.delta > 0)
    .reduce((sum, entry) => sum + entry.delta, 0)
  const creditsWithoutSuccessfulPayment = countedGrants
    .filter(
      (grant) =>
        !grant.payment ||
        !SUCCESSFUL_PAYMENT_STATUSES.has(grant.payment.status.toUpperCase()),
    )
    .reduce((sum, grant) => sum + Math.max(0, grant.totalCredits), 0)
  const creditsLinkedToRefundedPayment = countedGrants
    .filter(
      (grant) =>
        grant.payment &&
        REFUNDED_PAYMENT_STATUSES.has(grant.payment.status.toUpperCase()),
    )
    .reduce((sum, grant) => sum + Math.max(0, grant.totalCredits), 0)

  const reservationEntries = plan.creditLedger.filter((entry) => {
    const startTime = dateValue(entry.booking?.classSession.startTime)
    return entry.reason === "membership_future_booking" &&
      Boolean(entry.booking) &&
      entry.booking?.status !== "CANCELLED" &&
      Boolean(startTime && startTime > asOf)
  })
  const reservationBookingIds = Array.from(
    new Set(reservationEntries.map((entry) => entry.booking?.id).filter(Boolean) as string[]),
  )

  const risks: string[] = []
  if ((missedCycles.count || 0) > 0) risks.push("MISSED_LOCAL_BILLING_CYCLES")
  if (missedCycles.truncated) risks.push("MISSED_CYCLE_COUNT_TRUNCATED")
  if (expectedToRenew && !isProviderManaged && !isBalanceTriggeredPack && missedCycles.count === null) {
    risks.push("ACTIVE_RENEWAL_MISSING_VALID_SCHEDULE")
  }
  if (
    expectedToRenew &&
    authority.mode === "CURRENT_SCHEDULED" &&
    !resolvedProviderReferences.externalPaymentMethodId
  ) {
    risks.push("MISSING_SAVED_PAYMENT_METHOD_REFERENCE")
  }
  if (
    expectedToRenew &&
    authority.source === "PROVIDER_BILLING_AGREEMENT" &&
    !resolvedProviderReferences.externalCustomerId
  ) risks.push("MISSING_PROVIDER_CUSTOMER_REFERENCE")
  if (
    expectedToRenew &&
    authority.source === "PROVIDER_BILLING_AGREEMENT" &&
    !resolvedProviderReferences.externalMerchantAccountId
  ) risks.push("MISSING_PROVIDER_ACCOUNT_REFERENCE")
  if (isProviderManaged) risks.push("PROVIDER_SUBSCRIPTION_STATE_NOT_CHECKED")
  if (authority.ambiguous) risks.push("MULTIPLE_CURRENT_PROVIDER_BILLING_AGREEMENTS")
  if (billingState === "UNKNOWN") risks.push("PROVIDER_BILLING_STATE_UNKNOWN")
  if (billingState === "PAUSED") risks.push("PROVIDER_BILLING_PAUSED")
  if (billingState === "BROKEN") risks.push("PROVIDER_BILLING_BROKEN")
  if (billingState === "OUTCOME_UNKNOWN") risks.push("PROVIDER_OPERATION_OUTCOME_UNKNOWN")
  if (lastAttempt && ["FAILED", "PROCESSING", "SCHEDULED"].includes(lastAttempt.status.toUpperCase())) {
    risks.push("LATEST_BILLING_ATTEMPT_NOT_SUCCEEDED")
  }
  if (creditsWithoutSuccessfulPayment > 0 && !imported) {
    risks.push("CREDITS_WITHOUT_LINKED_SUCCESSFUL_PAYMENT")
  }
  if (creditsLinkedToRefundedPayment > 0 && !imported) {
    risks.push("CREDITS_LINKED_TO_REFUNDED_PAYMENT")
  }
  if (reservationBookingIds.length > 0 && ((missedCycles.count || 0) > 0 || PAYMENT_ACTION_STATUSES.has(status))) {
    risks.push("FUTURE_RESERVATIONS_EXPOSED_TO_BILLING_FAILURE")
  }
  if (!plan.client.isActive && expectedToRenew) risks.push("INACTIVE_CLIENT_WITH_RENEWAL_ENABLED")

  return {
    recordType: "BOOKING_PLAN" as const,
    id: plan.id,
    primaryClassification,
    tags,
    studio: plan.studio,
    client: {
      ...personOutput(plan.client, includePersonalData),
      isActive: plan.client.isActive,
      compatibilityCreditBalance: plan.client.credits,
    },
    plan: {
      kind: plan.kind,
      status: plan.status,
      title: plan.title,
      autoRenew: plan.autoRenew,
      expectedToRenew,
      pricePerCycle: plan.pricePerCycle ?? null,
      currency: plan.currency,
      creditsPerRenewal: plan.creditsPerRenewal ?? null,
      creditsPerInterval: plan.creditsPerInterval ?? null,
      billingInterval: plan.billingInterval ?? null,
      billingIntervalCount: plan.billingIntervalCount ?? null,
      startDate: iso(plan.startDate),
      endDate: iso(plan.endDate),
      currentIntervalStart: iso(plan.currentIntervalStart),
      currentIntervalEnd: iso(plan.currentIntervalEnd),
      nextChargeAt: iso(plan.nextChargeAt),
      reconciliationScheduleAnchor: iso(scheduleAnchor),
      reconciliationScheduleAnchorSource: oldestUnresolvedAttemptPeriod
        ? "OLDEST_UNRESOLVED_BILLING_ATTEMPT"
        : "NEXT_CHARGE_AT",
      lastBillingAttemptAt: iso(plan.lastBillingAttemptAt),
      failedBillingAt: iso(plan.failedBillingAt),
      billingFailureMessage: plan.billingFailureMessage || null,
      lastRenewedAt: iso(plan.lastRenewedAt),
      cancelledAt: iso(plan.cancelledAt),
      source: plan.source || null,
      sourceFile: plan.sourceFile || null,
      sourceRow: plan.sourceRow ?? null,
      locationId: plan.locationId || null,
      locationName: plan.locationName || null,
    },
    billingAuthority: {
      mode: authority.mode,
      source: authority.source,
      state: billingState,
      currentAgreementCount: authority.currentCount,
      selectedAgreementId: authority.selected?.id || null,
      selectedAgreementStatus: authority.selected?.status || null,
    },
    providerReferences: resolvedProviderReferences,
    providerBillingAgreements: agreements.map(agreementOutput),
    providerOperations: providerOperations.map(operationOutput),
    missedCycles,
    lastSuccessfulPayment: paymentOutput(lastSuccessfulPayment),
    lastSettledPayment: paymentOutput(lastSettledPayment),
    billingAttempts: {
      count: plan.billingAttempts.length,
      scheduled: plan.billingAttempts.filter((attempt) => attempt.status === "SCHEDULED").length,
      processing: plan.billingAttempts.filter((attempt) => attempt.status === "PROCESSING").length,
      succeeded: plan.billingAttempts.filter((attempt) => attempt.status === "SUCCEEDED").length,
      failed: plan.billingAttempts.filter((attempt) => attempt.status === "FAILED").length,
      skipped: plan.billingAttempts.filter((attempt) => attempt.status === "SKIPPED").length,
      latest: lastAttempt
        ? {
            id: lastAttempt.id,
            billingPeriodStart: iso(lastAttempt.billingPeriodStart),
            billingPeriodEnd: iso(lastAttempt.billingPeriodEnd),
            attemptNumber: lastAttempt.attemptNumber,
            scheduledFor: iso(lastAttempt.scheduledFor),
            attemptedAt: iso(lastAttempt.attemptedAt),
            status: lastAttempt.status,
            declineCode: lastAttempt.declineCode || null,
            errorCode: lastAttempt.errorCode || null,
            failureBucket: lastAttempt.failureBucket || null,
            retryDecision: lastAttempt.retryDecision || null,
            outcomeType: lastAttempt.outcomeType || null,
            paymentOperationId: lastAttempt.paymentOperation?.id || null,
            providerBillingAgreementId: lastAttempt.providerBillingAgreement?.id || null,
            memberNotificationSentAt: iso(lastAttempt.memberNotificationSentAt),
          }
        : null,
    },
    credits: {
      grantCount: plan.creditGrants.length,
      totalCreditsEverGranted: plan.creditGrants.reduce(
        (sum, grant) => sum + Math.max(0, grant.totalCredits),
        0,
      ),
      currentGrantTotal: countedGrants.reduce((sum, grant) => sum + Math.max(0, grant.totalCredits), 0),
      currentGrantRemaining: countedGrants.reduce((sum, grant) => sum + Math.max(0, grant.remainingCredits), 0),
      ledgerDebits: creditLedgerDebits,
      creditsSpentFromLedger: creditLedgerDebits,
      ledgerCredits: creditLedgerCredits,
      creditsWithoutLinkedSuccessfulPayment: creditsWithoutSuccessfulPayment,
    },
    futureReservations: {
      count: reservationBookingIds.length,
      bookingIds: reservationBookingIds.sort(),
      earliestClassAt: iso(
        earliestByDate(
          reservationEntries,
          (entry) => entry.booking?.classSession.startTime,
        )?.booking?.classSession.startTime,
      ),
    },
    risks,
    reviewInstruction: risks.length > 0
      ? "REVIEW_MANUALLY_DO_NOT_AUTO_CHARGE"
      : "NO_AUTOMATIC_ACTION",
  }
}

function vaultIdentity(
  record: Pick<ReconciliationVaultSubscriberInput, "client" | "teacher" | "user">,
  includePersonalData: boolean,
) {
  if (record.client) return { actorType: "CLIENT", ...personOutput(record.client, includePersonalData) }
  if (record.teacher) return { actorType: "TEACHER", ...personOutput(record.teacher.user, includePersonalData) }
  if (record.user) return { actorType: "USER", ...personOutput(record.user, includePersonalData) }
  return { actorType: "UNKNOWN", id: null, email: null, name: null }
}

function buildVaultSubscriberRecord(
  record: ReconciliationVaultSubscriberInput,
  asOf: Date,
  includePersonalData: boolean,
) {
  const status = normalizedStatus(record.status)
  const inactiveOrCancelled = TERMINAL_PLAN_STATUSES.has(status) || Boolean(record.cancelledAt)
  const periodEnd = dateValue(record.currentPeriodEnd)
  const agreements = record.providerBillingAgreements || []
  const authority = resolveBillingAuthority({
    agreements,
    legacyStripeSubscriptionId: record.stripeSubscriptionId,
    hasLocalRenewalSchedule: !inactiveOrCancelled,
  })
  const providerOperations = collectProviderOperations(agreements)
  const billingState = providerBillingState({
    authorityMode: authority.mode,
    authoritySource: authority.source,
    selectedAgreement: authority.selected,
    operations: providerOperations,
    localStatus: record.status,
  })
  const resolvedProviderReferences = providerReferences(authority.selected, {
    stripeSubscriptionId: record.stripeSubscriptionId,
    stripeConnectedAccountId: record.stripeConnectedAccountId,
    stripeProcessor: record.stripeProcessor,
  })
  const operationPayments = providerOperations
    .map((operation) => operation.payment)
    .filter((payment): payment is ReconciliationPaymentInput => Boolean(payment))
  const lastSuccessfulPayment = latestByDate(
    operationPayments.filter((payment) => SUCCESSFUL_PAYMENT_STATUSES.has(upper(payment.status))),
    (payment) => payment.createdAt,
  )
  const lastSettledPayment = latestByDate(
    operationPayments.filter((payment) => SETTLED_PAYMENT_STATUSES.has(upper(payment.status))),
    (payment) => payment.createdAt,
  )
  const risks = lastSettledPayment ? [] : ["LOCAL_PAYMENT_HISTORY_UNAVAILABLE"]
  if (
    lastSettledPayment &&
    REFUNDED_PAYMENT_STATUSES.has(upper(lastSettledPayment.status))
  ) {
    risks.push("LATEST_SETTLED_PAYMENT_REFUNDED_OR_PARTIAL")
  }
  if (authority.mode === "PROVIDER_MANAGED") risks.push("PROVIDER_SUBSCRIPTION_STATE_NOT_CHECKED")
  if (authority.source === "NO_RENEWAL_AUTHORITY") risks.push("NO_PROVIDER_SUBSCRIPTION_REFERENCE")
  if (!inactiveOrCancelled && periodEnd && periodEnd <= asOf) risks.push("ACTIVE_VAULT_PERIOD_HAS_ENDED")
  if (
    authority.source !== "NO_RENEWAL_AUTHORITY" &&
    !resolvedProviderReferences.externalMerchantAccountId
  ) risks.push("MISSING_PROVIDER_ACCOUNT_REFERENCE")
  if (authority.ambiguous) risks.push("MULTIPLE_CURRENT_PROVIDER_BILLING_AGREEMENTS")
  if (billingState === "UNKNOWN") risks.push("PROVIDER_BILLING_STATE_UNKNOWN")
  if (billingState === "PAUSED") risks.push("PROVIDER_BILLING_PAUSED")
  if (billingState === "BROKEN") risks.push("PROVIDER_BILLING_BROKEN")
  if (billingState === "OUTCOME_UNKNOWN") risks.push("PROVIDER_OPERATION_OUTCOME_UNKNOWN")

  const tags = inactiveOrCancelled ? ["INACTIVE_OR_CANCELLED"] : []
  if (billingState === "UNKNOWN") tags.push("PROVIDER_STATE_UNKNOWN")
  if (billingState === "PAUSED") tags.push("PROVIDER_BILLING_PAUSED")
  if (billingState === "BROKEN") tags.push("PROVIDER_BILLING_BROKEN")
  if (billingState === "OUTCOME_UNKNOWN") tags.push("PROVIDER_OUTCOME_UNKNOWN")

  return {
    recordType: "VAULT_SUBSCRIBER" as const,
    id: record.id,
    primaryClassification: "VAULT_SUBSCRIPTION",
    tags,
    studio: record.plan.studio,
    subscriber: vaultIdentity(record, includePersonalData),
    subscription: {
      planId: record.plan.id,
      title: record.plan.name,
      status: record.status,
      interval: record.interval,
      startedAt: iso(record.startedAt),
      currentPeriodStart: iso(record.currentPeriodStart),
      currentPeriodEnd: iso(record.currentPeriodEnd),
      cancelledAt: iso(record.cancelledAt),
      paidAmount: record.paidAmount ?? null,
      currency: record.plan.currency,
    },
    billingAuthority: {
      mode: authority.mode,
      source: authority.source,
      state: billingState,
      currentAgreementCount: authority.currentCount,
      selectedAgreementId: authority.selected?.id || null,
      selectedAgreementStatus: authority.selected?.status || null,
    },
    providerReferences: resolvedProviderReferences,
    providerBillingAgreements: agreements.map(agreementOutput),
    providerOperations: providerOperations.map(operationOutput),
    lastSuccessfulPayment: paymentOutput(lastSuccessfulPayment),
    lastSettledPayment: paymentOutput(lastSettledPayment),
    paymentHistoryAvailability: lastSettledPayment
      ? "PARTIAL_PROVIDER_OPERATION_RELATION"
      : "UNAVAILABLE_NO_PAYMENT_RELATION",
    risks,
    reviewInstruction: "REVIEW_MANUALLY_DO_NOT_AUTO_CHARGE",
  }
}

function buildVaultBundleRecord(
  record: ReconciliationVaultBundleSubscriptionInput,
  asOf: Date,
  includePersonalData: boolean,
) {
  const status = normalizedStatus(record.status)
  const inactiveOrCancelled = TERMINAL_PLAN_STATUSES.has(status) || Boolean(record.cancelledAt)
  const periodEnd = dateValue(record.currentPeriodEnd)
  const agreements = record.providerBillingAgreements || []
  const authority = resolveBillingAuthority({
    agreements,
    legacyStripeSubscriptionId: record.stripeSubscriptionId,
    hasLocalRenewalSchedule: !inactiveOrCancelled,
  })
  const providerOperations = collectProviderOperations(agreements)
  const billingState = providerBillingState({
    authorityMode: authority.mode,
    authoritySource: authority.source,
    selectedAgreement: authority.selected,
    operations: providerOperations,
    localStatus: record.status,
  })
  const resolvedProviderReferences = providerReferences(authority.selected, {
    stripeSubscriptionId: record.stripeSubscriptionId,
  })
  const operationPayments = providerOperations
    .map((operation) => operation.payment)
    .filter((payment): payment is ReconciliationPaymentInput => Boolean(payment))
  const lastSuccessfulPayment = latestByDate(
    operationPayments.filter((payment) => SUCCESSFUL_PAYMENT_STATUSES.has(upper(payment.status))),
    (payment) => payment.createdAt,
  )
  const lastSettledPayment = latestByDate(
    operationPayments.filter((payment) => SETTLED_PAYMENT_STATUSES.has(upper(payment.status))),
    (payment) => payment.createdAt,
  )
  const risks = lastSettledPayment ? [] : ["LOCAL_PAYMENT_HISTORY_UNAVAILABLE"]
  if (
    lastSettledPayment &&
    REFUNDED_PAYMENT_STATUSES.has(upper(lastSettledPayment.status))
  ) {
    risks.push("LATEST_SETTLED_PAYMENT_REFUNDED_OR_PARTIAL")
  }
  if (!authority.selected && record.stripeSubscriptionId) risks.push("PROVIDER_ACCOUNT_SCOPE_UNAVAILABLE")
  if (authority.mode === "PROVIDER_MANAGED") risks.push("PROVIDER_SUBSCRIPTION_STATE_NOT_CHECKED")
  if (authority.source === "NO_RENEWAL_AUTHORITY") risks.push("NO_PROVIDER_SUBSCRIPTION_REFERENCE")
  if (!inactiveOrCancelled && periodEnd && periodEnd <= asOf) risks.push("ACTIVE_VAULT_PERIOD_HAS_ENDED")
  if (authority.ambiguous) risks.push("MULTIPLE_CURRENT_PROVIDER_BILLING_AGREEMENTS")
  if (billingState === "UNKNOWN") risks.push("PROVIDER_BILLING_STATE_UNKNOWN")
  if (billingState === "PAUSED") risks.push("PROVIDER_BILLING_PAUSED")
  if (billingState === "BROKEN") risks.push("PROVIDER_BILLING_BROKEN")
  if (billingState === "OUTCOME_UNKNOWN") risks.push("PROVIDER_OPERATION_OUTCOME_UNKNOWN")

  const tags = inactiveOrCancelled ? ["INACTIVE_OR_CANCELLED"] : []
  if (billingState === "UNKNOWN") tags.push("PROVIDER_STATE_UNKNOWN")
  if (billingState === "PAUSED") tags.push("PROVIDER_BILLING_PAUSED")
  if (billingState === "BROKEN") tags.push("PROVIDER_BILLING_BROKEN")
  if (billingState === "OUTCOME_UNKNOWN") tags.push("PROVIDER_OUTCOME_UNKNOWN")

  return {
    recordType: "VAULT_BUNDLE_SUBSCRIPTION" as const,
    id: record.id,
    primaryClassification: "VAULT_BUNDLE_SUBSCRIPTION",
    tags,
    studio: record.bundle.studio,
    subscriber: vaultIdentity(record, includePersonalData),
    subscription: {
      bundleId: record.bundle.id,
      title: record.bundle.title,
      status: record.status,
      interval: record.bundle.subscriptionInterval || null,
      startedAt: iso(record.startedAt),
      currentPeriodStart: iso(record.currentPeriodStart),
      currentPeriodEnd: iso(record.currentPeriodEnd),
      cancelledAt: iso(record.cancelledAt),
      currency: record.bundle.currency,
    },
    billingAuthority: {
      mode: authority.mode,
      source: authority.source,
      state: billingState,
      currentAgreementCount: authority.currentCount,
      selectedAgreementId: authority.selected?.id || null,
      selectedAgreementStatus: authority.selected?.status || null,
    },
    providerReferences: resolvedProviderReferences,
    providerBillingAgreements: agreements.map(agreementOutput),
    providerOperations: providerOperations.map(operationOutput),
    lastSuccessfulPayment: paymentOutput(lastSuccessfulPayment),
    lastSettledPayment: paymentOutput(lastSettledPayment),
    paymentHistoryAvailability: lastSettledPayment
      ? "PARTIAL_PROVIDER_OPERATION_RELATION"
      : "UNAVAILABLE_NO_PAYMENT_RELATION",
    risks,
    reviewInstruction: "REVIEW_MANUALLY_DO_NOT_AUTO_CHARGE",
  }
}

export function buildSubscriptionReconciliationReport(input: SubscriptionReconciliationInput) {
  const asOf = dateValue(input.asOf)
  if (!asOf) throw new Error("A valid reconciliation as-of time is required")

  const bookingPlans = input.bookingPlans
    .map((plan) => buildBookingPlanRecord(plan, asOf, input.includePersonalData))
    .sort((left, right) => left.id.localeCompare(right.id))
  const vaultSubscribers = input.vaultSubscribers
    .map((record) => buildVaultSubscriberRecord(record, asOf, input.includePersonalData))
    .sort((left, right) => left.id.localeCompare(right.id))
  const vaultBundleSubscriptions = input.vaultBundleSubscriptions
    .map((record) => buildVaultBundleRecord(record, asOf, input.includePersonalData))
    .sort((left, right) => left.id.localeCompare(right.id))
  const allRecords = [...bookingPlans, ...vaultSubscribers, ...vaultBundleSubscriptions]

  const classifications = allRecords.reduce<Record<string, number>>((counts, record) => {
    counts[record.primaryClassification] = (counts[record.primaryClassification] || 0) + 1
    return counts
  }, {})
  const riskCounts = allRecords.reduce<Record<string, number>>((counts, record) => {
    for (const risk of record.risks) counts[risk] = (counts[risk] || 0) + 1
    return counts
  }, {})
  const bookingPlanKinds = bookingPlans.reduce<Record<string, number>>((counts, record) => {
    counts[record.plan.kind] = (counts[record.plan.kind] || 0) + 1
    return counts
  }, {})
  const bookingPlanStatuses = bookingPlans.reduce<Record<string, number>>((counts, record) => {
    counts[record.plan.status] = (counts[record.plan.status] || 0) + 1
    return counts
  }, {})
  const billingModes = allRecords.reduce<Record<string, number>>((counts, record) => {
    counts[record.billingAuthority.mode] = (counts[record.billingAuthority.mode] || 0) + 1
    return counts
  }, {})
  const providerBillingStates = allRecords.reduce<Record<string, number>>((counts, record) => {
    counts[record.billingAuthority.state] = (counts[record.billingAuthority.state] || 0) + 1
    return counts
  }, {})
  const providers = allRecords.reduce<Record<string, number>>((counts, record) => {
    const provider = record.providerReferences.provider || "NONE"
    counts[provider] = (counts[provider] || 0) + 1
    return counts
  }, {})

  return {
    version: SUBSCRIPTION_RECONCILIATION_VERSION,
    generatedAt: new Date().toISOString(),
    asOf: asOf.toISOString(),
    scope: {
      studioSubdomain: input.studioFilter,
      includesAllStudios: input.studioFilter === null,
      personalData: input.includePersonalData ? "INCLUDED_BY_EXPLICIT_FLAG" : "REDACTED",
    },
    safety: {
      mode: "READ_ONLY",
      providerCallsMade: false,
      databaseWritesMade: false,
      automaticChargesAllowed: false,
      warning: "This report is local evidence only. Review every flagged record before changing billing or collecting arrears.",
    },
    limitations: [
      "No provider APIs are queried, so provider-managed subscription, merchant-account, and saved-card state is not verified.",
      "Missed cycles are estimates only for Current-managed scheduled memberships.",
      "A PROVIDER_MANAGED agreement never turns nextChargeAt into estimated local missed cycles.",
      "Auto-renew packs are balance-triggered and therefore do not have scheduled missed cycles.",
      "Vault payment history is only shown when a selected local provider operation links to a Payment; absence is not proof that no provider payment occurred.",
      "A missing linked payment does not prove that no payment occurred; imported and legacy data may be incomplete.",
    ],
    summary: {
      totalRecords: allRecords.length,
      bookingPlans: bookingPlans.length,
      vaultSubscribers: vaultSubscribers.length,
      vaultBundleSubscriptions: vaultBundleSubscriptions.length,
      classifications,
      bookingPlanKinds,
      bookingPlanStatuses,
      billingModes,
      providerBillingStates,
      providers,
      providerBillingAgreements: allRecords.reduce(
        (sum, record) => sum + record.providerBillingAgreements.length,
        0,
      ),
      providerOperations: allRecords.reduce(
        (sum, record) => sum + record.providerOperations.length,
        0,
      ),
      outcomeUnknownProviderOperations: allRecords.reduce(
        (sum, record) => sum + record.providerOperations.filter(
          (operation) => upper(operation.status) === "OUTCOME_UNKNOWN",
        ).length,
        0,
      ),
      plansExpectedToRenew: bookingPlans.filter((record) => record.plan.expectedToRenew).length,
      importedPlans: bookingPlans.filter((record) => record.tags.includes("IMPORTED")).length,
      inactiveOrCancelled: allRecords.filter((record) => record.tags.includes("INACTIVE_OR_CANCELLED")).length,
      plansWithMissedLocalCycles: bookingPlans.filter((record) => (record.missedCycles.count || 0) > 0).length,
      totalEstimatedMissedLocalCycles: bookingPlans.reduce(
        (sum, record) => sum + (record.missedCycles.count || 0),
        0,
      ),
      recordsRequiringManualReview: allRecords.filter((record) => record.risks.length > 0).length,
      riskCounts,
    },
    bookingPlans,
    vaultSubscribers,
    vaultBundleSubscriptions,
  }
}
