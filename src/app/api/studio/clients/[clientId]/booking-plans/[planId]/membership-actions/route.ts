import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { resolveMembershipPauseWindow } from "@/lib/client-booking-plans"
import { buildClientNoteAuthor } from "@/lib/client-notes"
import type { MembershipActionActor } from "@/lib/membership-audit-notes"
import {
  cancelScheduledMembershipPause,
  countBookingsBeyondRestartPeriod,
  endMembershipPauseNow,
  pauseMembershipForMember,
  studioCanTakeRenewalPayments,
} from "@/lib/membership-pause-actions"
import { resolveMembershipPauseStatus, resolveRestartPeriodEnd } from "@/lib/membership-pause-state"
import { loadMembershipRenewalRetryState, retryMembershipRenewalNow } from "@/lib/membership-renewal-retry"
import { loadRenewalRestartState, setRenewalRestartDecision } from "@/lib/membership-renewal-restart"

// Pause, cancel a planned pause, end a pause today, retry a declined renewal,
// and restart (or let end) a membership whose renewal never switched on after
// purchase, for the membership cards on the studio's client page. Owners only:
// ending a pause, retrying and restarting all take a payment from the member's
// saved card.

async function requireOwner(clientId: string) {
  const session = await getSession()
  if (!session?.user?.studioId || !session.user.id || session.user.role !== "OWNER") return null
  const client = await db.client.findFirst({
    where: { id: clientId, studioId: session.user.studioId },
    select: { id: true },
  })
  if (!client) return null
  return session
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ clientId: string; planId: string }> }
) {
  const { clientId, planId } = await params
  const session = await requireOwner(clientId)
  if (!session?.user?.studioId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const studioId = session.user.studioId

  const plan = await db.clientBookingPlan.findFirst({
    where: { id: planId, studioId, clientId, kind: "MEMBERSHIP" },
    select: {
      id: true,
      kind: true,
      status: true,
      autoRenew: true,
      currentIntervalStart: true,
      currentIntervalEnd: true,
      nextChargeAt: true,
      billingInterval: true,
      billingIntervalCount: true,
      creditsPerInterval: true,
      pricePerCycle: true,
      currency: true,
      metadata: true,
      studio: { select: { id: true, subdomain: true, backupStripeEnabled: true } },
      providerBillingAgreements: {
        where: { status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] } },
        select: { billingMode: true, status: true },
      },
    },
  })
  if (!plan) return NextResponse.json({ error: "Membership not found" }, { status: 404 })

  const now = new Date()
  const pause = resolveMembershipPauseStatus(plan, now)
  const hasScheduledRenewals = plan.providerBillingAgreements.some(
    (agreement) => agreement.billingMode === "CURRENT_SCHEDULED" && agreement.status === "ACTIVE"
  )
  const providerManaged = plan.providerBillingAgreements.some((agreement) => agreement.billingMode === "PROVIDER_MANAGED")
  const canPause = plan.status === "active" && plan.autoRenew && !providerManaged && pause.state !== "scheduled"
  const pauseOptions = canPause
    ? [0, 1]
        .map((offset) =>
          resolveMembershipPauseWindow({
            nextChargeAt: plan.nextChargeAt,
            billingInterval: plan.billingInterval,
            billingIntervalCount: plan.billingIntervalCount,
            periodOffset: offset,
          })
        )
        .filter((window): window is NonNullable<typeof window> => Boolean(window))
        .map((window) => ({
          periodOffset: window.periodOffset,
          intervalStart: window.intervalStart.toISOString(),
          intervalEnd: window.intervalEnd.toISOString(),
        }))
    : []
  const renewalsRunning = studioCanTakeRenewalPayments(plan.studio)
  const restartEnd =
    pause.state === "in_progress"
      ? resolveRestartPeriodEnd({
          restartAt: now,
          billingInterval: plan.billingInterval,
          billingIntervalCount: plan.billingIntervalCount,
        })
      : null
  const laterBookings = restartEnd
    ? await countBookingsBeyondRestartPeriod({ studioId, clientId, planId, restartPeriodEnd: restartEnd })
    : 0
  const retry = await loadMembershipRenewalRetryState({ studioId, clientId, planId, now })
  const renewalSetup = await loadRenewalRestartState({ studioId, clientId, planId, now })

  return NextResponse.json(
    {
      pause,
      pauseOptions,
      restart:
        pause.state === "in_progress"
          ? {
              available: renewalsRunning && hasScheduledRenewals && Boolean(restartEnd),
              unavailableReason: !hasScheduledRenewals
                ? "This membership has no saved card set up for renewals, so it can't restart early."
                : !renewalsRunning
                  ? "Automatic membership payments are switched off for this studio right now, so it can't restart early."
                  : null,
              amount: plan.pricePerCycle,
              currency: plan.currency,
              credits: plan.creditsPerInterval,
              periodStart: now.toISOString(),
              periodEnd: restartEnd?.toISOString() || null,
              laterBookings,
            }
          : null,
      retry,
      renewalSetup,
    },
    { headers: { "Cache-Control": "no-store" } }
  )
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string; planId: string }> }
) {
  const { clientId, planId } = await params
  const session = await requireOwner(clientId)
  if (!session?.user?.studioId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const studioId = session.user.studioId
  const author = buildClientNoteAuthor(session)
  const actor: MembershipActionActor = { kind: "staff", userId: author.userId, name: author.name, role: author.role }

  const body = (await request.json().catch(() => null)) as { action?: unknown; periodOffset?: unknown } | null
  const action = typeof body?.action === "string" ? body.action : ""

  try {
    if (action === "pause") {
      const rawOffset = Number(body?.periodOffset ?? 0)
      const periodOffset = Number.isFinite(rawOffset) ? Math.max(0, Math.min(1, Math.trunc(rawOffset))) : 0
      const result = await pauseMembershipForMember({ studioId, clientId, planId, periodOffset, actor })
      return NextResponse.json(result, { status: result.ok ? 200 : result.code === "not_found" ? 404 : 409 })
    }
    if (action === "cancel_pause") {
      const result = await cancelScheduledMembershipPause({ studioId, clientId, planId, actor })
      return NextResponse.json(result, { status: result.ok ? 200 : result.code === "not_found" ? 404 : 409 })
    }
    if (action === "end_pause_now") {
      const result = await endMembershipPauseNow({ studioId, clientId, planId, actor })
      return NextResponse.json(result, { status: result.ok ? 200 : result.code === "not_found" ? 404 : 409 })
    }
    if (action === "retry_payment_now") {
      const result = await retryMembershipRenewalNow({ studioId, clientId, planId, actor })
      return NextResponse.json(result, { status: result.ok ? 200 : result.code === "not_found" ? 404 : 409 })
    }
    if (action === "restart_renewal_now" || action === "let_membership_end") {
      const result = await setRenewalRestartDecision({
        studioId,
        clientId,
        planId,
        decision: action === "restart_renewal_now" ? "RESTART_NOW" : "DO_NOT_RESTART",
        actor,
      })
      return NextResponse.json(result, { status: result.ok ? 200 : result.code === "not_found" ? 404 : 409 })
    }
    return NextResponse.json({ error: "Choose a membership action." }, { status: 400 })
  } catch (error) {
    console.error("Membership action failed", { action, planId, error })
    return NextResponse.json(
      { ok: false, message: "Something went wrong and nothing was changed. Try again, or contact CURRENT if it keeps happening." },
      { status: 500 }
    )
  }
}
