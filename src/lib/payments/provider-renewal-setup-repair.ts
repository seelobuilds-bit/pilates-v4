import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { lockClientCreditGrantTransition } from "@/lib/location-scoped-credits"
import { verifyAndPersistRecurringAuthority } from "./provider-booking-finalization"
import { loadRecurringScope, stopReplacedRecurringPlan } from "./recurring-scope-takeover"
import { readRenewalSetupStudioDecision } from "./renewal-setup-decision"

export { readRenewalSetupStudioDecision } from "./renewal-setup-decision"

// A purchase whose first payment worked but whose renewal set-up was rejected
// at checkout is left with a paused placeholder agreement (source
// "provider_initial_recurring_setup_pending"). Until 23 Sep 2026 that happened
// to every member who paid with a wallet such as Link or Revolut Pay, because
// only cards could be verified. This retries the set-up from the original
// payment, now that every renewable method is accepted, and switches renewal
// on exactly as a normal purchase would have. It reads from the payment
// provider but never charges anyone.
//
// Since Dec 2026 it also repairs a purchase whose renewal was switched off at
// checkout because an older membership of the same kind looked like a
// duplicate (identity activationState "BLOCKED_DUPLICATE_SCOPE"). Once no
// older plan is still renewing, the new one takes over, exactly as a purchase
// does today (see recurring-scope-takeover.ts).
//
// Both kinds check the member's other plans first, so switching renewal on
// can never make two plans renew for the same thing.

export const RENEWAL_SETUP_REPAIR_SOURCE = "provider_initial_recurring_setup_pending"
export const RENEWAL_SETUP_REPAIR_MAX_ATTEMPTS = 3
// Raised when a fix lands that could make earlier failed tries succeed, so
// plans that used up their tries get a fresh set. Round 2 (Dec 2026): a
// returning member's saved card permission now carries over to a new purchase.
export const RENEWAL_SETUP_REPAIR_ROUND = 2
const RETRY_AFTER_MS = 6 * 60 * 60 * 1000
// How often a plan still waiting for an older one to finish is looked at again.
const SCOPE_RECHECK_AFTER_MS = 60 * 60 * 1000
const BLOCKED_DUPLICATE_STATE = "BLOCKED_DUPLICATE_SCOPE"

// A membership whose paid period has already ended can only renew by being
// charged now. That is a studio decision, so it stays off until it is made,
// member by member, in plan metadata renewalSetupRepair.studioDecision:
// "RESTART_NOW" (switch renewal on and charge now) or "DO_NOT_RESTART" (let
// the membership end normally).
export const RESTART_LAPSED_MEMBERSHIPS_ON_REPAIR = false


type RepairState = { attempts: number; lastAttemptAt: string | null; lastError: string | null }

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

export function readRenewalSetupRepairState(metadata: Prisma.JsonValue | null): RepairState {
  const state = isRecord(metadata) && isRecord(metadata.renewalSetupRepair) ? metadata.renewalSetupRepair : null
  // Tries from an earlier round do not count against this one.
  const round = typeof state?.round === "number" ? state.round : 1
  const thisRound = round === RENEWAL_SETUP_REPAIR_ROUND
  return {
    attempts: thisRound && typeof state?.attempts === "number" ? state.attempts : 0,
    lastAttemptAt: thisRound && typeof state?.lastAttemptAt === "string" ? state.lastAttemptAt : null,
    lastError: typeof state?.lastError === "string" ? state.lastError : null,
  }
}

function readLastScopeCheckAt(metadata: Prisma.JsonValue | null) {
  const state = isRecord(metadata) && isRecord(metadata.renewalSetupRepair) ? metadata.renewalSetupRepair : null
  const value = typeof state?.lastScopeCheckAt === "string" ? new Date(state.lastScopeCheckAt) : null
  return value && !Number.isNaN(value.getTime()) ? value : null
}

function renewalIdentities(metadata: Prisma.JsonValue | null) {
  if (!isRecord(metadata)) return []
  const identities: unknown[] = [metadata.providerBookingRenewalIdentity, metadata.providerCreditRenewalIdentity]
  return identities.filter(isRecord)
}

export type RenewalSetupRepairRoute = "PLACEHOLDER" | "BLOCKED_DUPLICATE"

/**
 * Pure: which repair a plan needs, if any. A purchase left with a paused
 * placeholder needs its card set up; one switched off as a duplicate needs to
 * take over renewal once nothing else renews.
 */
export function renewalSetupRepairRoute(plan: {
  kind: string
  status: string
  source: string | null
  metadata: Prisma.JsonValue | null
  agreements: Array<{ status: string; billingMode: string; source: string | null }>
}): RenewalSetupRepairRoute | null {
  if (!["MEMBERSHIP", "PACK"].includes(plan.kind)) return null
  if (!["payment_method_required", "manual_review"].includes(plan.status)) return null
  if (plan.agreements.some((agreement) => (OPEN_AGREEMENT_STATUSES as readonly string[]).includes(agreement.status))) {
    return null
  }
  const placeholders = plan.agreements.filter(
    (agreement) =>
      agreement.status === "PAUSED" &&
      agreement.billingMode === "CURRENT_SCHEDULED" &&
      agreement.source === RENEWAL_SETUP_REPAIR_SOURCE
  )
  if (placeholders.length === 1) return "PLACEHOLDER"
  if (
    plan.status === "manual_review" &&
    plan.source === "provider_neutral_review" &&
    !plan.agreements.some((agreement) => agreement.status === "PAUSED") &&
    renewalIdentities(plan.metadata).some((identity) => identity.activationState === BLOCKED_DUPLICATE_STATE) &&
    isRecord(plan.metadata) &&
    typeof plan.metadata.initialPaymentId === "string"
  ) {
    return "BLOCKED_DUPLICATE"
  }
  return null
}

function agreementFacts(
  agreements: Array<{ status: string; billingMode: string; metadata: Prisma.JsonValue | null }>
) {
  return agreements.map((agreement) => ({
    status: agreement.status,
    billingMode: agreement.billingMode,
    source: isRecord(agreement.metadata) && typeof agreement.metadata.source === "string" ? agreement.metadata.source : null,
  }))
}

// The member's other plans that could renew for the same thing: for a
// membership, the same membership at the same location (both checkouts use
// at least this); for a refilling pack, any pack at the studio.
function recurringScopeWhere(plan: {
  studioId: string
  clientId: string
  kind: string
  title: string
  locationId: string | null
}): Prisma.ClientBookingPlanWhereInput {
  return plan.kind === "MEMBERSHIP"
    ? { studioId: plan.studioId, clientId: plan.clientId, kind: "MEMBERSHIP", title: plan.title, locationId: plan.locationId }
    : { studioId: plan.studioId, clientId: plan.clientId, kind: "PACK" }
}

export function renewalSetupRepairIsDue(state: RepairState, now: Date) {
  if (state.attempts >= RENEWAL_SETUP_REPAIR_MAX_ATTEMPTS) return false
  if (!state.lastAttemptAt) return true
  const last = new Date(state.lastAttemptAt).getTime()
  return Number.isNaN(last) || now.getTime() - last >= RETRY_AFTER_MS
}

/**
 * When the repaired plan should next be charged. A membership whose paid
 * period is still running renews at its end, like any other member. One whose
 * period has ended needs the studio's say-so; a pack renews when its credits
 * run out and has no date.
 */
export function renewalSetupRepairNextChargeAt(input: {
  kind: string
  currentIntervalEnd: Date | null
  now: Date
  restartLapsedMemberships: boolean
}): { ok: true; nextChargeAt: Date | null } | { ok: false; reason: "PERIOD_ENDED" | "NO_PERIOD" } {
  if (input.kind === "PACK") return { ok: true, nextChargeAt: null }
  if (!input.currentIntervalEnd) return { ok: false, reason: "NO_PERIOD" }
  if (input.currentIntervalEnd > input.now) return { ok: true, nextChargeAt: input.currentIntervalEnd }
  return input.restartLapsedMemberships
    ? { ok: true, nextChargeAt: input.now }
    : { ok: false, reason: "PERIOD_ENDED" }
}

const OPEN_AGREEMENT_STATUSES = ["PENDING", "ACTIVE", "BROKEN"] as const

async function recordAttempt(planId: string, now: Date, error: string | null) {
  await db.$transaction(async (tx) => {
    const plan = await tx.clientBookingPlan.findUnique({ where: { id: planId }, select: { metadata: true } })
    if (!plan) return
    const state = readRenewalSetupRepairState(plan.metadata)
    const metadata = isRecord(plan.metadata) ? { ...plan.metadata } : {}
    const previous = isRecord(metadata.renewalSetupRepair) ? metadata.renewalSetupRepair : {}
    await tx.clientBookingPlan.update({
      where: { id: planId },
      data: {
        metadata: {
          ...metadata,
          renewalSetupRepair: {
            ...previous,
            round: RENEWAL_SETUP_REPAIR_ROUND,
            attempts: state.attempts + 1,
            lastAttemptAt: now.toISOString(),
            lastError: error ? error.slice(0, 300) : null,
          },
        } as Prisma.InputJsonObject,
      },
    })
  })
}

async function recordScopeCheck(planId: string, now: Date) {
  await db.$transaction(async (tx) => {
    const plan = await tx.clientBookingPlan.findUnique({ where: { id: planId }, select: { metadata: true } })
    if (!plan) return
    const metadata = isRecord(plan.metadata) ? { ...plan.metadata } : {}
    const previous = isRecord(metadata.renewalSetupRepair) ? metadata.renewalSetupRepair : {}
    await tx.clientBookingPlan.update({
      where: { id: planId },
      data: {
        metadata: {
          ...metadata,
          renewalSetupRepair: { ...previous, lastScopeCheckAt: now.toISOString() },
        } as Prisma.InputJsonObject,
      },
    })
  })
}

export type RenewalSetupRepairOutcome =
  | { planId: string; outcome: "activated"; nextChargeAt: string | null; replacedPlanIds: string[] }
  | { planId: string; outcome: "waiting_for_studio"; reason: "PERIOD_ENDED" | "NO_PERIOD" }
  | { planId: string; outcome: "waiting_for_other_plan"; blockingPlanIds: string[] }
  | { planId: string; outcome: "not_eligible"; reason: string }
  | { planId: string; outcome: "failed"; error: string }

export async function repairRenewalSetupFromOriginalPurchase(
  planId: string,
  options: {
    now?: Date
    restartLapsedMemberships?: boolean
    // Tests pass a stand-in for the provider check.
    verify?: typeof verifyAndPersistRecurringAuthority
  } = {}
): Promise<RenewalSetupRepairOutcome> {
  const now = options.now ?? new Date()
  const plan = await db.clientBookingPlan.findUnique({
    where: { id: planId },
    select: {
      id: true,
      studioId: true,
      clientId: true,
      kind: true,
      status: true,
      source: true,
      title: true,
      locationId: true,
      currentIntervalStart: true,
      currentIntervalEnd: true,
      metadata: true,
      providerBillingAgreements: {
        select: {
          id: true,
          status: true,
          billingMode: true,
          version: true,
          providerAccountId: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          effectiveFrom: true,
          metadata: true,
        },
      },
    },
  })
  if (!plan) return { planId, outcome: "not_eligible", reason: "PLAN_NOT_FOUND" }
  const decision = readRenewalSetupStudioDecision(plan.metadata)
  if (decision === "DO_NOT_RESTART") return { planId, outcome: "not_eligible", reason: "STUDIO_DECIDED_NOT_TO_RESTART" }
  const restartLapsedMemberships =
    options.restartLapsedMemberships ?? (decision === "RESTART_NOW" || RESTART_LAPSED_MEMBERSHIPS_ON_REPAIR)
  if (!["MEMBERSHIP", "PACK"].includes(plan.kind)) return { planId, outcome: "not_eligible", reason: "KIND" }
  if (!["payment_method_required", "manual_review"].includes(plan.status)) {
    return { planId, outcome: "not_eligible", reason: "STATUS" }
  }
  if (plan.providerBillingAgreements.some((agreement) => (OPEN_AGREEMENT_STATUSES as readonly string[]).includes(agreement.status))) {
    return { planId, outcome: "not_eligible", reason: "BILLING_ALREADY_SET_UP" }
  }
  const route = renewalSetupRepairRoute({
    kind: plan.kind,
    status: plan.status,
    source: plan.source,
    metadata: plan.metadata,
    agreements: agreementFacts(plan.providerBillingAgreements),
  })
  if (!route) return { planId, outcome: "not_eligible", reason: "NO_SINGLE_PLACEHOLDER" }
  const placeholder =
    route === "PLACEHOLDER"
      ? plan.providerBillingAgreements.find(
          (agreement) =>
            agreement.status === "PAUSED" &&
            agreement.billingMode === "CURRENT_SCHEDULED" &&
            isRecord(agreement.metadata) &&
            agreement.metadata.source === RENEWAL_SETUP_REPAIR_SOURCE
        ) || null
      : null
  const planMetadata = isRecord(plan.metadata) ? plan.metadata : {}
  const initialPaymentId = placeholder
    ? isRecord(placeholder.metadata) && typeof placeholder.metadata.initialPaymentId === "string"
      ? placeholder.metadata.initialPaymentId
      : null
    : typeof planMetadata.initialPaymentId === "string"
      ? planMetadata.initialPaymentId
      : null
  const expectedProviderAccountId = placeholder
    ? placeholder.providerAccountId
    : typeof planMetadata.providerAccountId === "string"
      ? planMetadata.providerAccountId
      : null
  if (!initialPaymentId || !expectedProviderAccountId) {
    return { planId, outcome: "not_eligible", reason: "NO_ORIGINAL_PAYMENT" }
  }

  const timing = renewalSetupRepairNextChargeAt({
    kind: plan.kind,
    currentIntervalEnd: plan.currentIntervalEnd,
    now,
    restartLapsedMemberships,
  })
  if (!timing.ok) return { planId, outcome: "waiting_for_studio", reason: timing.reason }

  // Never ask the payment company while another plan still renews for the
  // same thing; it is checked again under lock before anything is written.
  const scopeWhere = recurringScopeWhere(plan)
  const preScope = await db.$transaction((tx) =>
    loadRecurringScope(tx, { where: scopeWhere, excludePlanId: plan.id, now })
  )
  if (preScope.blockers.length) {
    await recordScopeCheck(plan.id, now)
    return { planId, outcome: "waiting_for_other_plan", blockingPlanIds: preScope.blockers.map((blocker) => blocker.id) }
  }

  const [payment, operation] = await Promise.all([
    db.payment.findUnique({
      where: { id: initialPaymentId },
      select: {
        id: true,
        studioId: true,
        clientId: true,
        locationId: true,
        status: true,
        providerCustomerRefId: true,
        providerTransactionId: true,
        refundedAmount: true,
      },
    }),
    db.paymentOperation.findFirst({
      where: { paymentId: initialPaymentId, type: "CREATE_PAYMENT", status: "SUCCEEDED" },
      select: {
        id: true,
        studioId: true,
        credentialVersionId: true,
        requestMetadata: true,
        responseMetadata: true,
        providerAccount: { select: { id: true, provider: true } },
      },
    }),
  ])
  if (
    !payment ||
    !operation ||
    payment.status !== "SUCCEEDED" ||
    (payment.refundedAmount || 0) > 0 ||
    payment.studioId !== plan.studioId ||
    payment.clientId !== plan.clientId ||
    operation.providerAccount.id !== expectedProviderAccountId
  ) {
    return { planId, outcome: "not_eligible", reason: "ORIGINAL_PAYMENT_NOT_USABLE" }
  }

  let authority: Awaited<ReturnType<typeof verifyAndPersistRecurringAuthority>>
  try {
    authority = await (options.verify ?? verifyAndPersistRecurringAuthority)({ operation, payment })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Renewal set-up could not be verified"
    await recordAttempt(plan.id, now, message)
    return { planId, outcome: "failed", error: message }
  }

  const periodStart = plan.kind === "MEMBERSHIP" ? plan.currentIntervalStart : placeholder?.currentPeriodStart || null
  const periodEnd = plan.kind === "MEMBERSHIP" ? plan.currentIntervalEnd : placeholder?.currentPeriodEnd || null
  const effectiveFrom = placeholder?.effectiveFrom || periodStart || authority.consent.consentedAt

  const activated = await db.$transaction(async (tx) => {
    // Purchases hold one of these while they decide which plan renews, so a
    // purchase and a repair for the same member never both win.
    await lockClientCreditGrantTransition(tx, {
      studioId: plan.studioId,
      clientId: plan.clientId,
      locationScoped: false,
    })
    if (plan.locationId) {
      await lockClientCreditGrantTransition(tx, {
        studioId: plan.studioId,
        clientId: plan.clientId,
        locationId: plan.locationId,
        locationScoped: true,
      })
    }
    // Same lock order as the renewal workers and cancellation.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${plan.id} FOR UPDATE`)
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "clientBookingPlanId" = ${plan.id} FOR UPDATE`
    )
    const current = await tx.clientBookingPlan.findUnique({
      where: { id: plan.id },
      select: {
        status: true,
        source: true,
        metadata: true,
        providerBillingAgreements: { select: { id: true, status: true, version: true, billingMode: true, metadata: true } },
      },
    })
    if (
      !current ||
      current.status !== plan.status ||
      readRenewalSetupStudioDecision(current.metadata) === "DO_NOT_RESTART" ||
      renewalSetupRepairRoute({
        kind: plan.kind,
        status: current.status,
        source: current.source,
        metadata: current.metadata,
        agreements: agreementFacts(current.providerBillingAgreements),
      }) !== route ||
      (placeholder &&
        !current.providerBillingAgreements.some(
          (agreement) => agreement.id === placeholder.id && agreement.status === "PAUSED"
        ))
    ) {
      return { ok: false as const, reason: "CHANGED_DURING_REPAIR" }
    }
    const scope = await loadRecurringScope(tx, { where: scopeWhere, excludePlanId: plan.id, now })
    if (scope.blockers.length) return { ok: false as const, reason: "ANOTHER_PLAN_RENEWS" }

    const latestVersion = Math.max(0, ...current.providerBillingAgreements.map((agreement) => agreement.version))
    if (placeholder) {
      await tx.providerBillingAgreement.update({
        where: { id: placeholder.id },
        data: { status: "SUPERSEDED", effectiveUntil: now },
      })
    }
    await tx.providerBillingAgreement.create({
      data: {
        studioId: plan.studioId,
        clientBookingPlanId: plan.id,
        providerAccountId: operation.providerAccount.id,
        providerCustomerId: authority.mandate.providerCustomerId,
        providerPaymentMethodId: authority.mandate.providerPaymentMethodId,
        storedPaymentMandateId: authority.mandate.id,
        version: latestVersion + 1,
        billingMode: "CURRENT_SCHEDULED",
        externalSubscriptionId: null,
        status: "ACTIVE",
        effectiveFrom,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        metadata: {
          version: 1,
          source: "provider_renewal_setup_repair",
          repairRoute: route,
          initialPaymentId: payment.id,
          checkoutOperationId: operation.id,
          supersededAgreementId: placeholder?.id || null,
          planKind: plan.kind,
        },
      },
    })
    const metadata = isRecord(current.metadata) ? { ...current.metadata } : {}
    // This plan now owns renewal for its scope, as a purchase that renews
    // straight away would.
    const ownedIdentity = (value: unknown) =>
      isRecord(value)
        ? { ...value, intentOwner: true, activationState: "PENDING_AUTHORITY", recurringSetupRequired: false }
        : value
    const replacedPlanIds = scope.replaceable
      // A refilling pack only takes over from one at its own location.
      .filter((candidate) => plan.kind === "MEMBERSHIP" || !plan.locationId || candidate.locationId === plan.locationId)
      .map((candidate) => candidate.id)
    await tx.clientBookingPlan.update({
      where: { id: plan.id },
      data: {
        status: "active",
        autoRenew: true,
        source: "provider_neutral",
        stripeProcessor: "PROVIDER_NEUTRAL",
        stripeSubscriptionId: null,
        stripePaymentMethodId: null,
        stripeConnectedAccountId: null,
        stripeCustomerId: null,
        billingFailureMessage: null,
        failedBillingAt: null,
        cancelledAt: null,
        nextChargeAt: timing.nextChargeAt,
        metadata: {
          ...metadata,
          ...(metadata.providerBookingRenewalIdentity !== undefined
            ? { providerBookingRenewalIdentity: ownedIdentity(metadata.providerBookingRenewalIdentity) }
            : {}),
          ...(metadata.providerCreditRenewalIdentity !== undefined
            ? { providerCreditRenewalIdentity: ownedIdentity(metadata.providerCreditRenewalIdentity) }
            : {}),
          renewalSetupRepair: {
            ...(isRecord(metadata.renewalSetupRepair) ? metadata.renewalSetupRepair : {}),
            ...readRenewalSetupRepairState(current.metadata),
            round: RENEWAL_SETUP_REPAIR_ROUND,
            route,
            repairedAt: now.toISOString(),
            supersededAgreementId: placeholder?.id || null,
            replacedPlanIds,
            nextChargeAt: timing.nextChargeAt?.toISOString() || null,
          },
        } as Prisma.InputJsonObject,
      },
    })
    for (const replacedPlanId of replacedPlanIds) {
      await stopReplacedRecurringPlan(tx, { planId: replacedPlanId, replacedByPlanId: plan.id, now })
    }
    return { ok: true as const, replacedPlanIds }
  })
  if (!activated.ok) {
    if (activated.reason === "ANOTHER_PLAN_RENEWS") await recordScopeCheck(plan.id, now)
    return { planId, outcome: "not_eligible", reason: activated.reason }
  }
  return {
    planId,
    outcome: "activated",
    nextChargeAt: timing.nextChargeAt?.toISOString() || null,
    replacedPlanIds: activated.replacedPlanIds,
  }
}

/**
 * Retries renewal set-up for purchases left with a paused placeholder, and
 * switches renewal on for purchases switched off as duplicates once nothing
 * else renews.
 */
export async function processPendingRenewalSetupRepairs(limit = 5, options: { now?: Date } = {}) {
  const now = options.now ?? new Date()
  const candidates = await db.clientBookingPlan.findMany({
    where: {
      kind: { in: ["MEMBERSHIP", "PACK"] },
      status: { in: ["payment_method_required", "manual_review"] },
      providerBillingAgreements: { none: { status: { in: [...OPEN_AGREEMENT_STATUSES] } } },
      OR: [
        {
          providerBillingAgreements: {
            some: {
              status: "PAUSED",
              billingMode: "CURRENT_SCHEDULED",
              metadata: { path: ["source"], equals: RENEWAL_SETUP_REPAIR_SOURCE },
            },
          },
        },
        {
          status: "manual_review",
          source: "provider_neutral_review",
          OR: [
            { metadata: { path: ["providerBookingRenewalIdentity", "activationState"], equals: BLOCKED_DUPLICATE_STATE } },
            { metadata: { path: ["providerCreditRenewalIdentity", "activationState"], equals: BLOCKED_DUPLICATE_STATE } },
          ],
        },
      ],
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: 200,
    select: { id: true, kind: true, currentIntervalEnd: true, metadata: true },
  })
  // Plans waiting for the studio's decision never reach the provider, so they
  // are left out here and cannot crowd out plans that can be repaired. So are
  // plans recently found still waiting for an older plan to finish.
  const due = candidates
    .filter((candidate) => renewalSetupRepairIsDue(readRenewalSetupRepairState(candidate.metadata), now))
    .filter((candidate) => readRenewalSetupStudioDecision(candidate.metadata) !== "DO_NOT_RESTART")
    .filter((candidate) => {
      const lastScopeCheckAt = readLastScopeCheckAt(candidate.metadata)
      return !lastScopeCheckAt || now.getTime() - lastScopeCheckAt.getTime() >= SCOPE_RECHECK_AFTER_MS
    })
    .filter(
      (candidate) =>
        renewalSetupRepairNextChargeAt({
          kind: candidate.kind,
          currentIntervalEnd: candidate.currentIntervalEnd,
          now,
          restartLapsedMemberships:
            readRenewalSetupStudioDecision(candidate.metadata) === "RESTART_NOW" ||
            RESTART_LAPSED_MEMBERSHIPS_ON_REPAIR,
        }).ok
    )
    .slice(0, Math.max(1, Math.min(20, limit)))
  const results: RenewalSetupRepairOutcome[] = []
  for (const candidate of due) {
    try {
      results.push(await repairRenewalSetupFromOriginalPurchase(candidate.id, { now }))
    } catch (error) {
      console.error("Renewal set-up repair failed:", candidate.id, error)
      results.push({ planId: candidate.id, outcome: "failed", error: "UNEXPECTED" })
    }
  }
  return {
    checked: due.length,
    activated: results.filter((result) => result.outcome === "activated").length,
    waitingForStudio: candidates.length - due.length,
    waitingForOtherPlan: results.filter((result) => result.outcome === "waiting_for_other_plan").length,
    failed: results.filter((result) => result.outcome === "failed").length,
    results,
  }
}
