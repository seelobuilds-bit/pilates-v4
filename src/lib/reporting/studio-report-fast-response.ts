import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { formatCurrency } from "@/lib/utils"
import { ZERO_DECIMAL_CURRENCY_CODES } from "@/lib/currency-minor-units"
import {
  convertReportCurrency,
  roundReportCurrency,
  roundReportCurrencyBucketsToAggregate,
} from "./currency-conversion"
import { buildClientSummary } from "./retention"
import { buildStudioReportPayload } from "./studio-report-payload"
import { ratioPercentage } from "./metrics"
import type { RevenueRefundMode } from "./store-revenue"

type CountRow = { count: bigint | number | null }
type RevenueRow = { amount: number | null; currency: string | null }
type NamedAmountRow = { name: string | null; amount: number | null; currency: string | null }
type BookingStatusRow = { status: string; count: bigint | number | null }
type ClassSummaryRow = { total: bigint | number | null; capacity: number | null; attendance: bigint | number | null }
type NamedCountRow = { name: string | null; count: bigint | number | null }
type DayFillRow = { day: string | null; classes: bigint | number | null; capacity: number | null; attendance: bigint | number | null }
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
  revenue: number | null
  currency: string | null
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
  return new Date(value).toISOString().slice(0, 10)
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

function makeDateSeries(startDate: Date, reportEndDate: Date) {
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
  const cursor = new Date(startDate)
  cursor.setUTCHours(0, 0, 0, 0)
  const end = new Date(reportEndDate)
  end.setUTCHours(0, 0, 0, 0)
  while (cursor < end) {
    const key = cursor.toISOString().slice(0, 10)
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
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return map
}

function convertRevenueRows(rows: RevenueRow[], displayCurrency: string) {
  let total = 0
  const byCurrency = new Map<string, number>()
  for (const row of rows) {
    const amount = row.amount ?? 0
    const currency = (row.currency || displayCurrency).toLowerCase()
    if (amount <= 0) continue
    byCurrency.set(currency, roundReportCurrency((byCurrency.get(currency) || 0) + amount))
    total += convertReportCurrency(amount, currency, displayCurrency)
  }
  return {
    total: roundReportCurrency(total),
    byCurrency: Array.from(byCurrency.entries())
      .map(([currency, amount]) => ({ currency, amount }))
      .sort((left, right) => left.currency.localeCompare(right.currency)),
    estimated: Array.from(byCurrency.keys()).some((currency) => currency !== displayCurrency),
  }
}

function convertNamedRevenueRows(rows: NamedAmountRow[], displayCurrency: string) {
  const totals = new Map<string, number>()
  for (const row of rows) {
    const amount = row.amount ?? 0
    if (amount <= 0) continue
    const name = row.name || "Unknown"
    const currency = (row.currency || displayCurrency).toLowerCase()
    totals.set(name, (totals.get(name) || 0) + convertReportCurrency(amount, currency, displayCurrency))
  }
  return Array.from(totals.entries()).map(([name, amount]) => ({ name, amount: roundReportCurrency(amount) }))
}

export async function buildFastStudioReportResponse(args: {
  studioId: string
  days: number
  startDate: Date
  reportEndDate: Date
  previousStartDate: Date
  locationId?: string
  displayCurrency?: string
  refundMode?: RevenueRefundMode
}) {
  const { studioId, days, startDate, reportEndDate, previousStartDate, locationId, displayCurrency, refundMode = "net" } = args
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
  const paymentRevenueSql = refundMode === "gross"
    ? Prisma.sql`
        CASE
          WHEN p."status" IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED')
          THEN ${paymentAmountMajorSql}
          ELSE 0
        END
      `
    : Prisma.sql`
        CASE
          WHEN p."status" = 'REFUNDED' THEN 0
          WHEN p."status" IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
          THEN GREATEST(0, ${paymentAmountMajorSql} - ${normalizedRefundAmountMajorSql})
          ELSE 0
        END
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
  const paymentCurrencies = Array.from(
    new Set([
      studio?.stripeCurrency?.toLowerCase() || "usd",
      ...paymentCurrencyRows.map((row) => row.currency?.toLowerCase()).filter(Boolean),
      ...stripeAccountCurrencyRows.map((row) => row.currency?.toLowerCase()).filter(Boolean),
    ])
  ).sort()
  const selectedLocationName = locationId
    ? locations.find((location) => location.id === locationId)?.name || null
    : null
  const selectedLocationPaymentDescription = selectedLocationName ? `%(${selectedLocationName})%` : null
  const linkedPaymentLocationExistsSql = Prisma.sql`
    EXISTS (
      SELECT 1
      FROM "Booking" bp
      JOIN "ClassSession" csp ON csp."id" = bp."classSessionId"
      WHERE bp."paymentId" = p."id"
        AND csp."locationId" = ${locationId}
    )
  `
  const paymentLocationClause = locationId
    ? selectedLocationPaymentDescription
      ? Prisma.sql`AND (
          ${linkedPaymentLocationExistsSql}
          OR (
            NOT EXISTS (SELECT 1 FROM "Booking" bp WHERE bp."paymentId" = p."id")
            AND p."description" ILIKE ${selectedLocationPaymentDescription}
          )
        )`
      : Prisma.sql`AND ${linkedPaymentLocationExistsSql}`
    : Prisma.empty

  const [
    bookingRevenueRows,
    previousBookingRevenueRows,
    revenueByLocationRows,
    revenueByClassRows,
    bookingStatusRows,
    uniqueClientRows,
    newClientBookingRows,
    classSummaryRows,
    classByLocationRows,
    classByTeacherRows,
    classByDayRows,
    classByTimeRows,
    topClassRows,
    totalClientRows,
    activeClientRows,
    churnedClientRows,
    newClientRows,
    instructorRows,
    seriesRows,
  ] = await Promise.all([
    db.$queryRaw<RevenueRow[]>`
      SELECT
        p."currency" AS currency,
        SUM(${paymentRevenueSql})::float AS amount
      FROM "Payment" p
      WHERE p."studioId" = ${studioId}
        AND p."status" IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED')
        AND p."createdAt" >= ${startDate}
        AND p."createdAt" < ${reportEndDate}
        AND NOT EXISTS (SELECT 1 FROM "MerchOrder" mo WHERE mo."paymentId" = p."id")
        ${paymentLocationClause}
      GROUP BY p."currency"
    `,
    db.$queryRaw<RevenueRow[]>`
      SELECT
        p."currency" AS currency,
        SUM(${paymentRevenueSql})::float AS amount
      FROM "Payment" p
      WHERE p."studioId" = ${studioId}
        AND p."status" IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED')
        AND p."createdAt" >= ${previousStartDate}
        AND p."createdAt" < ${startDate}
        AND NOT EXISTS (SELECT 1 FROM "MerchOrder" mo WHERE mo."paymentId" = p."id")
        ${paymentLocationClause}
      GROUP BY p."currency"
    `,
    db.$queryRaw<NamedAmountRow[]>`
      SELECT
        COALESCE(linked_location."name", 'Imported payments') AS name,
        p."currency",
        SUM(${paymentRevenueSql})::float AS amount
      FROM "Payment" p
      LEFT JOIN LATERAL (
        SELECT l."name"
        FROM "Booking" b
        JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
        JOIN "Location" l ON l."id" = cs."locationId"
        WHERE b."paymentId" = p."id"
        ORDER BY cs."startTime" ASC
        LIMIT 1
      ) linked_location ON true
      WHERE p."studioId" = ${studioId}
        AND p."status" IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED')
        AND p."createdAt" >= ${startDate}
        AND p."createdAt" < ${reportEndDate}
        AND NOT EXISTS (SELECT 1 FROM "MerchOrder" mo WHERE mo."paymentId" = p."id")
        ${paymentLocationClause}
      GROUP BY COALESCE(linked_location."name", 'Imported payments'), p."currency"
    `,
    db.$queryRaw<NamedAmountRow[]>`
      SELECT
        ct."name",
        p."currency" AS currency,
        SUM(${bookingRevenueSql})::float AS amount
      FROM "Booking" b
      JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
      JOIN "ClassType" ct ON ct."id" = cs."classTypeId"
      LEFT JOIN "Payment" p ON p."id" = b."paymentId"
      WHERE b."studioId" = ${studioId}
        AND b."status" <> 'CANCELLED'
        AND cs."startTime" >= ${startDate}
        AND cs."startTime" < ${reportEndDate}
        ${locationClause}
      GROUP BY ct."name", p."currency"
    `,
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
	    db.$queryRaw<DayFillRow[]>`
	      WITH class_rollups AS (
	        SELECT
	          cs."id",
	          TO_CHAR(cs."startTime", 'Dy') AS day,
	          EXTRACT(ISODOW FROM cs."startTime") AS sort_day,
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
	        day,
	        COUNT(*) AS classes,
	        COALESCE(SUM("capacity"), 0)::float AS capacity,
	        COALESCE(SUM(attendance), 0) AS attendance
	      FROM class_rollups
	      GROUP BY day, sort_day
	      ORDER BY sort_day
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
      WITH payment_days AS (
        SELECT
          DATE_TRUNC('day', p."createdAt") AS date,
          p."currency" AS currency,
          SUM(${paymentRevenueSql})::float AS revenue
        FROM "Payment" p
        WHERE p."studioId" = ${studioId}
          AND p."status" IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED')
          AND p."createdAt" >= ${startDate}
          AND p."createdAt" < ${reportEndDate}
          AND NOT EXISTS (SELECT 1 FROM "MerchOrder" mo WHERE mo."paymentId" = p."id")
          ${paymentLocationClause}
        GROUP BY DATE_TRUNC('day', p."createdAt"), p."currency"
      ),
      booking_days AS (
        SELECT
          DATE_TRUNC('day', cs."startTime") AS date,
          COUNT(b."id") FILTER (WHERE b."status" <> 'CANCELLED') AS bookings,
          COUNT(DISTINCT b."clientId") FILTER (WHERE b."status" <> 'CANCELLED') AS "uniqueClients"
        FROM "Booking" b
        JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
        JOIN "ClassType" ct ON ct."id" = cs."classTypeId"
        LEFT JOIN "Payment" p ON p."id" = b."paymentId"
        WHERE b."studioId" = ${studioId}
          AND cs."startTime" >= ${startDate}
          AND cs."startTime" < ${reportEndDate}
          ${locationClause}
        GROUP BY DATE_TRUNC('day', cs."startTime")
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
	            DATE_TRUNC('day', cs."startTime") AS date,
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
        SELECT DATE_TRUNC('day', c."createdAt") AS date, COUNT(*) AS "newClients"
        FROM "Client" c
        WHERE c."studioId" = ${studioId}
          AND c."createdAt" >= ${startDate}
          AND c."createdAt" < ${reportEndDate}
        GROUP BY DATE_TRUNC('day', c."createdAt")
      )
      SELECT
        COALESCE(pd.date, bd.date, cd.date, nd.date) AS date,
        COALESCE(pd.revenue, 0)::float AS revenue,
        pd.currency AS currency,
        COALESCE(bd.bookings, 0) AS bookings,
        COALESCE(cd.classes, 0) AS classes,
        COALESCE(cd.attendance, 0) AS attendance,
        COALESCE(cd.capacity, 0)::float AS capacity,
        COALESCE(bd."uniqueClients", 0) AS "uniqueClients",
        COALESCE(nd."newClients", 0) AS "newClients"
      FROM payment_days pd
      FULL OUTER JOIN booking_days bd ON bd.date = pd.date
      FULL OUTER JOIN class_days cd ON cd.date = COALESCE(pd.date, bd.date)
      FULL OUTER JOIN client_days nd ON nd.date = COALESCE(pd.date, bd.date, cd.date)
      ORDER BY date ASC
    `,
  ])

  const currentRevenue = convertRevenueRows(bookingRevenueRows, reportDisplayCurrency)
  const previousRevenue = convertRevenueRows(previousBookingRevenueRows, reportDisplayCurrency)
  const totalRevenue = currentRevenue.total
  const previousTotalRevenue = previousRevenue.total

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

  const seriesMap = makeDateSeries(startDate, reportEndDate)
  for (const row of seriesRows) {
    const key = toDateKey(row.date)
    const point = seriesMap.get(key)
    if (!point) continue
    const capacity = toNumber(row.capacity)
    point.revenue += convertReportCurrency(
      row.revenue ?? 0,
      row.currency || reportDisplayCurrency,
      reportDisplayCurrency
    )
    point.bookings = toNumber(row.bookings)
    point.classes = toNumber(row.classes)
    point.attendance = toNumber(row.attendance)
    point.fillRate = ratioPercentage(point.attendance, capacity, 1)
    point.uniqueClients = toNumber(row.uniqueClients)
    point.newClients = toNumber(row.newClients)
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
        total: totalRevenue,
        previousTotal: previousTotalRevenue,
        grossTotal: totalRevenue,
        grossPreviousTotal: previousTotalRevenue,
        displayCurrency: reportDisplayCurrency,
        byCurrency: currentRevenue.byCurrency,
        conversion: {
          estimated: currentRevenue.estimated,
          source: "Configured reporting estimate",
        },
        byLocation: convertNamedRevenueRows(revenueByLocationRows, reportDisplayCurrency),
        byClassType: convertNamedRevenueRows(revenueByClassRows, reportDisplayCurrency),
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
        averageFill: ratioPercentage(totalAttendance, totalCapacity, 0),
        byLocation: classByLocationRows.map((row) => ({ name: row.name || "Location", count: toNumber(row.count) })),
        byTeacher: classByTeacherRows.map((row) => ({ name: row.name || "Instructor", count: toNumber(row.count) })),
        byTimeSlot: classByTimeRows.map((row) => ({
          time: row.time || "Unknown",
          fill: ratioPercentage(toNumber(row.attendance), toNumber(row.capacity), 0),
          classes: toNumber(row.classes),
        })),
        byDay: classByDayRows.map((row) => ({
          day: row.day?.trim() || "Day",
          fill: ratioPercentage(toNumber(row.attendance), toNumber(row.capacity), 0),
          classes: toNumber(row.classes),
        })),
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
