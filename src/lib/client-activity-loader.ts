import { db } from "@/lib/db"
import { getClassCancellationHours, getNonRefundableCancellationHours } from "@/lib/cancellation-policy"
import { getStudioFeatureValue } from "@/lib/studio-features/store"
import { resolveClassSessionTimeZone, resolveStudioTimeZone } from "@/lib/timezone"
import {
  buildClientActivityStream,
  type ActivityClassSession,
  type ClientActivityCategory,
} from "@/lib/client-activity-stream"

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 2000
const CATEGORIES: ClientActivityCategory[] = ["booking", "cancellation", "attendance", "purchase", "credit", "membership", "waitlist"]

// Loads everything that has happened on one client's account and returns it as a
// display-ready, newest-first stream. Returns null when the client is not in the studio.
export async function loadClientActivity(args: { studioId: string; clientId: string; searchParams: URLSearchParams }) {
  const { studioId, clientId, searchParams } = args
  const requestedLimit = Number.parseInt(searchParams.get("limit") || "", 10)
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), MAX_LIMIT) : DEFAULT_LIMIT
  const requestedCategories = (searchParams.get("categories") || "")
    .split(",")
    .filter((value): value is ClientActivityCategory => CATEGORIES.includes(value as ClientActivityCategory))

  const [studio, client] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: { timezone: true, country: true, nonRefundableCancellationHours: true },
    }),
    db.client.findFirst({ where: { id: clientId, studioId }, select: { id: true } }),
  ])
  if (!studio || !client) return null
  const studioTimeZone = resolveStudioTimeZone({ studioTimeZone: studio.timezone, country: studio.country })

  const classSessionSelect = {
    id: true,
    startTime: true,
    timezone: true,
    classType: { select: { name: true } },
    teacher: { select: { user: { select: { firstName: true, lastName: true } } } },
    location: { select: { name: true, timezone: true } },
  } as const

  const [bookings, ledger, payments, refunds, plans, waitlist] = await Promise.all([
    db.booking.findMany({
      where: { studioId, clientId },
      select: {
        id: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        cancelledAt: true,
        cancellationReason: true,
        notes: true,
        paidAmount: true,
        cashPaidAmountMinor: true,
        membershipCreditStatus: true,
        paymentId: true,
        attendeeName: true,
        isPrimarySeat: true,
        classSession: { select: classSessionSelect },
        payment: { select: { amount: true, amountMinor: true, currency: true, status: true } },
      },
    }),
    db.clientCreditLedger.findMany({
      where: { studioId, clientId },
      select: {
        id: true,
        delta: true,
        reason: true,
        source: true,
        createdAt: true,
        metadata: true,
        bookingId: true,
        paymentId: true,
        location: { select: { name: true } },
        clientCreditGrant: { select: { title: true, kind: true, expiresAt: true } },
        clientBookingPlan: { select: { title: true, kind: true } },
      },
    }),
    db.payment.findMany({
      where: { studioId, clientId },
      select: {
        id: true,
        amount: true,
        amountMinor: true,
        currency: true,
        status: true,
        origin: true,
        collectionMethod: true,
        description: true,
        failureMessage: true,
        createdAt: true,
        settledAt: true,
        initiatedByUser: { select: { firstName: true, lastName: true } },
        bookings: { select: { id: true } },
      },
    }),
    db.paymentRefund.findMany({
      where: { studioId, payment: { clientId } },
      select: {
        id: true,
        paymentId: true,
        bookingId: true,
        amountMinor: true,
        currency: true,
        status: true,
        source: true,
        requestedAt: true,
        completedAt: true,
      },
    }),
    db.clientBookingPlan.findMany({
      where: { studioId, clientId, kind: "MEMBERSHIP" },
      select: {
        id: true,
        title: true,
        kind: true,
        source: true,
        createdAt: true,
        startDate: true,
        cancelledAt: true,
        sourceMembershipArrangements: {
          // Only links that restarted the membership replace it; a link that only
          // collected an earlier balance leaves it as it was.
          where: { status: "COMPLETED", action: { not: "COLLECT_HISTORIC_ONLY" } },
          select: { id: true },
          take: 1,
        },
      },
    }),
    db.waitlist.findMany({
      where: { studioId, clientId },
      select: { id: true, status: true, createdAt: true, notifiedAt: true, classSession: { select: classSessionSelect } },
    }),
  ])

  const toActivityClassSession = (cls: (typeof bookings)[number]["classSession"]): ActivityClassSession => ({
    id: cls.id,
    startTime: cls.startTime,
    timeZone: resolveClassSessionTimeZone({
      classSessionTimeZone: cls.timezone,
      locationTimeZone: cls.location.timezone,
      studioTimeZone,
    }),
    className: cls.classType.name,
    teacherName: `${cls.teacher.user.firstName} ${cls.teacher.user.lastName}`.trim(),
    locationName: cls.location.name,
  })

  const allEvents = buildClientActivityStream({
    timeZone: studioTimeZone,
    cancellationWindowHours: getNonRefundableCancellationHours(studio.nonRefundableCancellationHours),
    bookings: bookings.map((booking) => ({
      ...booking,
      classSession: toActivityClassSession(booking.classSession),
      payment: booking.payment
        ? {
            amountMinor: booking.payment.amountMinor ?? Math.round(booking.payment.amount),
            currency: booking.payment.currency,
            status: booking.payment.status,
          }
        : null,
    })),
    ledger: ledger.map((row) => ({
      id: row.id,
      delta: row.delta,
      reason: row.reason,
      source: row.source,
      createdAt: row.createdAt,
      metadata: row.metadata,
      bookingId: row.bookingId,
      paymentId: row.paymentId,
      locationName: row.location?.name ?? null,
      grant: row.clientCreditGrant,
      plan: row.clientBookingPlan,
    })),
    payments: payments.map((payment) => ({
      id: payment.id,
      amountMinor: payment.amountMinor ?? Math.round(payment.amount),
      currency: payment.currency,
      status: payment.status,
      origin: payment.origin,
      collectionMethod: payment.collectionMethod,
      description: payment.description,
      failureMessage: payment.failureMessage,
      createdAt: payment.createdAt,
      settledAt: payment.settledAt,
      initiatedByName: payment.initiatedByUser
        ? `${payment.initiatedByUser.firstName} ${payment.initiatedByUser.lastName}`.trim()
        : null,
      bookingIds: payment.bookings.map((booking) => booking.id),
    })),
    refunds,
    plans: plans.map(({ sourceMembershipArrangements, ...plan }) => ({
      ...plan,
      replacedByPaymentLink: sourceMembershipArrangements.length > 0,
    })),
    waitlist: waitlist.map((entry) => ({ ...entry, classSession: toActivityClassSession(entry.classSession) })),
  })

  const counts = Object.fromEntries(CATEGORIES.map((category) => [category, 0])) as Record<ClientActivityCategory, number>
  for (const event of allEvents) counts[event.category] += 1

  const filtered =
    requestedCategories.length > 0 ? allEvents.filter((event) => requestedCategories.includes(event.category)) : allEvents

  return {
    timeZone: studioTimeZone,
    cancellationWindowHours: getNonRefundableCancellationHours(studio.nonRefundableCancellationHours),
    eventCancellationWindowHours: getClassCancellationHours({
      nonRefundableCancellationHours: studio.nonRefundableCancellationHours,
      eventCancellationHours: await getStudioFeatureValue(studioId, "booking.eventCancellationHours"),
      isEvent: true,
    }),
    total: filtered.length,
    counts,
    hasMore: filtered.length > limit,
    events: filtered.slice(0, limit),
  }
}
