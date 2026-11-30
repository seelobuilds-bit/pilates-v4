import { isAttendedBookingStatus } from "./attendance"
import { ratioPercentage, roundCurrency, roundTo } from "./metrics"
import {
  isReportableNonRefundableCancellation,
  nonRefundableCancellationRevenueKept,
} from "./non-refundable-cancellations"
import { resolveBookingRevenue } from "./revenue"
import { buildStudioReportSeries, type StudioReportSeriesPoint } from "./studio-report-series"
import { describeCancellationReason, describeStatus } from "../plain-words"
import {
  type RevenueRefundMode,
  resolveStoreOrderRevenue,
  storeOrderLabel,
  storeRevenueDate,
  storeSourceName,
  type StoreRevenueOrderLike,
} from "./store-revenue"
import {
  standalonePaymentDate,
  standalonePaymentLabel,
  standalonePaymentRevenueSlices,
  type StandaloneReportPayment,
} from "./standalone-payments"
import { convertReportCurrency } from "./currency-conversion"

export type StudioReportMetricDrilldownId =
  | "revenue"
  | "bookings"
  | "uniqueClients"
  | "newClients"
  | "classes"
  | "attendance"
  | "fillRate"
  | "lateCancellationCount"
  | "lateCancellationRevenueKept"

type MetricFormat = "currency" | "number" | "percent"

export type StudioReportMetricDrilldownRow = {
  id: string
  label: string
  secondaryLabel: string | null
  date: string | null
  value: number
  status?: string | null
  /** The status in plain words, for the table ("Didn't show up", "Paid"). */
  statusLabel?: string | null
  metadata?: Record<string, string | number | boolean | null>
}

type DrilldownBooking = {
  status: string
  clientId: string
  paidAmount: number | null
  currency?: string | null
  payment?: {
    status?: string | null
    refundedAmount?: number | null
    currency?: string | null
  } | null
  classSession: {
    startTime: Date
    teacherId?: string | null
    classType: {
      name?: string | null
      price: number | null
    }
    location?: {
      name: string
    } | null
  }
}

type DrilldownClassSession = {
  id: string
  capacity: number
  startTime: Date
  classType: {
    name: string
    price: number | null
  }
  location: {
    id: string
    name: string
  }
  teacher?: {
    user: {
      firstName: string | null
      lastName: string | null
    }
  } | null
  bookings: Array<{
    status: string
    clientId?: string
    paidAmount?: number | null
  }>
  _count?: {
    waitlists: number
  }
}

type DrilldownClient = {
  id: string
  createdAt: Date
  credits?: number | null
  isActive?: boolean | null
}

type DrilldownCancellation = {
  clientId: string
  cancellationReason: string | null
  paidAmount: number | null
  classSession: {
    startTime: Date
    capacity: number
  }
  payment: {
    refundedAmount: number | null
  } | null
}

type StudioReportMetricDrilldownData = {
  bookings: DrilldownBooking[]
  storeOrders?: StoreRevenueOrderLike[]
  standalonePayments?: StandaloneReportPayment[]
  classSessions: DrilldownClassSession[]
  studioClients: DrilldownClient[]
  cancelledBookingsInPeriod: DrilldownCancellation[]
  locations?: Array<{ id: string; name: string; isActive?: boolean }>
}

const METRIC_META: Record<StudioReportMetricDrilldownId, { label: string; format: MetricFormat }> = {
  revenue: { label: "Revenue", format: "currency" },
  bookings: { label: "Bookings", format: "number" },
  uniqueClients: { label: "Unique Clients", format: "number" },
  newClients: { label: "New Clients", format: "number" },
  classes: { label: "Classes", format: "number" },
  attendance: { label: "Attendance", format: "number" },
  fillRate: { label: "Fill Rate", format: "percent" },
  lateCancellationCount: { label: "Non-refundable Cancellations", format: "number" },
  lateCancellationRevenueKept: { label: "Non-refundable Revenue Kept", format: "currency" },
}

export function isStudioReportMetricDrilldownId(value: string): value is StudioReportMetricDrilldownId {
  return Object.prototype.hasOwnProperty.call(METRIC_META, value)
}

// The studio's own calendar day (an 11pm class is not shown on the next day).
function dateKey(value: Date, timeZone = "UTC") {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(value)
  } catch {
    return value.toISOString().slice(0, 10)
  }
}

function teacherName(session: DrilldownClassSession) {
  const first = session.teacher?.user.firstName || ""
  const last = session.teacher?.user.lastName || ""
  return `${first} ${last}`.trim() || null
}

function sortRows(rows: StudioReportMetricDrilldownRow[]) {
  return rows.sort((left, right) => {
    const dateCompare = String(right.date || "").localeCompare(String(left.date || ""))
    if (dateCompare !== 0) return dateCompare
    return left.label.localeCompare(right.label)
  })
}

function attendedCount(session: DrilldownClassSession) {
  return session.bookings.filter((booking) => isAttendedBookingStatus(booking.status)).length
}

function liveBookings(data: StudioReportMetricDrilldownData) {
  return data.bookings.filter((booking) => booking.status !== "CANCELLED")
}

function resolveReportedBookingRevenue(booking: DrilldownBooking, refundMode: RevenueRefundMode) {
  if (booking.payment) return 0
  const gross = resolveBookingRevenue(booking.paidAmount, booking.classSession.classType.price, booking.payment)
  if (refundMode === "gross") return gross
  return gross
}

function resolveDisplayRevenue(amount: number, fromCurrency: string | null | undefined, displayCurrency?: string) {
  if (!displayCurrency) return roundCurrency(amount)
  return roundCurrency(convertReportCurrency(amount, fromCurrency || displayCurrency, displayCurrency))
}

function lateCancellationRows(data: StudioReportMetricDrilldownData) {
  return data.cancelledBookingsInPeriod.filter(isReportableNonRefundableCancellation)
}

function buildRows(args: {
  metricId: StudioReportMetricDrilldownId
  data: StudioReportMetricDrilldownData
  startDate: Date
  reportEndDate: Date
  refundMode?: RevenueRefundMode
  displayCurrency?: string
  locationId?: string
  timeZone?: string
}) {
  const day = (value: Date) => dateKey(value, args.timeZone)
  const { metricId, data, startDate, reportEndDate, refundMode = "net", displayCurrency, locationId } = args

  if (metricId === "revenue" || metricId === "bookings") {
    const bookingRows = liveBookings(data).map((booking, index) => {
      const value =
        metricId === "revenue"
          ? resolveDisplayRevenue(
              resolveReportedBookingRevenue(booking, refundMode),
              booking.payment?.currency || booking.currency,
              displayCurrency
            )
          : 1
      return {
        id: `${metricId}-${booking.clientId}-${booking.classSession.startTime.toISOString()}-${index}`,
        label: booking.classSession.classType.name || "Class booking",
        secondaryLabel: booking.classSession.location?.name || null,
        date: day(booking.classSession.startTime),
        value,
        status: booking.status,
        metadata: {
          clientId: booking.clientId,
          teacherId: booking.classSession.teacherId || null,
        },
      }
    })
    if (metricId === "bookings") return sortRows(bookingRows)
    const revenueBookingRows = bookingRows.filter((row) => row.value > 0)

    const storeRows: StudioReportMetricDrilldownRow[] = []
    for (const [index, order] of (data.storeOrders || []).entries()) {
      const value = resolveStoreOrderRevenue(order, { refundMode })
      if (value <= 0) continue
      storeRows.push({
        id: `revenue-store-${order.id}-${index}`,
        label: storeOrderLabel(order),
        secondaryLabel: storeSourceName(order),
        date: day(storeRevenueDate(order)),
        value: resolveDisplayRevenue(value, order.payment?.currency, displayCurrency),
        status: order.paymentStatus,
        metadata: {
          orderId: order.id,
          orderNumber: order.orderNumber || null,
          source: "STORE",
          currency: order.payment?.currency || null,
          stripeConnectedAccountId: order.payment?.stripeConnectedAccountId || null,
        },
      })
    }

    const standaloneRows: StudioReportMetricDrilldownRow[] = []
    for (const payment of data.standalonePayments || []) {
      const value = standalonePaymentRevenueSlices(payment, refundMode, {
        locationId,
      }).reduce((sum, slice) => sum + slice.amount, 0)
      if (value <= 0) continue
      standaloneRows.push({
        id: `revenue-payment-${payment.id}`,
        label: standalonePaymentLabel(payment),
        secondaryLabel: "Imported payment",
        date: day(standalonePaymentDate(payment)),
        value: resolveDisplayRevenue(value, payment.currency, displayCurrency),
        status: payment.status,
        metadata: {
          paymentId: payment.id,
          source: "PAYMENT",
          currency: payment.currency,
        },
      })
    }

    return sortRows([...revenueBookingRows, ...storeRows, ...standaloneRows])
  }

  if (metricId === "uniqueClients") {
    const seen = new Set<string>()
    const rows: StudioReportMetricDrilldownRow[] = []
    for (const booking of liveBookings(data)) {
      if (seen.has(booking.clientId)) continue
      seen.add(booking.clientId)
      rows.push({
        id: `unique-client-${booking.clientId}`,
        label: `Client ${booking.clientId}`,
        secondaryLabel: booking.classSession.classType.name || "Booked class",
        date: day(booking.classSession.startTime),
        value: 1,
        status: booking.status,
        metadata: {
          clientId: booking.clientId,
          location: booking.classSession.location?.name || null,
        },
      })
    }
    return sortRows(rows)
  }

  if (metricId === "newClients") {
    return sortRows(
      data.studioClients
        .filter((client) => client.createdAt >= startDate && client.createdAt < reportEndDate)
        .map((client) => ({
          id: `new-client-${client.id}`,
          label: `Client ${client.id}`,
          secondaryLabel: client.isActive === false ? "Inactive" : "Active",
          date: day(client.createdAt),
          value: 1,
          metadata: {
            clientId: client.id,
            credits: client.credits ?? null,
          },
        }))
    )
  }

  if (metricId === "classes" || metricId === "attendance" || metricId === "fillRate") {
    return sortRows(
      data.classSessions.map((session) => {
        const attended = attendedCount(session)
        const value =
          metricId === "classes"
            ? 1
            : metricId === "attendance"
              ? attended
              : ratioPercentage(attended, session.capacity, 1)
        return {
          id: `class-${session.id}`,
          label: session.classType.name,
          secondaryLabel: session.location.name,
          date: day(session.startTime),
          value,
          metadata: {
            capacity: session.capacity,
            attended,
            waitlist: session._count?.waitlists ?? 0,
            teacher: teacherName(session),
          },
        }
      })
    )
  }

  return sortRows(
    lateCancellationRows(data).map((booking, index) => ({
      id: `${metricId}-${booking.clientId}-${booking.classSession.startTime.toISOString()}-${index}`,
      label: `Client ${booking.clientId}`,
      secondaryLabel: describeCancellationReason(booking.cancellationReason) || "Cancelled too late for a refund",
      date: day(booking.classSession.startTime),
      value:
        metricId === "lateCancellationRevenueKept"
          ? roundCurrency(nonRefundableCancellationRevenueKept(booking))
          : 1,
      status: "CANCELLED",
      metadata: {
        clientId: booking.clientId,
        refundedAmount: booking.payment?.refundedAmount ?? 0,
      },
    }))
  )
}

function summarizeRows(metricId: StudioReportMetricDrilldownId, rows: StudioReportMetricDrilldownRow[]) {
  if (metricId === "fillRate") {
    const capacity = rows.reduce((sum, row) => sum + (Number(row.metadata?.capacity) || 0), 0)
    const attended = rows.reduce((sum, row) => sum + (Number(row.metadata?.attended) || 0), 0)
    return ratioPercentage(attended, capacity, 1)
  }

  const value = rows.reduce((sum, row) => sum + row.value, 0)
  return METRIC_META[metricId].format === "currency" ? roundCurrency(value) : roundTo(value, 0)
}

function projectSeries(metricId: StudioReportMetricDrilldownId, series: StudioReportSeriesPoint[]) {
  return series.map((point) => ({
    date: point.date,
    value: point[metricId],
  }))
}

export function buildStudioReportMetricDrilldown(args: {
  metricId: StudioReportMetricDrilldownId
  data: StudioReportMetricDrilldownData
  startDate: Date
  reportEndDate: Date
  locationId?: string
  rowLimit?: number
  refundMode?: RevenueRefundMode
  displayCurrency?: string
  timeZone?: string
}) {
  const { metricId, data, startDate, reportEndDate, locationId, rowLimit = 100, refundMode = "net", displayCurrency, timeZone = "UTC" } = args
  const rows = buildRows({ metricId, data, startDate, reportEndDate, refundMode, displayCurrency, locationId, timeZone }).map((row) => ({
    ...row,
    statusLabel: row.status ? describeStatus(row.id.startsWith("revenue-store-") || row.id.startsWith("revenue-payment-") ? "payment" : "booking", row.status) : null,
  }))
  const series = buildStudioReportSeries({
    bookings: data.bookings,
    storeOrders: data.storeOrders,
    standalonePayments: data.standalonePayments,
    classSessions: data.classSessions,
    studioClients: data.studioClients,
    cancelledBookingsInPeriod: data.cancelledBookingsInPeriod,
    startDate,
    reportEndDate,
    refundMode,
    displayCurrency,
    locationId,
    timeZone,
  })

  return {
    metric: {
      id: metricId,
      label: METRIC_META[metricId].label,
      format: METRIC_META[metricId].format,
    },
    summary: {
      value: summarizeRows(metricId, rows),
      rowCount: rows.length,
    },
    series: projectSeries(metricId, series),
    rows: rows.slice(0, rowLimit),
    selectedLocationId: locationId ?? null,
    locations: data.locations ?? [],
  }
}
