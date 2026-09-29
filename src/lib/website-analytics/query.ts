import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { runDbQueries } from "@/lib/db-query-mode"
import {
  buildTrendPeriods,
  summarizeWebsiteOverview,
  WEBSITE_BOOKING_WINDOW_DAYS,
} from "@/lib/website-analytics/metrics"
import { toSafeNumber, type WebsiteAnalyticsPeriod } from "@/lib/website-analytics/reporting"
import type { WebsiteAnalyticsPayload } from "@/lib/website-analytics/payload"

type WebsiteAnalyticsInput = {
  studioId: string
  startDate: Date
  endDate: Date
  period: WebsiteAnalyticsPeriod
  timeZone: string
}

// A visit without a visit id (events from older copies of the script) counts once per visitor per day.
const VISIT_KEY = Prisma.sql`COALESCE(e."sessionId", e."visitorId" || ':' || to_char(e."createdAt", 'YYYY-MM-DD'))`
const EVENT_SOURCE = Prisma.sql`NULLIF(CASE WHEN e."eventData" LIKE '{%' THEN (e."eventData"::jsonb ->> 'source') END, '')`

function inRange(input: WebsiteAnalyticsInput) {
  return Prisma.sql`e."studioId" = ${input.studioId} AND e."createdAt" >= ${input.startDate} AND e."createdAt" < ${input.endDate}`
}

function sourceOf(eventData: string | null) {
  if (!eventData || !eventData.startsWith("{")) return null
  try {
    const parsed = JSON.parse(eventData) as { source?: unknown }
    return typeof parsed.source === "string" && parsed.source ? parsed.source : null
  } catch {
    return null
  }
}

function shortName(firstName: string | null, lastName: string | null) {
  const first = (firstName || "").trim()
  const lastInitial = (lastName || "").trim().charAt(0)
  return [first, lastInitial ? `${lastInitial}.` : ""].filter(Boolean).join(" ") || "Customer"
}

type OverviewRow = { page_views: number; visitors: number; booking_click_visits: number; goal_visitors: number }
type VisitRow = { visits: number; single_page: number }
type PageRow = { path: string | null; views: number; visitors: number }
type SourceRow = { source: string | null; visits: number; visitors: number }
type CountRow = { label: string | null; visitors: number }
type TrendRow = { period: string; visitors: number; pageviews: number }
type BookedRow = {
  client_id: string
  visitor_id: string
  first_name: string | null
  last_name: string | null
  client_created_at: Date
  first_seen: Date
  last_seen: Date
  bookings: number
  first_booked_at: Date | null
  first_class: string | null
}
type RecentRow = {
  created_at: Date
  path: string | null
  event_data: string | null
  device: string | null
  country: string | null
}

export async function fetchWebsiteAnalyticsSnapshot(input: WebsiteAnalyticsInput): Promise<WebsiteAnalyticsPayload> {
  const range = inRange(input)
  const trendUnit = input.period === "24h" ? "hour" : "day"
  const windowDays = Prisma.raw(`interval '${WEBSITE_BOOKING_WINDOW_DAYS} days'`)

  const [
    overviewRows,
    visitRows,
    newVisitorRows,
    topPages,
    sessionSources,
    devices,
    countries,
    trendRows,
    bookedRows,
    recentRows,
    lastEventRows,
  ] = await runDbQueries([
    () =>
      db.$queryRaw<OverviewRow[]>`
        SELECT
          COUNT(*) FILTER (WHERE e.type = 'PAGE_VIEW')::int AS page_views,
          COUNT(DISTINCT e."visitorId") FILTER (WHERE e.type = 'PAGE_VIEW')::int AS visitors,
          COUNT(DISTINCT ${VISIT_KEY}) FILTER (WHERE e.type = 'OUTBOUND_LINK' AND e."eventName" = 'booking_link')::int AS booking_click_visits,
          COUNT(DISTINCT e."visitorId") FILTER (WHERE e.type = 'CONVERSION')::int AS goal_visitors
        FROM "WebsiteEvent" e
        WHERE ${range}`,
    () =>
      db.$queryRaw<VisitRow[]>`
        SELECT COUNT(*)::int AS visits, COUNT(*) FILTER (WHERE v.views = 1)::int AS single_page
        FROM (
          SELECT ${VISIT_KEY} AS visit, COUNT(*) AS views
          FROM "WebsiteEvent" e
          WHERE ${range} AND e.type = 'PAGE_VIEW'
          GROUP BY 1
        ) v`,
    () =>
      db.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM "WebsiteVisitor" v
        WHERE v."studioId" = ${input.studioId}
          AND v."firstVisit" >= ${input.startDate}
          AND v."firstVisit" < ${input.endDate}
          AND v."totalPageViews" > 0`,
    () =>
      db.$queryRaw<PageRow[]>`
        SELECT e."pagePath" AS path, COUNT(*)::int AS views, COUNT(DISTINCT e."visitorId")::int AS visitors
        FROM "WebsiteEvent" e
        WHERE ${range} AND e.type = 'PAGE_VIEW'
        GROUP BY 1
        ORDER BY views DESC, path ASC
        LIMIT 10`,
    () =>
      db.$queryRaw<SourceRow[]>`
        SELECT COALESCE(${EVENT_SOURCE}, 'Direct') AS source, COUNT(*)::int AS visits, COUNT(DISTINCT e."visitorId")::int AS visitors
        FROM "WebsiteEvent" e
        WHERE ${range} AND e.type = 'PAGE_VIEW' AND e."eventName" = 'session_start'
        GROUP BY 1
        ORDER BY visits DESC, source ASC
        LIMIT 12`,
    () =>
      db.$queryRaw<CountRow[]>`
        SELECT COALESCE(v.device, 'unknown') AS label, COUNT(*)::int AS visitors
        FROM "WebsiteVisitor" v
        WHERE v.id IN (SELECT DISTINCT e."visitorId" FROM "WebsiteEvent" e WHERE ${range} AND e.type = 'PAGE_VIEW')
        GROUP BY 1
        ORDER BY visitors DESC, label ASC`,
    () =>
      db.$queryRaw<CountRow[]>`
        SELECT v.country AS label, COUNT(*)::int AS visitors
        FROM "WebsiteVisitor" v
        WHERE v.id IN (SELECT DISTINCT e."visitorId" FROM "WebsiteEvent" e WHERE ${range} AND e.type = 'PAGE_VIEW')
        GROUP BY 1
        ORDER BY visitors DESC, label ASC
        LIMIT 8`,
    () =>
      db.$queryRaw<TrendRow[]>`
        SELECT
          to_char(date_trunc(${trendUnit}, (e."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${input.timeZone}), 'YYYY-MM-DD"T"HH24:00') AS period,
          COUNT(DISTINCT e."visitorId")::int AS visitors,
          COUNT(*)::int AS pageviews
        FROM "WebsiteEvent" e
        WHERE ${range} AND e.type = 'PAGE_VIEW'
        GROUP BY 1
        ORDER BY 1`,
    // Customers we know visited the site in this period (they signed in through a website link or
    // the booking box), with the bookings they made from their first visit until 7 days after
    // their last one. Pending (unpaid, never confirmed) bookings and extra seats are left out.
    () =>
      db.$queryRaw<BookedRow[]>`
        WITH seen AS (
          SELECT e."visitorId" AS visitor_id, MIN(e."createdAt") AS first_seen, MAX(e."createdAt") AS last_seen
          FROM "WebsiteEvent" e
          WHERE ${range} AND e.type = 'PAGE_VIEW' AND e."visitorId" IS NOT NULL
          GROUP BY 1
        ),
        linked AS (
          SELECT s.visitor_id, s.first_seen, s.last_seen, v."clientId" AS client_id
          FROM seen s
          JOIN "WebsiteVisitor" v ON v.id = s.visitor_id
          WHERE v."clientId" IS NOT NULL AND v."studioId" = ${input.studioId}
        )
        SELECT
          l.client_id,
          l.visitor_id,
          c."firstName" AS first_name,
          c."lastName" AS last_name,
          c."createdAt" AS client_created_at,
          l.first_seen,
          l.last_seen,
          COUNT(b.id)::int AS bookings,
          MIN(b."createdAt") AS first_booked_at,
          (ARRAY_AGG(ct.name ORDER BY b."createdAt") FILTER (WHERE b.id IS NOT NULL))[1] AS first_class
        FROM linked l
        JOIN "Client" c ON c.id = l.client_id AND c."studioId" = ${input.studioId}
        LEFT JOIN "Booking" b
          ON b."studioId" = ${input.studioId}
          AND b."clientId" = l.client_id
          AND b.status <> 'PENDING'
          AND b."isPrimarySeat" = true
          AND b."createdAt" >= l.first_seen
          AND b."createdAt" <= l.last_seen + ${windowDays}
        LEFT JOIN "ClassSession" cs ON cs.id = b."classSessionId"
        LEFT JOIN "ClassType" ct ON ct.id = cs."classTypeId"
        GROUP BY l.client_id, l.visitor_id, c."firstName", c."lastName", c."createdAt", l.first_seen, l.last_seen`,
    () =>
      db.$queryRaw<RecentRow[]>`
        SELECT e."createdAt" AS created_at, e."pagePath" AS path, e."eventData" AS event_data, v.device, v.country
        FROM "WebsiteEvent" e
        LEFT JOIN "WebsiteVisitor" v ON v.id = e."visitorId"
        WHERE e."studioId" = ${input.studioId} AND e.type = 'PAGE_VIEW' AND e."eventName" = 'session_start'
        ORDER BY e."createdAt" DESC
        LIMIT 15`,
    () =>
      db.$queryRaw<Array<{ last_event_at: Date | null }>>`
        SELECT MAX(e."createdAt") AS last_event_at FROM "WebsiteEvent" e WHERE e."studioId" = ${input.studioId}`,
  ])

  const overviewRow = overviewRows[0] ?? { page_views: 0, visitors: 0, booking_click_visits: 0, goal_visitors: 0 }
  const visitRow = visitRows[0] ?? { visits: 0, single_page: 0 }

  // Where each visit came from; for events recorded before visits carried their source, fall back
  // to where each visitor first came from.
  let topSources = sessionSources.map((row) => ({
    source: row.source || "Direct",
    visits: toSafeNumber(row.visits),
    visitors: toSafeNumber(row.visitors),
    booked: 0,
  }))
  if (topSources.length === 0 && toSafeNumber(overviewRow.page_views) > 0) {
    const legacy = await db.$queryRaw<SourceRow[]>`
      SELECT COALESCE(NULLIF(v."firstSource", ''), 'Direct') AS source, COUNT(*)::int AS visits, COUNT(*)::int AS visitors
      FROM "WebsiteVisitor" v
      WHERE v.id IN (SELECT DISTINCT e."visitorId" FROM "WebsiteEvent" e WHERE ${range} AND e.type = 'PAGE_VIEW')
      GROUP BY 1
      ORDER BY visitors DESC
      LIMIT 12`
    topSources = legacy.map((row) => ({
      source: row.source || "Direct",
      visits: toSafeNumber(row.visits),
      visitors: toSafeNumber(row.visitors),
      booked: 0,
    }))
  }

  // One row per customer: a customer can visit from a phone and a laptop (two visitor ids).
  const bookedByClient = new Map<string, BookedRow & { visitorIds: string[] }>()
  for (const row of bookedRows) {
    const existing = bookedByClient.get(row.client_id)
    if (!existing) {
      bookedByClient.set(row.client_id, { ...row, visitorIds: [row.visitor_id] })
      continue
    }
    existing.visitorIds.push(row.visitor_id)
    existing.bookings += toSafeNumber(row.bookings)
    if (row.first_seen < existing.first_seen) existing.first_seen = row.first_seen
    if (row.last_seen > existing.last_seen) existing.last_seen = row.last_seen
    if (row.first_booked_at && (!existing.first_booked_at || row.first_booked_at < existing.first_booked_at)) {
      existing.first_booked_at = row.first_booked_at
      existing.first_class = row.first_class
    }
  }
  const knownClients = [...bookedByClient.values()]
  const bookedClients = knownClients.filter((row) => toSafeNumber(row.bookings) > 0)
  const windowMs = WEBSITE_BOOKING_WINDOW_DAYS * 24 * 60 * 60 * 1000
  const newClients = knownClients.filter(
    (row) =>
      row.client_created_at.getTime() >= row.first_seen.getTime() - 60_000 &&
      row.client_created_at.getTime() <= row.last_seen.getTime() + windowMs
  )

  // Credit each booked customer to the visit that brought them just before their first booking.
  const visitStarts = bookedClients.length
    ? await db.websiteEvent.findMany({
        where: {
          studioId: input.studioId,
          type: "PAGE_VIEW",
          eventName: "session_start",
          visitorId: { in: bookedClients.flatMap((row) => row.visitorIds) },
          createdAt: { gte: input.startDate, lt: input.endDate },
        },
        orderBy: { createdAt: "asc" },
        select: { visitorId: true, createdAt: true, eventData: true },
      })
    : []

  const bookedVisitors = bookedClients
    .map((row) => {
      const bookedAt = row.first_booked_at ?? row.last_seen
      const starts = visitStarts.filter(
        (start) => start.visitorId && row.visitorIds.includes(start.visitorId) && start.createdAt <= bookedAt
      )
      const source = sourceOf(starts[starts.length - 1]?.eventData ?? null) ?? sourceOf(visitStarts.find((start) => start.visitorId && row.visitorIds.includes(start.visitorId))?.eventData ?? null) ?? "Direct"
      return {
        clientId: row.client_id,
        name: shortName(row.first_name, row.last_name),
        source,
        firstVisitAt: row.first_seen.toISOString(),
        bookedAt: row.first_booked_at ? row.first_booked_at.toISOString() : null,
        firstClass: row.first_class,
        bookings: toSafeNumber(row.bookings),
        isNewClient: newClients.some((client) => client.client_id === row.client_id),
      }
    })
    .sort((a, b) => (b.bookedAt || "").localeCompare(a.bookedAt || ""))

  for (const person of bookedVisitors) {
    const match = topSources.find((row) => row.source === person.source)
    if (match) match.booked += 1
  }

  const trendByPeriod = new Map(trendRows.map((row) => [row.period, row]))
  const visitorTrend = buildTrendPeriods({
    startDate: input.startDate,
    endDate: input.endDate,
    timeZone: input.timeZone,
    unit: trendUnit,
  }).map((period) => ({
    period,
    visitors: toSafeNumber(trendByPeriod.get(period)?.visitors),
    pageviews: toSafeNumber(trendByPeriod.get(period)?.pageviews),
  }))

  const overview = summarizeWebsiteOverview({
    pageViews: toSafeNumber(overviewRow.page_views),
    visitors: toSafeNumber(overviewRow.visitors),
    visits: toSafeNumber(visitRow.visits),
    singlePageVisits: toSafeNumber(visitRow.single_page),
    newVisitors: toSafeNumber(newVisitorRows[0]?.count),
    bookingClickVisits: toSafeNumber(overviewRow.booking_click_visits),
    knownClients: knownClients.length,
    bookedVisitors: bookedClients.length,
    bookings: bookedClients.reduce((sum, row) => sum + toSafeNumber(row.bookings), 0),
    newClients: newClients.length,
    goalVisitors: toSafeNumber(overviewRow.goal_visitors),
  })

  return {
    overview,
    topPages: topPages.map((page) => ({
      path: page.path || "/",
      views: toSafeNumber(page.views),
      visitors: toSafeNumber(page.visitors),
    })),
    topSources,
    deviceBreakdown: devices.map((row) => ({ device: row.label || "unknown", count: toSafeNumber(row.visitors) })),
    countries: countries.map((row) => ({ country: row.label || null, visitors: toSafeNumber(row.visitors) })),
    recentEvents: recentRows.map((row) => ({
      at: row.created_at.toISOString(),
      path: row.path || "/",
      source: sourceOf(row.event_data) ?? "Direct",
      device: row.device || null,
      country: row.country || null,
    })),
    bookedVisitors: bookedVisitors.slice(0, 25),
    visitorTrend,
    status: {
      lastEventAt: lastEventRows[0]?.last_event_at ? lastEventRows[0].last_event_at.toISOString() : null,
    },
  }
}
