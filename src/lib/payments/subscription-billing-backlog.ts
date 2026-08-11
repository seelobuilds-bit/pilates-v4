import { MEMBERSHIP_RETRY_WINDOW_HOURS } from "../membership-dunning"

const HOUR_MS = 60 * 60 * 1000
const MANUAL_REVIEW_STATUSES = new Set([
  "authentication_required",
  "broken",
  "manual_review",
  "payment_method_required",
  "unpaid",
])
const PAUSED_STATUSES = new Set(["ending", "paused"])
const ACTIONABLE_MEMBERSHIP_STATUSES = new Set([
  "active",
  "authentication_required",
  "billing",
  "broken",
  "ending",
  "manual_review",
  "past_due",
  "paused",
  "payment_method_required",
  "pending_payment",
  "unpaid",
])

type DateValue = Date | string | null | undefined

export type SubscriptionBillingBacklogAgreement = Readonly<{
  id: string
  status: string
  billingMode: string
  cancelAtPeriodEnd?: boolean
  providerAccountId?: string | null
  operations?: ReadonlyArray<{
    id: string
    type: string
    status: string
    nextRetryAt: DateValue
  }>
}>

export type SubscriptionBillingBacklogMembership = Readonly<{
  id: string
  studioId: string
  studio: { id: string; subdomain?: string | null }
  status: string
  autoRenew: boolean
  nextChargeAt: DateValue
  stripeSubscriptionId?: string | null
  stripeProcessor?: string | null
  providerBillingAgreements: ReadonlyArray<SubscriptionBillingBacklogAgreement>
  billingAttempts: ReadonlyArray<{
    id: string
    attemptNumber: number
    status: string
    scheduledFor: DateValue
    retryDecision?: string | null
  }>
}>

export type SubscriptionBillingBacklogVaultSubscription = Readonly<{
  id: string
  status: string
  interval: string
  currentPeriodEnd: DateValue
  stripeConnectedAccountId?: string | null
  stripeProcessor?: string | null
  clientId?: string | null
  teacherId?: string | null
  userId?: string | null
  plan: {
    studioId: string
    isActive: boolean
    monthlyPrice?: number | null
    quarterlyPrice?: number | null
    yearlyPrice?: number | null
    studio: { id: string; subdomain?: string | null }
  }
  providerBillingAgreements: ReadonlyArray<SubscriptionBillingBacklogAgreement>
}>

export type SubscriptionBillingBacklogReader = Readonly<{
  listMemberships(input: {
    asOf: Date
    take: number
  }): Promise<ReadonlyArray<SubscriptionBillingBacklogMembership>>
  listVaultSubscriptions(input: {
    asOf: Date
    take: number
  }): Promise<ReadonlyArray<SubscriptionBillingBacklogVaultSubscription>>
}>

export type SubscriptionBillingRolloutConfig = Readonly<{
  enabled: boolean
  allowAllStudios: boolean
  allowedStudioKeys: ReadonlySet<string>
  disabledStudioKeys: ReadonlySet<string>
  initialDueWindowHours: number
  retryWindowHours: number
}>

export type SubscriptionBillingRolloutStatus =
  | "INCLUDED"
  | "BILLING_DISABLED"
  | "STUDIO_DISABLED"
  | "STUDIO_NOT_ALLOWLISTED"

export type SubscriptionBillingBacklogItem = Readonly<{
  id: string
  source:
    | "LEGACY_MEMBERSHIP"
    | "PROVIDER_MEMBERSHIP"
    | "PROVIDER_MANAGED_MEMBERSHIP"
    | "PROVIDER_VAULT"
    | "PROVIDER_MANAGED_VAULT"
  studioId: string
  studioSubdomain: string | null
  status: string
  dueAt: string | null
  ageHours: number | null
  windowHours: number
  withinWindow: boolean
  agedBeyondWindow: boolean
  retryOverdue: boolean
  rolloutStatus: SubscriptionBillingRolloutStatus
  rolloutExcluded: boolean
  manualReview: boolean
  paused: boolean
  broken: boolean
  reasons: ReadonlyArray<string>
}>

export type SubscriptionBillingBacklogReport = Readonly<{
  version: 1
  readOnly: true
  asOf: string
  safety: {
    billingEnabled: boolean
    allowAllStudios: boolean
    allowedStudioCount: number
    disabledStudioCount: number
    initialDueWindowHours: number
    retryWindowHours: number
  }
  scanned: {
    memberships: number
    vaultSubscriptions: number
    truncated: boolean
    scanLimitPerSource: number
  }
  counts: {
    total: number
    due: number
    withinWindow: number
    agedBeyondWindow: number
    retryOverdue: number
    rolloutExcluded: number
    billingDisabled: number
    studioDisabled: number
    studioNotAllowlisted: number
    manualReview: number
    paused: number
    broken: number
  }
  examples: ReadonlyArray<SubscriptionBillingBacklogItem>
}>

function normalized(value: string | null | undefined) {
  return String(value || "").trim().toLowerCase()
}

function normalizedKey(value: string | null | undefined) {
  const result = normalized(value)
  return result || null
}

function parsedDate(value: DateValue) {
  if (!value) return null
  const result = value instanceof Date ? new Date(value) : new Date(value)
  return Number.isNaN(result.getTime()) ? null : result
}

function positiveInteger(value: string | undefined, fallback: number, maximum: number) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0
    ? Math.min(parsed, maximum)
    : fallback
}

function configuredStudioKeys(value: string | undefined, fallback = "") {
  return new Set(
    String(value === undefined ? fallback : value)
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  )
}

export function subscriptionBillingRolloutConfigFromEnvironment(
  environment: Record<string, string | undefined> = process.env
): SubscriptionBillingRolloutConfig {
  return {
    enabled: environment.INTERNAL_REBILLING_ENABLED === "true",
    allowAllStudios:
      environment.INTERNAL_REBILLING_ALLOW_ALL_STUDIOS === "true",
    allowedStudioKeys: configuredStudioKeys(
      environment.INTERNAL_REBILLING_ALLOWED_STUDIOS
    ),
    // Keep this historical emergency stop aligned with the charging worker.
    disabledStudioKeys: configuredStudioKeys(
      environment.INTERNAL_REBILLING_DISABLED_STUDIOS,
      "reformed"
    ),
    initialDueWindowHours: positiveInteger(
      environment.INTERNAL_REBILLING_INITIAL_DUE_WINDOW_HOURS,
      24,
      24
    ),
    retryWindowHours: MEMBERSHIP_RETRY_WINDOW_HOURS,
  }
}

export function subscriptionBillingRolloutStatus(input: {
  studio: { id: string; subdomain?: string | null }
  config: SubscriptionBillingRolloutConfig
}): SubscriptionBillingRolloutStatus {
  const studioKeys = [
    normalizedKey(input.studio.id),
    normalizedKey(input.studio.subdomain),
  ].filter((value): value is string => Boolean(value))
  if (!input.config.enabled) return "BILLING_DISABLED"
  if (
    studioKeys.some((key) => input.config.disabledStudioKeys.has(key))
  ) {
    return "STUDIO_DISABLED"
  }
  if (
    !input.config.allowAllStudios &&
    !studioKeys.some((key) => input.config.allowedStudioKeys.has(key))
  ) {
    return "STUDIO_NOT_ALLOWLISTED"
  }
  return "INCLUDED"
}

function dueAssessment(input: {
  dueAt: Date | null
  now: Date
  windowHours: number
}) {
  if (!input.dueAt || input.dueAt.getTime() > input.now.getTime()) {
    return {
      ageHours: null,
      withinWindow: false,
      agedBeyondWindow: false,
    }
  }
  const ageHours =
    (input.now.getTime() - input.dueAt.getTime()) / HOUR_MS
  return {
    ageHours,
    // The charging safety guard treats the exact boundary as permitted.
    withinWindow: ageHours <= input.windowHours,
    agedBeyondWindow: ageHours > input.windowHours,
  }
}

function baseItem(input: {
  id: string
  source: SubscriptionBillingBacklogItem["source"]
  studio: { id: string; subdomain?: string | null }
  status: string
  dueAt: Date | null
  retryOverdue: boolean
  manualReview: boolean
  paused: boolean
  broken: boolean
  reasons: string[]
  now: Date
  config: SubscriptionBillingRolloutConfig
}): SubscriptionBillingBacklogItem {
  const rolloutStatus = subscriptionBillingRolloutStatus({
    studio: input.studio,
    config: input.config,
  })
  const windowHours = input.retryOverdue
    ? input.config.retryWindowHours
    : input.config.initialDueWindowHours
  const assessment = dueAssessment({
    dueAt: input.dueAt,
    now: input.now,
    windowHours,
  })
  return {
    id: input.id,
    source: input.source,
    studioId: input.studio.id,
    studioSubdomain: input.studio.subdomain || null,
    status: input.status,
    dueAt: input.dueAt?.toISOString() || null,
    ageHours: assessment.ageHours,
    windowHours,
    withinWindow: assessment.withinWindow,
    agedBeyondWindow: assessment.agedBeyondWindow,
    retryOverdue: input.retryOverdue,
    rolloutStatus,
    rolloutExcluded: rolloutStatus !== "INCLUDED",
    manualReview: input.manualReview,
    paused: input.paused,
    broken: input.broken,
    reasons: [...new Set(input.reasons)],
  }
}

export function classifyMembershipBillingBacklog(input: {
  membership: SubscriptionBillingBacklogMembership
  now: Date
  config: SubscriptionBillingRolloutConfig
}): SubscriptionBillingBacklogItem | null {
  const membership = input.membership
  const status = normalized(membership.status)
  if (!ACTIONABLE_MEMBERSHIP_STATUSES.has(status)) return null
  if (
    !membership.autoRenew &&
    !MANUAL_REVIEW_STATUSES.has(status) &&
    !PAUSED_STATUSES.has(status)
  ) {
    return null
  }

  const currentScheduled = membership.providerBillingAgreements.filter(
    (agreement) =>
      agreement.status === "ACTIVE" &&
      agreement.billingMode === "CURRENT_SCHEDULED" &&
      !agreement.cancelAtPeriodEnd
  )
  const providerManaged = membership.providerBillingAgreements.filter(
    (agreement) =>
      agreement.status === "ACTIVE" &&
      agreement.billingMode === "PROVIDER_MANAGED"
  )
  const providerNeutral =
    normalized(membership.stripeProcessor) === "provider_neutral" ||
    membership.providerBillingAgreements.length > 0
  const externallyManaged =
    (providerManaged.length > 0 && currentScheduled.length === 0) ||
    (!providerNeutral && Boolean(membership.stripeSubscriptionId))

  const outstandingRetries = membership.billingAttempts
    .filter(
      (attempt) =>
        attempt.attemptNumber >= 2 &&
        (attempt.status === "SCHEDULED" || attempt.status === "PROCESSING")
    )
    .map((attempt) => ({ ...attempt, dueAt: parsedDate(attempt.scheduledFor) }))
    .filter(
      (attempt): attempt is typeof attempt & { dueAt: Date } =>
        Boolean(attempt.dueAt)
    )
    .sort((left, right) => left.dueAt.getTime() - right.dueAt.getTime())
  const retry = outstandingRetries[0] || null
  const dueAt = retry?.dueAt || parsedDate(membership.nextChargeAt)
  const retryOverdue = Boolean(
    dueAt &&
      dueAt.getTime() <= input.now.getTime() &&
      (retry || status === "pending_payment")
  )

  const manualReview = MANUAL_REVIEW_STATUSES.has(status)
  let paused = PAUSED_STATUSES.has(status)
  let broken = status === "broken"
  const reasons: string[] = []

  for (const agreement of membership.providerBillingAgreements) {
    if (agreement.status === "BROKEN") {
      broken = true
      reasons.push("provider_agreement_broken")
    } else if (agreement.status === "PAUSED") {
      paused = true
      reasons.push("provider_agreement_paused")
    }
  }

  if (providerManaged.length > 0 && currentScheduled.length > 0) {
    broken = true
    reasons.push("conflicting_active_billing_modes")
  }

  if (providerNeutral && !externallyManaged && currentScheduled.length !== 1) {
    broken = true
    reasons.push(
      currentScheduled.length > 1
        ? "multiple_current_scheduled_agreements"
        : "missing_active_current_scheduled_agreement"
    )
  }
  if (!providerNeutral && !externallyManaged) {
    const processor = normalized(membership.stripeProcessor || "PRIMARY")
    if (processor !== "primary") {
      broken = true
      reasons.push("legacy_scheduler_not_primary")
    }
  }
  if (!dueAt && !externallyManaged && new Set(["active", "billing", "past_due", "pending_payment"]).has(status)) {
    broken = true
    reasons.push("missing_next_charge_at")
  }
  if (retryOverdue) reasons.push("scheduled_retry_is_due")
  if (manualReview) reasons.push("membership_requires_manual_review")
  if (paused) reasons.push("membership_is_paused")

  const due = Boolean(dueAt && dueAt.getTime() <= input.now.getTime())
  // Provider-managed subscriptions are observed through provider lifecycle
  // events. A local nextChargeAt must never be treated as permission to charge.
  if (externallyManaged && !manualReview && !paused && !broken) return null
  if (!due && !manualReview && !paused && !broken) return null

  return baseItem({
    id: membership.id,
    source: externallyManaged
      ? "PROVIDER_MANAGED_MEMBERSHIP"
      : providerNeutral
        ? "PROVIDER_MEMBERSHIP"
        : "LEGACY_MEMBERSHIP",
    studio: membership.studio,
    status,
    dueAt: externallyManaged ? null : dueAt,
    retryOverdue: externallyManaged ? false : retryOverdue,
    manualReview,
    paused,
    broken,
    reasons,
    now: input.now,
    config: input.config,
  })
}

function configuredVaultPrice(
  subscription: SubscriptionBillingBacklogVaultSubscription
) {
  if (subscription.interval === "monthly") {
    return subscription.plan.monthlyPrice
  }
  if (subscription.interval === "quarterly") {
    return subscription.plan.quarterlyPrice
  }
  if (subscription.interval === "yearly") {
    return subscription.plan.yearlyPrice
  }
  return null
}

export function classifyVaultSubscriptionBillingBacklog(input: {
  subscription: SubscriptionBillingBacklogVaultSubscription
  now: Date
  config: SubscriptionBillingRolloutConfig
}): SubscriptionBillingBacklogItem | null {
  const subscription = input.subscription
  const status = normalized(subscription.status)
  if (new Set(["cancelled", "canceled", "ended", "expired"]).has(status)) {
    return null
  }
  const currentScheduled = subscription.providerBillingAgreements.filter(
    (agreement) =>
      agreement.status === "ACTIVE" &&
      agreement.billingMode === "CURRENT_SCHEDULED" &&
      !agreement.cancelAtPeriodEnd
  )
  const providerManaged = subscription.providerBillingAgreements.filter(
    (agreement) =>
      agreement.status === "ACTIVE" &&
      agreement.billingMode === "PROVIDER_MANAGED"
  )
  const providerNeutral =
    normalized(subscription.stripeProcessor) === "provider_neutral" ||
    subscription.providerBillingAgreements.length > 0
  if (!providerNeutral) return null
  const externallyManaged =
    providerManaged.length > 0 && currentScheduled.length === 0
  const retryOperations = currentScheduled
    .flatMap((agreement) => agreement.operations || [])
    .filter(
      (operation) =>
        operation.type === "CHARGE_SAVED_METHOD" &&
        operation.status === "TERMINAL_FAILED" &&
        parsedDate(operation.nextRetryAt)
    )
    .map((operation) => ({
      ...operation,
      dueAt: parsedDate(operation.nextRetryAt) as Date,
    }))
    .sort((left, right) => left.dueAt.getTime() - right.dueAt.getTime())
  const retry = retryOperations[0] || null
  const dueAt = retry?.dueAt || parsedDate(subscription.currentPeriodEnd)
  const retryOverdue = Boolean(
    retry && retry.dueAt.getTime() <= input.now.getTime()
  )
  const manualReview = MANUAL_REVIEW_STATUSES.has(status)
  let paused = PAUSED_STATUSES.has(status)
  let broken = status === "broken"
  const reasons: string[] = []

  for (const agreement of subscription.providerBillingAgreements) {
    if (agreement.status === "BROKEN") {
      broken = true
      reasons.push("provider_agreement_broken")
    } else if (agreement.status === "PAUSED") {
      paused = true
      reasons.push("provider_agreement_paused")
    }
  }
  if (!externallyManaged && currentScheduled.length !== 1) {
    broken = true
    reasons.push(
      currentScheduled.length > 1
        ? "multiple_current_scheduled_agreements"
        : "missing_active_current_scheduled_agreement"
    )
  }
  if (
    !externallyManaged &&
    (!subscription.clientId || subscription.teacherId || subscription.userId)
  ) {
    broken = true
    reasons.push("vault_subscriber_is_not_supported_by_current_scheduler")
  }
  if (
    !externallyManaged &&
    currentScheduled.length === 1 &&
    subscription.stripeConnectedAccountId !==
      currentScheduled[0].providerAccountId
  ) {
    broken = true
    reasons.push("vault_provider_account_identity_mismatch")
  }
  const price = configuredVaultPrice(subscription)
  if (!externallyManaged && (!subscription.plan.isActive || !price || price <= 0)) {
    broken = true
    reasons.push("vault_renewal_price_unavailable")
  }
  if (!dueAt && !externallyManaged && new Set(["active", "past_due"]).has(status)) {
    broken = true
    reasons.push("missing_current_period_end")
  }
  if (retryOverdue) reasons.push("scheduled_retry_is_due")
  if (manualReview) reasons.push("vault_subscription_requires_manual_review")
  if (paused) reasons.push("vault_subscription_is_paused")

  const due = Boolean(dueAt && dueAt.getTime() <= input.now.getTime())
  if (externallyManaged && !manualReview && !paused && !broken) return null
  if (!due && !manualReview && !paused && !broken) return null

  return baseItem({
    id: subscription.id,
    source: externallyManaged
      ? "PROVIDER_MANAGED_VAULT"
      : "PROVIDER_VAULT",
    studio: subscription.plan.studio,
    status,
    dueAt: externallyManaged ? null : dueAt,
    retryOverdue: externallyManaged ? false : retryOverdue,
    manualReview,
    paused,
    broken,
    reasons,
    now: input.now,
    config: input.config,
  })
}

function compareBacklogItems(
  left: SubscriptionBillingBacklogItem,
  right: SubscriptionBillingBacklogItem
) {
  const leftDue = left.dueAt ? new Date(left.dueAt).getTime() : Number.MAX_VALUE
  const rightDue = right.dueAt
    ? new Date(right.dueAt).getTime()
    : Number.MAX_VALUE
  return leftDue - rightDue || left.id.localeCompare(right.id)
}

export async function detectSubscriptionBillingBacklog(input: {
  reader: SubscriptionBillingBacklogReader
  now?: Date
  config?: SubscriptionBillingRolloutConfig
  scanLimitPerSource?: number
  exampleLimit?: number
}): Promise<SubscriptionBillingBacklogReport> {
  const now = input.now ? new Date(input.now) : new Date()
  if (Number.isNaN(now.getTime())) {
    throw new Error("Subscription billing backlog timestamp is invalid")
  }
  const config =
    input.config || subscriptionBillingRolloutConfigFromEnvironment()
  const scanLimitPerSource = Math.max(
    1,
    Math.min(10_000, input.scanLimitPerSource ?? 5_000)
  )
  const exampleLimit = Math.max(
    0,
    Math.min(500, input.exampleLimit ?? 100)
  )
  // Detection deliberately runs regardless of rollout flags. Those flags are
  // classifications, never query gates, so a disabled worker cannot hide debt.
  const [membershipRows, vaultRows] = await Promise.all([
    input.reader.listMemberships({ asOf: now, take: scanLimitPerSource + 1 }),
    input.reader.listVaultSubscriptions({
      asOf: now,
      take: scanLimitPerSource + 1,
    }),
  ])
  const truncated =
    membershipRows.length > scanLimitPerSource ||
    vaultRows.length > scanLimitPerSource
  const memberships = membershipRows.slice(0, scanLimitPerSource)
  const vaultSubscriptions = vaultRows.slice(0, scanLimitPerSource)
  const items = [
    ...memberships.map((membership) =>
      classifyMembershipBillingBacklog({ membership, now, config })
    ),
    ...vaultSubscriptions.map((subscription) =>
      classifyVaultSubscriptionBillingBacklog({ subscription, now, config })
    ),
  ]
    .filter((item): item is SubscriptionBillingBacklogItem => Boolean(item))
    .sort(compareBacklogItems)

  return {
    version: 1,
    readOnly: true,
    asOf: now.toISOString(),
    safety: {
      billingEnabled: config.enabled,
      allowAllStudios: config.allowAllStudios,
      allowedStudioCount: config.allowedStudioKeys.size,
      disabledStudioCount: config.disabledStudioKeys.size,
      initialDueWindowHours: config.initialDueWindowHours,
      retryWindowHours: config.retryWindowHours,
    },
    scanned: {
      memberships: memberships.length,
      vaultSubscriptions: vaultSubscriptions.length,
      truncated,
      scanLimitPerSource,
    },
    counts: {
      total: items.length,
      due: items.filter((item) => item.ageHours !== null).length,
      withinWindow: items.filter((item) => item.withinWindow).length,
      agedBeyondWindow: items.filter((item) => item.agedBeyondWindow).length,
      retryOverdue: items.filter((item) => item.retryOverdue).length,
      rolloutExcluded: items.filter((item) => item.rolloutExcluded).length,
      billingDisabled: items.filter(
        (item) => item.rolloutStatus === "BILLING_DISABLED"
      ).length,
      studioDisabled: items.filter(
        (item) => item.rolloutStatus === "STUDIO_DISABLED"
      ).length,
      studioNotAllowlisted: items.filter(
        (item) => item.rolloutStatus === "STUDIO_NOT_ALLOWLISTED"
      ).length,
      manualReview: items.filter((item) => item.manualReview).length,
      paused: items.filter((item) => item.paused).length,
      broken: items.filter((item) => item.broken).length,
    },
    examples: items.slice(0, exampleLimit),
  }
}
