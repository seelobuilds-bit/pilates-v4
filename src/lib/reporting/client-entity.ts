import {
  addCountToMonthlyBuckets,
  buildMonthlyBucketLookup,
  buildMonthlyCountBuckets,
} from "./monthly"
import { roundTo } from "./metrics"
import { resolveBookingRevenue } from "./revenue"
import { buildNonCancelledBookingAggregate } from "./booking-aggregates"
import { standalonePaymentRevenue, type StandaloneReportPayment } from "./standalone-payments"
import { convertReportCurrency } from "./currency-conversion"

export type ClientEntityBookingLike = {
  status: string
  paidAmount: number | null
  createdAt: Date
  payment?: {
    status?: string | null
    refundedAmount?: number | null
    refundedAt?: Date | null
    currency?: string | null
  } | null
  cancelledAt?: Date | null
  cancellationReason?: string | null
  creditLedger?: Array<{
    delta: number
    reason: string
    source?: string | null
    createdAt: Date
  }>
  classSession: {
    startTime: Date
    classType: {
      name: string
      price: number
    }
    teacher: {
      user: {
        firstName: string
        lastName: string
      }
    }
    location: {
      name: string
    }
  }
}

export type ClientEntityMessageLike = {
  id: string
  channel: "CHAT" | "EMAIL" | "SMS"
  direction: "INBOUND" | "OUTBOUND"
  subject: string | null
  body: string
  createdAt: Date
}

function resolveActivityAction(status: string) {
  if (status === "CONFIRMED") return "Booked"
  if (status === "COMPLETED") return "Completed"
  if (status === "CANCELLED") return "Cancelled"
  if (status === "NO_SHOW") return "No Show"
  if (status === "PENDING") return "Pending"
  return "Updated"
}

function resolveCancellationActor(reason: string | null | undefined) {
  const normalized = (reason || "").toLowerCase()
  if (normalized.includes("client cancelled") || normalized.includes("mobile_client_cancellation")) return "client"
  if (
    normalized.includes("staff cancelled") ||
    normalized.includes("studio") ||
    normalized.includes("class cancelled by studio") ||
    normalized.includes("owner")
  ) {
    return "studio"
  }
  return "not recorded"
}

function formatRefundForTimeline(payment: ClientEntityBookingLike["payment"]) {
  const amount = payment?.refundedAmount
  if (!amount || amount <= 0) return null
  const currency = (payment?.currency || "usd").toUpperCase()
  const refundedAt = payment.refundedAt ? ` at ${payment.refundedAt.toLocaleString()}` : ""
  return `Refunded ${currency} ${amount.toFixed(2)}${refundedAt}`
}

function formatCreditsForTimeline(booking: ClientEntityBookingLike) {
  const restoredCredits = (booking.creditLedger || [])
    .filter((entry) => entry.delta > 0 && entry.reason.toLowerCase().includes("cancellation"))
    .reduce((sum, entry) => sum + entry.delta, 0)

  if (restoredCredits <= 0) return null
  const latestRestore = (booking.creditLedger || [])
    .filter((entry) => entry.delta > 0 && entry.reason.toLowerCase().includes("cancellation"))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
  const restoredAt = latestRestore ? ` at ${latestRestore.createdAt.toLocaleString()}` : ""
  return `${restoredCredits} credit${restoredCredits === 1 ? "" : "s"} added back${restoredAt}`
}

export function buildClientEntityStats(params: {
  reportBookings: ClientEntityBookingLike[]
  reportPayments?: StandaloneReportPayment[]
  endDate: Date
  credits: number
  displayCurrency?: string
}) {
  const { reportBookings, reportPayments = [], endDate, credits, displayCurrency = "usd" } = params
  const { nonCancelledBookings, totalRevenue: rawTotalSpent } = buildNonCancelledBookingAggregate({
    bookings: reportBookings,
    getStatus: (booking) => booking.status,
    getRevenue: (booking) => resolveBookingRevenue(booking.paidAmount, booking.classSession.classType.price, booking.payment),
  })
  const completedClasses = reportBookings.filter((booking) => booking.status === "COMPLETED").length
  const cancelledClasses = reportBookings.filter((booking) => booking.status === "CANCELLED").length

  const paymentTotalSpent = reportPayments.reduce((sum, payment) => {
    const amount = standalonePaymentRevenue(payment, "net")
    return sum + convertReportCurrency(amount, payment.currency, displayCurrency)
  }, 0)
  const totalSpent = Math.max(rawTotalSpent, paymentTotalSpent)

  const totalBookings = nonCancelledBookings.length
  const totalBookingAttempts = reportBookings.length
  const cancelRate = totalBookingAttempts > 0 ? roundTo((cancelledClasses / totalBookingAttempts) * 100, 1) : 0

  const classCounts = new Map<string, number>()
  const teacherCounts = new Map<string, number>()
  const locationCounts = new Map<string, number>()

  for (const booking of nonCancelledBookings) {
    const className = booking.classSession.classType.name
    classCounts.set(className, (classCounts.get(className) || 0) + 1)

    const teacherName = `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`.trim()
    teacherCounts.set(teacherName, (teacherCounts.get(teacherName) || 0) + 1)

    const locationName = booking.classSession.location.name
    locationCounts.set(locationName, (locationCounts.get(locationName) || 0) + 1)
  }

  const classBreakdown = Array.from(classCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)

  const teacherBreakdown = Array.from(teacherCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)

  const locationBreakdown = Array.from(locationCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)

  const oldestBookingDate = nonCancelledBookings.reduce<Date | null>((oldest, booking) => {
    const classStart = booking.classSession.startTime
    if (!oldest || classStart < oldest) return classStart
    return oldest
  }, null)
  let avgBookingsPerMonth = 0
  if (oldestBookingDate && totalBookings > 0) {
    const monthDiff =
      (endDate.getFullYear() - oldestBookingDate.getFullYear()) * 12 +
      (endDate.getMonth() - oldestBookingDate.getMonth()) +
      1
    const activeMonths = Math.max(1, monthDiff)
    avgBookingsPerMonth = roundTo(totalBookings / activeMonths, 1)
  }

  const monthlyBuckets = buildMonthlyCountBuckets(endDate, 6)
  const bucketLookup = buildMonthlyBucketLookup(monthlyBuckets)
  for (const booking of nonCancelledBookings) {
    addCountToMonthlyBuckets(bucketLookup, new Date(booking.classSession.startTime))
  }

  const activityTimeline = reportBookings.slice(0, 10).map((booking) => {
    const classDate = new Date(booking.classSession.startTime)
    const action = resolveActivityAction(booking.status)
    if (booking.status === "CANCELLED") {
      const cancelledAt = booking.cancelledAt || booking.createdAt
      const cancellationParts = [
        `Cancelled by ${resolveCancellationActor(booking.cancellationReason)}`,
        formatRefundForTimeline(booking.payment),
        formatCreditsForTimeline(booking),
      ].filter(Boolean)

      return {
        date: cancelledAt.toLocaleString(),
        action,
        details: `${booking.classSession.classType.name} - ${classDate.toLocaleDateString()} ${classDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. ${cancellationParts.join(". ")}`,
      }
    }

    return {
      date: new Date(booking.createdAt).toLocaleDateString(),
      action,
      details: `${booking.classSession.classType.name} - ${classDate.toLocaleDateString()} ${classDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
    }
  })

  return {
    totalSpent: roundTo(totalSpent, 2),
    totalBookings,
    completedClasses,
    cancelRate,
    avgBookingsPerMonth,
    membershipType: credits > 0 ? `${credits} active credit${credits === 1 ? "" : "s"}` : "No active credits",
    favoriteClass: classBreakdown[0]?.name || "No data yet",
    favoriteTeacher: teacherBreakdown[0]?.name || "No data yet",
    favoriteLocation: locationBreakdown[0]?.name || "No data yet",
    classBreakdown,
    teacherBreakdown,
    locationBreakdown,
    monthlyBookings: monthlyBuckets.map(({ month, count }) => ({ month, count })),
    activityTimeline,
  }
}

export function mapClientCommunications(messages: ClientEntityMessageLike[]) {
  return messages.map((message) => ({
    id: message.id,
    type: message.channel === "CHAT" ? "chat" : message.channel === "SMS" ? "sms" : "email",
    direction: message.direction === "INBOUND" ? "inbound" : "outbound",
    subject: message.subject || undefined,
    content: message.body,
    timestamp: message.createdAt.toISOString(),
  }))
}
