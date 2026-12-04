import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  addMembershipAuditNote,
  describeMembershipActor,
  formatMembershipNoteMoney,
  type MembershipActionActor,
} from "@/lib/membership-audit-notes"
import { studioCanTakeRenewalPayments } from "@/lib/membership-pause-actions"
import { resolveRestartPeriodEnd } from "@/lib/membership-pause-state"
import {
  readRenewalSetupRepairState,
  RENEWAL_SETUP_REPAIR_MAX_ATTEMPTS,
  RENEWAL_SETUP_REPAIR_ROUND,
  renewalSetupRepairRoute,
} from "@/lib/payments/provider-renewal-setup-repair"
import { readRenewalSetupStudioDecision } from "@/lib/payments/renewal-setup-decision"

// A membership whose renewal was never switched on at checkout (our fault,
// not the member's) is switched on by the renewal set-up repair while its
// paid time is still running. Once that time has run out, switching renewal
// on means charging the member today, so the studio owner decides: restart
// now (the saved card is charged and a new period starts today) or let it
// end. This reads that state for the client page and records the choice; the
// repair job does the rest within a few minutes and never charges twice.

export type RenewalRestartState =
  | { kind: "none" }
  | { kind: "switching_on"; renewsAt: string }
  | {
      kind: "needs_decision"
      ranOutAt: string | null
      amount: number | null
      currency: string
      credits: number | null
      periodStart: string
      periodEnd: string | null
      canRestart: boolean
      unavailableReason: string | null
    }
  | { kind: "restart_requested"; requestedAt: string | null }
  | { kind: "restart_failed"; reason: string | null }
  | { kind: "letting_end"; decidedAt: string | null }

const OTHER_LIVE_MEMBERSHIP_STATUSES = ["active", "ending", "pending_payment", "billing"]

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

const planSelect = {
  id: true,
  studioId: true,
  clientId: true,
  kind: true,
  status: true,
  source: true,
  title: true,
  locationId: true,
  currentIntervalEnd: true,
  pricePerCycle: true,
  currency: true,
  creditsPerInterval: true,
  billingInterval: true,
  billingIntervalCount: true,
  metadata: true,
  studio: { select: { id: true, subdomain: true, backupStripeEnabled: true } },
  providerBillingAgreements: { select: { status: true, billingMode: true, metadata: true } },
} satisfies Prisma.ClientBookingPlanSelect

type RestartPlan = Prisma.ClientBookingPlanGetPayload<{ select: typeof planSelect }>

function repairRoute(plan: RestartPlan) {
  return renewalSetupRepairRoute({
    kind: plan.kind,
    status: plan.status,
    source: plan.source,
    metadata: plan.metadata,
    agreements: plan.providerBillingAgreements.map((agreement) => ({
      status: agreement.status,
      billingMode: agreement.billingMode,
      source: isRecord(agreement.metadata) && typeof agreement.metadata.source === "string" ? agreement.metadata.source : null,
    })),
  })
}

// Another membership of the member's at the same location that is current:
// they may have bought again since this one ran out, and must never pay for
// the same time twice.
async function otherLiveMembership(tx: Prisma.TransactionClient, plan: RestartPlan) {
  return tx.clientBookingPlan.findFirst({
    where: {
      studioId: plan.studioId,
      clientId: plan.clientId,
      kind: "MEMBERSHIP",
      locationId: plan.locationId,
      id: { not: plan.id },
      status: { in: OTHER_LIVE_MEMBERSHIP_STATUSES },
    },
    select: { id: true, title: true },
  })
}

function decisionTime(metadata: Prisma.JsonValue | null) {
  const state = isRecord(metadata) && isRecord(metadata.renewalSetupRepair) ? metadata.renewalSetupRepair : null
  return typeof state?.studioDecisionAt === "string" ? state.studioDecisionAt : null
}

export async function loadRenewalRestartState(input: {
  studioId: string
  clientId: string
  planId: string
  now?: Date
}): Promise<RenewalRestartState> {
  const now = input.now || new Date()
  const plan = await db.clientBookingPlan.findFirst({
    where: { id: input.planId, studioId: input.studioId, clientId: input.clientId, kind: "MEMBERSHIP" },
    select: planSelect,
  })
  if (!plan || !repairRoute(plan)) return { kind: "none" }

  const decision = readRenewalSetupStudioDecision(plan.metadata)
  if (decision === "DO_NOT_RESTART") return { kind: "letting_end", decidedAt: decisionTime(plan.metadata) }
  const repairState = readRenewalSetupRepairState(plan.metadata)
  if (repairState.attempts >= RENEWAL_SETUP_REPAIR_MAX_ATTEMPTS) {
    return { kind: "restart_failed", reason: repairState.lastError }
  }
  if (decision === "RESTART_NOW") return { kind: "restart_requested", requestedAt: decisionTime(plan.metadata) }
  if (plan.currentIntervalEnd && plan.currentIntervalEnd > now) {
    return { kind: "switching_on", renewsAt: plan.currentIntervalEnd.toISOString() }
  }

  const other = await db.$transaction((tx) => otherLiveMembership(tx, plan))
  const renewalsRunning = studioCanTakeRenewalPayments(plan.studio)
  const periodEnd = resolveRestartPeriodEnd({
    restartAt: now,
    billingInterval: plan.billingInterval,
    billingIntervalCount: plan.billingIntervalCount,
  })
  return {
    kind: "needs_decision",
    ranOutAt: plan.currentIntervalEnd?.toISOString() || null,
    amount: plan.pricePerCycle,
    currency: plan.currency,
    credits: plan.creditsPerInterval,
    periodStart: now.toISOString(),
    periodEnd: periodEnd?.toISOString() || null,
    canRestart: !other && renewalsRunning && Boolean(periodEnd),
    unavailableReason: other
      ? `They already have a current ${other.title} membership, so restarting this one could charge them twice.`
      : !renewalsRunning
        ? "Automatic membership payments are switched off for this studio right now, so it can't restart."
        : !periodEnd
          ? "This membership has no billing period set, so it can't restart."
          : null,
  }
}

export type RenewalRestartDecisionResult =
  | { ok: true; message: string }
  | { ok: false; code: "not_found" | "not_eligible"; message: string }

export async function setRenewalRestartDecision(input: {
  studioId: string
  clientId: string
  planId: string
  decision: "RESTART_NOW" | "DO_NOT_RESTART"
  actor: MembershipActionActor
  now?: Date
}): Promise<RenewalRestartDecisionResult> {
  const now = input.now || new Date()
  const result = await db.$transaction(async (tx) => {
    // Same lock as the renewal workers and the repair job take first.
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} AND "studioId" = ${input.studioId} AND "clientId" = ${input.clientId} FOR UPDATE`
    )
    const plan = await tx.clientBookingPlan.findFirst({
      where: { id: input.planId, studioId: input.studioId, clientId: input.clientId, kind: "MEMBERSHIP" },
      select: planSelect,
    })
    if (!plan) return { ok: false as const, code: "not_found" as const, message: "Membership not found." }
    const existingDecision = readRenewalSetupStudioDecision(plan.metadata)
    // A restart that could not go through can still be turned into "let it end".
    const restartGaveUp =
      existingDecision === "RESTART_NOW" &&
      input.decision === "DO_NOT_RESTART" &&
      readRenewalSetupRepairState(plan.metadata).attempts >= RENEWAL_SETUP_REPAIR_MAX_ATTEMPTS
    if (!repairRoute(plan) || (existingDecision && !restartGaveUp)) {
      return { ok: false as const, code: "not_eligible" as const, message: "This membership no longer needs a decision. Nothing was changed." }
    }
    if (input.decision === "RESTART_NOW") {
      if (plan.currentIntervalEnd && plan.currentIntervalEnd > now) {
        return {
          ok: false as const,
          code: "not_eligible" as const,
          message: "This membership hasn't run out yet. Renewal switches back on by itself. Nothing was changed.",
        }
      }
      const other = await otherLiveMembership(tx, plan)
      if (other) {
        return {
          ok: false as const,
          code: "not_eligible" as const,
          message: `They already have a current ${other.title} membership, so this one wasn't restarted. Nothing was changed.`,
        }
      }
      if (!studioCanTakeRenewalPayments(plan.studio)) {
        return {
          ok: false as const,
          code: "not_eligible" as const,
          message: "Automatic membership payments are switched off for this studio right now. Nothing was changed.",
        }
      }
    }
    const metadata = isRecord(plan.metadata) ? { ...plan.metadata } : {}
    const previous = isRecord(metadata.renewalSetupRepair) ? metadata.renewalSetupRepair : {}
    await tx.clientBookingPlan.update({
      where: { id: plan.id },
      data: {
        metadata: {
          ...metadata,
          renewalSetupRepair: {
            ...previous,
            studioDecision: input.decision,
            studioDecisionAt: now.toISOString(),
            studioDecisionBy: describeMembershipActor(input.actor),
            // A fresh decision gets a fresh set of tries, straight away.
            ...(input.decision === "RESTART_NOW"
              ? { round: RENEWAL_SETUP_REPAIR_ROUND, attempts: 0, lastAttemptAt: null, lastScopeCheckAt: null }
              : {}),
          },
        } as Prisma.InputJsonObject,
      },
    })
    return { ok: true as const, plan }
  })
  if (!result.ok) return result

  const price = formatMembershipNoteMoney(result.plan.pricePerCycle, result.plan.currency)
  await addMembershipAuditNote({
    studioId: input.studioId,
    clientId: input.clientId,
    actor: input.actor,
    content:
      input.decision === "RESTART_NOW"
        ? `${result.plan.title} restarted by ${describeMembershipActor(input.actor)}. Its renewal had never switched on after purchase. ${price} is taken from the saved card within about 10 minutes and a new period starts today.`
        : `${describeMembershipActor(input.actor)} chose to let ${result.plan.title} end. Its renewal had never switched on after purchase, so nothing more is charged.`,
  })
  return {
    ok: true,
    message:
      input.decision === "RESTART_NOW"
        ? `Restarting. ${price} is taken from their saved card within about 10 minutes and a new period starts today.`
        : "Done. This membership won't renew and closes by itself.",
  }
}
