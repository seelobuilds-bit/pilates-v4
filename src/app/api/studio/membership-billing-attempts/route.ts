import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"

export const dynamic = "force-dynamic"

const ACTION_REQUIRED_DECISIONS = [
  "MANUAL_REVIEW_REQUIRED",
  "PAYMENT_METHOD_REQUIRED",
  "AUTHENTICATION_REQUIRED",
  "SUBSCRIPTION_PAUSED",
] as const

function parseDate(value: string | null, fallback: Date) {
  if (!value) return fallback
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? fallback : parsed
}

function csvCell(value: unknown) {
  const text = value instanceof Date ? value.toISOString() : value == null ? "" : String(value)
  return `"${text.replaceAll('"', '""')}"`
}

export async function GET(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  const now = new Date()
  const defaultFrom = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000)
  const from = parseDate(request.nextUrl.searchParams.get("from"), defaultFrom)
  const to = parseDate(request.nextUrl.searchParams.get("to"), now)
  if (from > to || to.getTime() - from.getTime() > 366 * 24 * 60 * 60 * 1000) {
    return NextResponse.json({ error: "Choose a valid date range of up to 366 days." }, { status: 400 })
  }

  const attemptInclude = {
    client: { select: { firstName: true, lastName: true, email: true } },
    clientBookingPlan: { select: { title: true, status: true } },
  } as const
  const attempts = await db.membershipBillingAttempt.findMany({
    where: { studioId: auth.studioId, createdAt: { gte: from, lte: to } },
    include: attemptInclude,
    orderBy: [{ createdAt: "desc" }, { attemptNumber: "desc" }],
    take: 10_000,
  })

  if (request.nextUrl.searchParams.get("format") === "csv") {
    const header = [
      "subscription_id",
      "member",
      "member_email",
      "billing_period_start",
      "attempt_number",
      "scheduled_for",
      "attempted_at",
      "decline_code",
      "error_code",
      "outcome_type",
      "bucket",
      "retry_decision",
      "status",
      "stripe_payment_intent_id",
    ]
    const rows = attempts.map((attempt) => [
      attempt.clientBookingPlanId,
      `${attempt.client.firstName} ${attempt.client.lastName}`.trim(),
      attempt.client.email,
      attempt.billingPeriodStart,
      attempt.attemptNumber,
      attempt.scheduledFor,
      attempt.attemptedAt,
      attempt.declineCode,
      attempt.errorCode,
      attempt.outcomeType,
      attempt.failureBucket,
      attempt.retryDecision,
      attempt.status,
      attempt.stripePaymentIntentId,
    ])
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n")
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="membership-billing-attempts-${now.toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "no-store",
      },
    })
  }

  const actionRequiredWhere: Prisma.MembershipBillingAttemptWhereInput = {
    studioId: auth.studioId,
    resolvedAt: null,
    retryDecision: { in: [...ACTION_REQUIRED_DECISIONS] },
  }
  const [actionRequiredCount, actionRequired] = await Promise.all([
    db.membershipBillingAttempt.count({ where: actionRequiredWhere }),
    db.membershipBillingAttempt.findMany({
      where: actionRequiredWhere,
      include: attemptInclude,
      orderBy: { createdAt: "desc" },
      take: 25,
    }),
  ])
  return NextResponse.json(
    {
      actionRequiredCount,
      actionRequired: actionRequired.map((attempt) => ({
        id: attempt.id,
        subscriptionId: attempt.clientBookingPlanId,
        planTitle: attempt.clientBookingPlan.title,
        planStatus: attempt.clientBookingPlan.status,
        memberName: `${attempt.client.firstName} ${attempt.client.lastName}`.trim(),
        memberEmail: attempt.client.email,
        decision: attempt.retryDecision,
        createdAt: attempt.createdAt.toISOString(),
      })),
    },
    { headers: { "Cache-Control": "no-store" } }
  )
}
