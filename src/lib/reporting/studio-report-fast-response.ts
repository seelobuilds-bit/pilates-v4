import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { formatCurrency } from "@/lib/utils"
import { ZERO_DECIMAL_CURRENCY_CODES } from "@/lib/currency-minor-units"
import { getDatePartsInTimeZone } from "@/lib/timezone"
import {
  convertReportCurrency,
  roundReportCurrency,
  roundReportCurrencyBucketsToAggregate,
} from "./currency-conversion"
import { buildClientSummary } from "./retention"
import { buildStudioReportPayload } from "./studio-report-payload"
import { ratioPercentage } from "./metrics"
import { buildRevenueSummary } from "./revenue-summary"
import {
  standalonePaymentRevenueSlices,
} from "./standalone-payments"
import {
  fetchClassFillRows,
  fetchPaidStoreOrdersWindow,
  fetchStandalonePaymentsWindow,
  resolveClassSessionLocationFilter,
} from "./studio-report-base-query"
import { averageClassFill, buildFillRateByDayReport } from "./fill-rate-by-day"
import {
  resolveStoreOrderRevenue,
  storeRevenueDate,
  type RevenueRefundMode,
} from "./store-revenue"

type CountRow = { count: bigint | number | null }
type BookingStatusRow = { status: string; count: bigint | number | null }
type ClassSummaryRow = { total: bigint | number | null; capacity: number | null; attendance: bigint | number | null }
type NamedCountRow = { name: string | null; count: bigint | number | null }
type TimeFillRow = { time: string | null; classes: bigint | number | null; capacity: number | null; attendance: bigint | number | null }
type TopClassRow = { id: string | null; name: string | null; classes: bigint | number | null; capacity: number | null; attendance: bigint | number | null }
type InstructorRow = {
  id: string
  name: string | null
  classes: bigint | number | null
  students: bigint | number | null
  attendance: bigint | number | null
  capacity: number | null
  revenue: number | null
}
type SeriesRow = {
  date: Date | string
  bookings: bigint | number | null
  classes: bigint | number | null
  attendance: bigint | number | null
  capacity: number | null
  uniqueClients: bigint | number | null
  newClients: bigint | number | null
}

function toNumber(value: bigint | number | null | undefined) {
  if (typeof value === "bigint") return Number(value)
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function toDateKey(value: Date | string) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value
  }
  return new Date(value).toISOString().slice(0, 10)
}

function shiftDateOnly(value: string, days: number) {
  const [year, month, day] = value.split("-").map(Number)
  const shifted = new Date(Date.UTC(year, month - 1, day + days, 12))
  return shifted.toISOString().slice(0, 10)
}

function emptyMarketing() {
  return {
    emailsSent: 0,
    emailOpenRate: 0,
    emailClickRate: 0,
    previousEmailOpenRate: 0,
    previousEmailClickRate: 0,
    bookingsFromEmail: 0,
    remindersSent: 0,
    noShowRate: 0,
    previousNoShowRate: 0,
    winbackSuccess: 0,
    campaigns: [],
    insights: [{ type: "info" as const, message: "Custom date ranges use fast reporting mode." }],
  }
}

function emptySocial() {
  return {
    activeFlows: 0,
    totalTriggered: 0,
    totalResponded: 0,
    totalBooked: 0,
    conversionRate: 0,
  }
}

function emptyRetention(churnedClients: number, totalClients: number) {
  return {
    atRiskClients: 0,
    atRiskList: [],
    membershipBreakdown: [],
    churnReasons: [],
    cohortRetention: [],
    churnRate: totalClients > 0 ? Math.round((churnedClients / totalClients) * 1000) / 10 : 0,
    churnDefinition: "inactive clients / total clients",
  }
}

function makeDateSeries(startDate: Date, reportEndDate: Date, timeZone: string) {
  const map = new Map<string, {
    date: string
    revenue: number
    bookings: number
    classes: number
    attendance: number
    fillRate: number
    uniqueClients: number
    newClients: number
    lateCancellationCount: number
    lateCancellationRevenueKept: number
  }>()
  let key = getDatePartsInTimeZone(startDate, timeZone).date
  const endKey = getDatePartsInTimeZone(reportEndDate, timeZone).date
  while (key < endKey) {
    map.set(key, {
      date: key,
      revenue: 0,
      bookings: 0,
      classes: 0,
      attendance: 0,
      fillRate: 0,
      uniqueClients: 0,
      newClients: 0,
      lateCancellationCount: 0,
      lateCancellationRevenueKept: 0,
    })
    key = shiftDateOnly(key, 1)
  }
  return map
}

export async function buildFastStudioReportResponse(args: {
  studioId: string
  days: number
  startDate: Date
  reportEndDate: Date
  previousStartDate: Date
  locationId?: string
  currency?: string
  displayCurrency?: string
  refundMode?: RevenueRefundMode
  timeZone: string
}) {
  const {
    studioId,
    days,
    startDate,
    reportEndDate,
    previousStartDate,
    locationId,
    currency,
    displayCurrency,
    refundMode = "net",
    timeZone,
  } = args
  const locationClause = locationId ? Prisma.sql`AND cs."locationId" = ${locationId}` : Prisma.empty
  const paymentMinorUnitMultiplierSql = Prisma.sql`
    CASE
      WHEN LOWER(COALESCE(p."currency", 'usd')) IN (
        ${Prisma.join(
          ZERO_DECIMAL_CURRENCY_CODES.map((currency) => Prisma.sql`${currency}`)
        )}
      ) THEN 1.0
      ELSE 100.0
    END
  `
  const paymentAmountMajorSql = Prisma.sql`
    GREATEST(
      0,
      COALESCE(p."amount", 0) / ${paymentMinorUnitMultiplierSql}
    )
  `
  const normalizedRefundAmountMajorSql = refundMode === "gross"
    ? Prisma.sql`0`
    : Prisma.sql`
        CASE
          WHEN EXISTS (
            SELECT 1
            FROM "PaymentRefund" pr_any
            WHERE pr_any."paymentId" = p."id"
          ) THEN LEAST(
            ${paymentAmountMajorSql},
            GREATEST(
              0,
              COALESCE((
                SELECT SUM(pr_succeeded."amountMinor")
                FROM "PaymentRefund" pr_succeeded
                WHERE pr_succeeded."paymentId" = p."id"
                  AND pr_succeeded."status" = 'SUCCEEDED'
              ), 0) / ${paymentMinorUnitMultiplierSql}
            )
          )
          WHEN p."refundedAmount" IS NULL OR p."refundedAmount" = 0 THEN 0
          WHEN p."refundedAmount" < 0 THEN ${paymentAmountMajorSql}
          WHEN p."refundedAmount" <=
            COALESCE(p."amount", 0) / ${paymentMinorUnitMultiplierSql}
            THEN p."refundedAmount"
          WHEN p."refundedAmount" = TRUNC(p."refundedAmount")
            AND p."refundedAmount" <= COALESCE(p."amount", 0)
            THEN p."refundedAmount" / ${paymentMinorUnitMultiplierSql}
          ELSE ${paymentAmountMajorSql}
        END
      `
  const paidBookingAmountSql = Prisma.sql`
    CASE
      WHEN p."status" IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED')
      THEN COALESCE(b."paidAmount", 0)
      ELSE 0
    END
  `
  const bookingRevenueSql = Prisma.sql`
    GREATEST(0, ${paidBookingAmountSql} - ${normalizedRefundAmountMajorSql})
  `
  const [studio, locations, paymentCurrencyRows, stripeAccountCurrencyRows] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: { stripeCurrency: true },
    }),
    db.location.findMany({
      where: { studioId, isActive: true },
      select: { id: true, name: true, isActive: true },
      orderBy: [{ name: "asc" }],
    }),
    db.payment.findMany({
      where: { studioId },
      distinct: ["currency"],
      select: { currency: true },
    }),
    db.studioStripeAccount.findMany({
      where: { studioId, disabledAt: null, status: { not: "DISABLED" } },
      distinct: ["currency"],
      select: { currency: true },
    }),
  ])
  const reportDisplayCurrency = (displayCurrency || studio?.stripeCurrency || "usd").toLowerCase()
  const [
    canonicalPayments,
    previousCanonicalPayments,
    canonicalStoreOrders,
    previousCanonicalStoreOrders,
  ] = await Promise.all([
    fetchStandalonePaymentsWindow({
      studioId,
      startDate,
      endDate: reportEndDate,
      locationId,
      currency,
      withSaleDetails: true,
    }),
    fetchStandalonePaymentsWindow({
      studioId,
      startDate: previousStartDate,
      endDate: startDate,
      locationId,
      currency,
    }),
    fetchPaidStoreOrdersWindow({
      studioId,
      startDate,
      endDate: reportEndDate,
      locationId,
      currency,
    }),
    fetchPaidStoreOrdersWindow({
      studioId,
      startDate: previousStartDate,
      endDate: startDate,
      locationId,
      currency,
    }),
  ])
  const canonicalRevenue = buildRevenueSummary({
    bookings: [],
    previousBookings: [],
    monthlyBookings: [],
    storeOrders: canonicalStoreOrders,
    previousStoreOrders: previousCanonicalStoreOrders,
    monthlyStoreOrders: [],
    standalonePayments: canonicalPayments,
    previousStandalonePayments: previousCanonicalPayments,
    monthlyStandalonePayments: [],
    refundMode,
    displayCurrency: reportDisplayCurrency,
    locationId,
  })
  const canonicalGrossRevenue =
    refundMode === "gross"
      ? canonicalRevenue
      : buildRevenueSummary({
          bookings: [],
          previousBookings: [],
          monthlyBookings: [],
          storeOrders: canonicalStoreOrders,
          previousStoreOrders: previousCanonicalStoreOrders,
          monthlyStoreOrders: [],
          standalonePayments: canonicalPayments,
          previousStandalonePayments: previousCanonicalPayments,
          monthlyStandalonePayments: [],
          refundMode: "gross",
          displayCurrency: reportDisplayCurrency,
          locationId,
        })
  const paymentCurrencies = Array.from(
    new Set([
      studio?.stripeCurrency?.toLowerCase() || "usd",
      ...paymentCurrencyRows.map((row) => row.currency?.toLowerCase()).filter(Boolean),
      ...stripeAccountCurrencyRows.map((row) => row.currency?.toLowerCase()).filter(Boolean),
    ])
  ).sort()
  const [
    bookingStatusRows,
    uniqueClientRows,
    newClientBookingRows,
    classSummaryRows,
    classByLocationRows,
    classByTeacherRows,
    classByTimeRows,
    topClassRows,
    totalClientRows,
    activeClientRows,
    churnedClientRows,
    newClientRows,
    instructorRows,
    seriesRows,
  ] = await Promise.all([
    db.$queryRaw<BookingStatusRow[]>`
      SELECT b."status", COUNT(*) AS count
      FROM "Booking" b
      JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
      WHERE b."studioId" = ${studioId}
        AND b."status" <> 'CANCELLED'
        AND cs."startTime" >= ${startDate}
        AND cs."startTime" < ${reportEndDate}
        ${locationClause}
      GROUP BY b."status"
    `,
    db.$queryRaw<CountRow[]>`
      SELECT COUNT(DISTINCT b."clientId") AS count
      FROM "Booking" b
      JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
      WHERE b."studioId" = ${studioId}
        AND b."status" <> 'CANCELLED'
        AND cs."startTime" >= ${startDate}
        AND cs."startTime" < ${reportEndDate}
        ${locationClause}
    `,
    db.$queryRaw<CountRow[]>`
      SELECT COUNT(*) AS count
      FROM "Booking" b
      JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
      JOIN "Client" c ON c."id" = b."clientId"
      WHERE b."studioId" = ${studioId}
        AND b."status" <> 'CANCELLED'
        AND c."createdAt" >= ${startDate}
        AND c."createdAt" < ${reportEndDate}
        AND cs."startTime" >= ${startDate}
        AND cs."startTime" < ${reportEndDate}
        ${locationClause}
    `,
	    db.$queryRaw<ClassSummaryRow[]>`
	      WITH class_rollups AS (
	        SELECT
	          cs."id",
	          cs."capacity",
	          COUNT(b."id") FILTER (WHERE b."status" IN ('CONFIRMED', 'COMPLETED', 'NO_SHOW')) AS attendance
	        FROM "ClassSession" cs
	        LEFT JOIN "Booking" b ON b."classSessionId" = cs."id"
	        WHERE cs."studioId" = ${studioId}
	          AND cs."startTime" >= ${startDate}
	          AND cs."startTime" < ${reportEndDate}
	          ${locationClause}
	        GROUP BY cs."id", cs."capacity"
	      )
	      SELECT
	        COUNT(*) AS total,
	        COALESCE(SUM("capacity"), 0)::float AS capacity,
	        COALESCE(SUM(attendance), 0) AS attendance
	      FROM class_rollups
	    `,
    db.$queryRaw<NamedCountRow[]>`
      SELECT l."name", COUNT(*) AS count
      FROM "ClassSession" cs
      JOIN "Location" l ON l."id" = cs."locationId"
      WHERE cs."studioId" = ${studioId}
        AND cs."startTime" >= ${startDate}
        AND cs."startTime" < ${reportEndDate}
        ${locationClause}
      GROUP BY l."name"
      ORDER BY count DESC
    `,
    db.$queryRaw<NamedCountRow[]>`
      SELECT CONCAT(u."firstName", ' ', u."lastName") AS name, COUNT(*) AS count
      FROM "ClassSession" cs
      JOIN "Teacher" t ON t."id" = cs."teacherId"
      JOIN "User" u ON u."id" = t."userId"
      WHERE cs."studioId" = ${studioId}
        AND cs."startTime" >= ${startDate}
        AND cs."startTime" < ${reportEndDate}
        ${locationClause}
      GROUP BY name
      ORDER BY count DESC
    `,
	    db.$queryRaw<TimeFillRow[]>`
	      WITH class_rollups AS (
	        SELECT
	          cs."id",
	          TO_CHAR(cs."startTime", 'HH24:MI') AS time,
	          cs."capacity",
	          COUNT(b."id") FILTER (WHERE b."status" IN ('CONFIRMED', 'COMPLETED', 'NO_SHOW')) AS attendance
	        FROM "ClassSession" cs
	        LEFT JOIN "Booking" b ON b."classSessionId" = cs."id"
	        WHERE cs."studioId" = ${studioId}
	          AND cs."startTime" >= ${startDate}
	          AND cs."startTime" < ${reportEndDate}
	          ${locationClause}
	        GROUP BY cs."id", cs."startTime", cs."capacity"
	      )
	      SELECT
	        time,
	        COUNT(*) AS classes,
	        COALESCE(SUM("capacity"), 0)::float AS capacity,
	        COALESCE(SUM(attendance), 0) AS attendance
	      FROM class_rollups
	      GROUP BY time
	      ORDER BY attendance DESC
	      LIMIT 12
	    `,
	    db.$queryRaw<TopClassRow[]>`
	      WITH class_rollups AS (
	        SELECT
	          cs."id" AS class_id,
	          ct."id",
	          ct."name",
	          cs."capacity",
	          COUNT(b."id") FILTER (WHERE b."status" IN ('CONFIRMED', 'COMPLETED', 'NO_SHOW')) AS attendance
	        FROM "ClassSession" cs
	        JOIN "ClassType" ct ON ct."id" = cs."classTypeId"
	        LEFT JOIN "Booking" b ON b."classSessionId" = cs."id"
	        WHERE cs."studioId" = ${studioId}
	          AND cs."startTime" >= ${startDate}
	          AND cs."startTime" < ${reportEndDate}
	          ${locationClause}
	        GROUP BY cs."id", ct."id", ct."name", cs."capacity"
	      )
	      SELECT
	        "id",
	        "name",
	        COUNT(*) AS classes,
	        COALESCE(SUM("capacity"), 0)::float AS capacity,
	        COALESCE(SUM(attendance), 0) AS attendance
	      FROM class_rollups
	      GROUP BY "id", "name"
	      ORDER BY attendance DESC
	      LIMIT 5
	    `,
    locationId
      ? db.$queryRaw<CountRow[]>`
          SELECT COUNT(DISTINCT c."id") AS count
          FROM "Client" c
          JOIN "Booking" b ON b."clientId" = c."id"
          JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
          WHERE c."studioId" = ${studioId}
            AND cs."locationId" = ${locationId}
        `
      : db.$queryRaw<CountRow[]>`
          SELECT COUNT(*) AS count
          FROM "Client" c
          WHERE c."studioId" = ${studioId}
        `,
    locationId
      ? db.$queryRaw<CountRow[]>`
          SELECT COUNT(DISTINCT c."id") AS count
          FROM "Client" c
          JOIN "Booking" b ON b."clientId" = c."id"
          JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
          WHERE c."studioId" = ${studioId}
            AND c."isActive" = true
            AND cs."locationId" = ${locationId}
        `
      : db.$queryRaw<CountRow[]>`
          SELECT COUNT(*) AS count
          FROM "Client" c
          WHERE c."studioId" = ${studioId}
            AND c."isActive" = true
        `,
    locationId
      ? db.$queryRaw<CountRow[]>`
          SELECT COUNT(DISTINCT c."id") AS count
          FROM "Client" c
          JOIN "Booking" b ON b."clientId" = c."id"
          JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
          WHERE c."studioId" = ${studioId}
            AND c."isActive" = false
            AND cs."locationId" = ${locationId}
        `
      : db.$queryRaw<CountRow[]>`
          SELECT COUNT(*) AS count
          FROM "Client" c
          WHERE c."studioId" = ${studioId}
            AND c."isActive" = false
        `,
    locationId
      ? db.$queryRaw<CountRow[]>`
          SELECT COUNT(DISTINCT c."id") AS count
          FROM "Client" c
          JOIN "Booking" b ON b."clientId" = c."id"
          JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
          WHERE c."studioId" = ${studioId}
            AND c."createdAt" >= ${startDate}
            AND c."createdAt" < ${reportEndDate}
            AND cs."locationId" = ${locationId}
        `
      : db.$queryRaw<CountRow[]>`
          SELECT COUNT(*) AS count
          FROM "Client" c
          WHERE c."studioId" = ${studioId}
            AND c."createdAt" >= ${startDate}
            AND c."createdAt" < ${reportEndDate}
        `,
    db.$queryRaw<InstructorRow[]>`
      SELECT
        t."id",
        CONCAT(u."firstName", ' ', u."lastName") AS name,
        COUNT(DISTINCT cs."id") AS classes,
        COUNT(DISTINCT b."clientId") FILTER (WHERE b."status" <> 'CANCELLED') AS students,
        COUNT(b."id") FILTER (WHERE b."status" IN ('CONFIRMED', 'COMPLETED', 'NO_SHOW')) AS attendance,
        COALESCE(SUM(DISTINCT cs."capacity"), 0)::float AS capacity,
        SUM(${bookingRevenueSql})::float AS revenue
      FROM "Teacher" t
      JOIN "User" u ON u."id" = t."userId"
      LEFT JOIN "ClassSession" cs ON cs."teacherId" = t."id"
        AND cs."startTime" >= ${startDate}
        AND cs."startTime" < ${reportEndDate}
        ${locationClause}
      LEFT JOIN "ClassType" ct ON ct."id" = cs."classTypeId"
      LEFT JOIN "Booking" b ON b."classSessionId" = cs."id"
      LEFT JOIN "Payment" p ON p."id" = b."paymentId"
      WHERE t."studioId" = ${studioId}
        AND t."isActive" = true
      GROUP BY t."id", u."firstName", u."lastName"
      ORDER BY classes DESC, name ASC
      LIMIT 20
    `,
    db.$queryRaw<SeriesRow[]>`
      WITH booking_days AS (
        SELECT
          DATE_TRUNC('day', cs."startTime" AT TIME ZONE ${timeZone}) AS date,
          COUNT(b."id") FILTER (WHERE b."status" <> 'CANCELLED') AS bookings,
          COUNT(DISTINCT b."clientId") FILTER (WHERE b."status" <> 'CANCELLED') AS "uniqueClients"
        FROM "Booking" b
        JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
        WHERE b."studioId" = ${studioId}
          AND cs."startTime" >= ${startDate}
          AND cs."startTime" < ${reportEndDate}
          ${locationClause}
        GROUP BY DATE_TRUNC('day', cs."startTime" AT TIME ZONE ${timeZone})
      ),
	      class_days AS (
	        SELECT
	          date,
	          COUNT(*) AS classes,
	          COALESCE(SUM("capacity"), 0)::float AS capacity,
	          COALESCE(SUM(attendance), 0) AS attendance
	        FROM (
	          SELECT
	            cs."id",
	            DATE_TRUNC('day', cs."startTime" AT TIME ZONE ${timeZone}) AS date,
	            cs."capacity",
	            COUNT(b."id") FILTER (WHERE b."status" IN ('CONFIRMED', 'COMPLETED', 'NO_SHOW')) AS attendance
	          FROM "ClassSession" cs
	          LEFT JOIN "Booking" b ON b."classSessionId" = cs."id"
	          WHERE cs."studioId" = ${studioId}
	            AND cs."startTime" >= ${startDate}
	            AND cs."startTime" < ${reportEndDate}
	            ${locationClause}
	          GROUP BY cs."id", cs."startTime", cs."capacity"
	        ) class_rollups
	        GROUP BY date
      ),
      client_days AS (
        SELECT
          DATE_TRUNC('day', c."createdAt" AT TIME ZONE ${timeZone}) AS date,
          COUNT(*) AS "newClients"
        FROM "Client" c
        WHERE c."studioId" = ${studioId}
          AND c."createdAt" >= ${startDate}
          AND c."createdAt" < ${reportEndDate}
        GROUP BY DATE_TRUNC('day', c."createdAt" AT TIME ZONE ${timeZone})
      )
      SELECT
        COALESCE(bd.date, cd.date, nd.date) AS date,
        COALESCE(bd.bookings, 0) AS bookings,
        COALESCE(cd.classes, 0) AS classes,
        COALESCE(cd.attendance, 0) AS attendance,
        COALESCE(cd.capacity, 0)::float AS capacity,
        COALESCE(bd."uniqueClients", 0) AS "uniqueClients",
        COALESCE(nd."newClients", 0) AS "newClients"
      FROM booking_days bd
      FULL OUTER JOIN class_days cd ON cd.date = bd.date
      FULL OUTER JOIN client_days nd ON nd.date = COALESCE(bd.date, cd.date)
      ORDER BY date ASC
    `,
  ])
  // Started only once the queries above have all worked, so a failed fast
  // report (which falls back to the full builder) leaves nothing running.
  const classLocationFilter = resolveClassSessionLocationFilter({ locationId })
  const [classFillRows, previousClassFillRows, cancelledBookingRows] = await Promise.all([
    // One row per class, so days follow each class's own time zone (not UTC).
    fetchClassFillRows({
      studioId,
      startDate,
      endDate: reportEndDate,
      locationFilter: classLocationFilter,
    }),
    fetchClassFillRows({
      studioId,
      startDate: previousStartDate,
      endDate: startDate,
      locationFilter: classLocationFilter,
    }),
    db.$queryRaw<CountRow[]>`
      SELECT COUNT(*) AS count
      FROM "Booking" b
      JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
      WHERE b."studioId" = ${studioId}
        AND b."status" = 'CANCELLED'
        AND cs."startTime" >= ${startDate}
        AND cs."startTime" < ${reportEndDate}
        ${locationClause}
    `,
  ])
  const fillRateByDay = buildFillRateByDayReport({
    sessions: classFillRows,
    previousSessions: previousClassFillRows,
    reportTimeZone: timeZone,
    periodDays: days,
  })

  // Payment rows are the one canonical cash source, so a multi-seat Payment
  // cannot be multiplied by its Booking rows.
  const totalRevenue = canonicalRevenue.total
  const previousTotalRevenue = canonicalRevenue.previousTotal

  const classSummary = classSummaryRows[0]
  const totalClasses = toNumber(classSummary?.total)
  const totalCapacity = toNumber(classSummary?.capacity)
  const totalAttendance = toNumber(classSummary?.attendance)
  const totalBookings = bookingStatusRows.reduce((sum, row) => sum + toNumber(row.count), 0)
  const uniqueClients = toNumber(uniqueClientRows[0]?.count)
  const newClientBookings = toNumber(newClientBookingRows[0]?.count)
  const totalClients = toNumber(totalClientRows[0]?.count)
  const activeClients = toNumber(activeClientRows[0]?.count)
  const churnedClients = toNumber(churnedClientRows[0]?.count)
  const newClients = toNumber(newClientRows[0]?.count)

  const seriesMap = makeDateSeries(startDate, reportEndDate, timeZone)
  for (const row of seriesRows) {
    const key = toDateKey(row.date)
    const point = seriesMap.get(key)
    if (!point) continue
    const capacity = toNumber(row.capacity)
    point.bookings = toNumber(row.bookings)
    point.classes = toNumber(row.classes)
    point.attendance = toNumber(row.attendance)
    point.fillRate = ratioPercentage(point.attendance, capacity, 1)
    point.uniqueClients = toNumber(row.uniqueClients)
    point.newClients = toNumber(row.newClients)
  }

  for (const payment of canonicalPayments) {
    const key = getDatePartsInTimeZone(payment.createdAt, timeZone).date
    const point = seriesMap.get(key)
    if (!point) continue
    const amount = standalonePaymentRevenueSlices(payment, refundMode, {
      locationId,
    }).reduce((sum, slice) => sum + slice.amount, 0)
    point.revenue += convertReportCurrency(
      amount,
      payment.currency,
      reportDisplayCurrency
    )
  }

  for (const order of canonicalStoreOrders) {
    const key = getDatePartsInTimeZone(storeRevenueDate(order), timeZone).date
    const point = seriesMap.get(key)
    if (!point) continue
    point.revenue += convertReportCurrency(
      resolveStoreOrderRevenue(order, { refundMode }),
      order.payment?.currency || reportDisplayCurrency,
      reportDisplayCurrency
    )
  }

  const seriesPoints = Array.from(seriesMap.values())
  const roundedSeriesRevenue = roundReportCurrencyBucketsToAggregate(
    seriesPoints.map((point) => point.revenue)
  )
  seriesPoints.forEach((point, index) => {
    point.revenue = roundedSeriesRevenue[index]
  })

  return NextResponse.json(
    buildStudioReportPayload({
      days,
      startDate,
      reportEndDate,
      locationId,
      locations,
      paymentCurrencies,
      revenue: {
        basis: canonicalRevenue.basis,
        total: totalRevenue,
        previousTotal: previousTotalRevenue,
        grossTotal: canonicalGrossRevenue.total,
        grossPreviousTotal: canonicalGrossRevenue.previousTotal,
        displayCurrency: reportDisplayCurrency,
        byCurrency: canonicalRevenue.byCurrency,
        conversion: canonicalRevenue.conversion,
        byLocation: canonicalRevenue.byLocation,
        byClassType: canonicalRevenue.byClassType,
        bySource: canonicalRevenue.bySource,
        monthly: seriesPoints.map((point) => ({
          month: point.date,
          amount: point.revenue,
          target: point.revenue,
        })),
      },
      clients: buildClientSummary(totalClients, newClients, activeClients, churnedClients),
      instructors: instructorRows.map((row) => {
        const classes = toNumber(row.classes)
        const attendance = toNumber(row.attendance)
        const capacity = toNumber(row.capacity)
        return {
          id: row.id,
          name: row.name || "Instructor",
          classes,
          students: toNumber(row.students),
          attendance,
          avgFill: ratioPercentage(attendance, capacity, 0),
          revenue: roundReportCurrency(row.revenue ?? 0),
          rating: null,
          retention: 0,
          trend: "stable",
          specialties: [],
        }
      }),
      retention: emptyRetention(churnedClients, totalClients),
      classes: {
        total: totalClasses,
        totalCapacity,
        totalAttendance,
        // Same rule as the full report and the "vs last period" figure: each class counts once.
        averageFill: averageClassFill(classFillRows),
        byLocation: classByLocationRows.map((row) => ({ name: row.name || "Location", count: toNumber(row.count) })),
        byTeacher: classByTeacherRows.map((row) => ({ name: row.name || "Instructor", count: toNumber(row.count) })),
        byTimeSlot: classByTimeRows.map((row) => ({
          time: row.time || "Unknown",
          fill: ratioPercentage(toNumber(row.attendance), toNumber(row.capacity), 0),
          classes: toNumber(row.classes),
        })),
        byDay: fillRateByDay.byDay,
        byDayPrevious: fillRateByDay.byDayPrevious,
        byDayOverTime: fillRateByDay.byDayOverTime,
        previousAverageFill: fillRateByDay.previousAverageFill,
	      topClasses: topClassRows.map((row) => ({
	        id: row.id || row.name || "class",
	        name: row.name || "Class",
          fill: ratioPercentage(toNumber(row.attendance), toNumber(row.capacity), 0),
          waitlist: 0,
        })),
        underperforming: [],
      },
      bookings: {
        total: totalBookings,
        cancelled: toNumber(cancelledBookingRows[0]?.count),
        uniqueClients,
        newClientBookings,
        averageBookingsPerClient: uniqueClients > 0 ? Math.round((totalBookings / uniqueClients) * 100) / 100 : 0,
        lateCancellationCount: 0,
        lateCancellationRevenueKept: 0,
        cancellationFillRate: 0,
        byStatus: bookingStatusRows.map((row) => ({ status: row.status, count: toNumber(row.count) })),
      },
      marketing: {
        ...emptyMarketing(),
        insights: [
          { type: "info" as const, message: `Fast custom report loaded for ${formatCurrency(totalRevenue, reportDisplayCurrency)} revenue.` },
        ],
      },
      social: emptySocial(),
        series: seriesPoints,
      fastMode: true,
    })
  )
}
