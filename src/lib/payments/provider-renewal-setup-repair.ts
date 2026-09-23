import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { verifyAndPersistRecurringAuthority } from "./provider-booking-finalization"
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

export const RENEWAL_SETUP_REPAIR_SOURCE = "provider_initial_recurring_setup_pending"
export const RENEWAL_SETUP_REPAIR_MAX_ATTEMPTS = 3
const RETRY_AFTER_MS = 6 * 60 * 60 * 1000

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
  return {
    attempts: typeof state?.attempts === "number" ? state.attempts : 0,
    lastAttemptAt: typeof state?.lastAttemptAt === "string" ? state.lastAttemptAt : null,
    lastError: typeof state?.lastError === "string" ? state.lastError : null,
  }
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
            attempts: state.attempts + 1,
            lastAttemptAt: now.toISOString(),
            lastError: error ? error.slice(0, 300) : null,
          },
        } as Prisma.InputJsonObject,
      },
    })
  })
}

export type RenewalSetupRepairOutcome =
  | { planId: string; outcome: "activated"; nextChargeAt: string | null }
  | { planId: string; outcome: "waiting_for_studio"; reason: "PERIOD_ENDED" | "NO_PERIOD" }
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
  const placeholders = plan.providerBillingAgreements.filter(
    (agreement) =>
      agreement.status === "PAUSED" &&
      agreement.billingMode === "CURRENT_SCHEDULED" &&
      isRecord(agreement.metadata) &&
      agreement.metadata.source === RENEWAL_SETUP_REPAIR_SOURCE
  )
  if (placeholders.length !== 1) return { planId, outcome: "not_eligible", reason: "NO_SINGLE_PLACEHOLDER" }
  const placeholder = placeholders[0]
  const initialPaymentId =
    isRecord(placeholder.metadata) && typeof placeholder.metadata.initialPaymentId === "string"
      ? placeholder.metadata.initialPaymentId
      : null
  if (!initialPaymentId) return { planId, outcome: "not_eligible", reason: "NO_ORIGINAL_PAYMENT" }

  const timing = renewalSetupRepairNextChargeAt({
    kind: plan.kind,
    currentIntervalEnd: plan.currentIntervalEnd,
    now,
    restartLapsedMemberships,
  })
  if (!timing.ok) return { planId, outcome: "waiting_for_studio", reason: timing.reason }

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
    operation.providerAccount.id !== placeholder.providerAccountId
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

  const periodStart = plan.kind === "MEMBERSHIP" ? plan.currentIntervalStart : placeholder.currentPeriodStart
  const periodEnd = plan.kind === "MEMBERSHIP" ? plan.currentIntervalEnd : placeholder.currentPeriodEnd
  const effectiveFrom = placeholder.effectiveFrom || periodStart || authority.consent.consentedAt

  const activated = await db.$transaction(async (tx) => {
    // Same lock order as the renewal workers and cancellation.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${plan.id} FOR UPDATE`)
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "clientBookingPlanId" = ${plan.id} FOR UPDATE`
    )
    const current = await tx.clientBookingPlan.findUnique({
      where: { id: plan.id },
      select: {
        status: true,
        metadata: true,
        providerBillingAgreements: { select: { id: true, status: true, version: true } },
      },
    })
    if (
      !current ||
      current.status !== plan.status ||
      current.providerBillingAgreements.some((agreement) =>
        (OPEN_AGREEMENT_STATUSES as readonly string[]).includes(agreement.status)
      ) ||
      !current.providerBillingAgreements.some(
        (agreement) => agreement.id === placeholder.id && agreement.status === "PAUSED"
      )
    ) {
      return false
    }
    const latestVersion = Math.max(0, ...current.providerBillingAgreements.map((agreement) => agreement.version))
    await tx.providerBillingAgreement.update({
      where: { id: placeholder.id },
      data: { status: "SUPERSEDED", effectiveUntil: now },
    })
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
          initialPaymentId: payment.id,
          checkoutOperationId: operation.id,
          supersededAgreementId: placeholder.id,
          planKind: plan.kind,
        },
      },
    })
    const metadata = isRecord(current.metadata) ? { ...current.metadata } : {}
    const identity = isRecord(metadata.providerBookingRenewalIdentity)
      ? { ...metadata.providerBookingRenewalIdentity, activationState: "PENDING_AUTHORITY", recurringSetupRequired: false }
      : metadata.providerBookingRenewalIdentity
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
          ...(identity !== undefined ? { providerBookingRenewalIdentity: identity } : {}),
          renewalSetupRepair: {
            ...(isRecord(metadata.renewalSetupRepair) ? metadata.renewalSetupRepair : {}),
            ...readRenewalSetupRepairState(current.metadata),
            repairedAt: now.toISOString(),
            supersededAgreementId: placeholder.id,
            nextChargeAt: timing.nextChargeAt?.toISOString() || null,
          },
        } as Prisma.InputJsonObject,
      },
    })
    return true
  })
  if (!activated) return { planId, outcome: "not_eligible", reason: "CHANGED_DURING_REPAIR" }
  return { planId, outcome: "activated", nextChargeAt: timing.nextChargeAt?.toISOString() || null }
}

/** Retries renewal set-up for purchases left with a paused placeholder. */
export async function processPendingRenewalSetupRepairs(limit = 5, options: { now?: Date } = {}) {
  const now = options.now ?? new Date()
  const candidates = await db.clientBookingPlan.findMany({
    where: {
      kind: { in: ["MEMBERSHIP", "PACK"] },
      status: { in: ["payment_method_required", "manual_review"] },
      providerBillingAgreements: {
        some: {
          status: "PAUSED",
          billingMode: "CURRENT_SCHEDULED",
          metadata: { path: ["source"], equals: RENEWAL_SETUP_REPAIR_SOURCE },
        },
        none: { status: { in: [...OPEN_AGREEMENT_STATUSES] } },
      },
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: 200,
    select: { id: true, kind: true, currentIntervalEnd: true, metadata: true },
  })
  // Plans waiting for the studio's decision never reach the provider, so they
  // are left out here and cannot crowd out plans that can be repaired.
  const due = candidates
    .filter((candidate) => renewalSetupRepairIsDue(readRenewalSetupRepairState(candidate.metadata), now))
    .filter((candidate) => readRenewalSetupStudioDecision(candidate.metadata) !== "DO_NOT_RESTART")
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
    failed: results.filter((result) => result.outcome === "failed").length,
    results,
  }
}
