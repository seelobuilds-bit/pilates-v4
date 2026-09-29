import { roundTo } from "../reporting/metrics"

/** A booking counts for the website when made within this many days of the customer's last visit. */
export const WEBSITE_BOOKING_WINDOW_DAYS = 7

function percent(part: number, whole: number) {
  return whole > 0 ? String(roundTo((part / whole) * 100, 1)) : "0"
}

function ratio(part: number, whole: number) {
  return whole > 0 ? String(roundTo(part / whole, 1)) : "0"
}

export function summarizeWebsiteOverview(input: {
  pageViews: number
  visitors: number
  visits: number
  singlePageVisits: number
  newVisitors: number
  bookingClickVisits: number
  knownClients: number
  bookedVisitors: number
  bookings: number
  newClients: number
  goalVisitors: number
}) {
  const newVisitors = Math.min(input.newVisitors, input.visitors)
  return {
    totalPageViews: input.pageViews,
    uniqueVisitors: input.visitors,
    visits: input.visits,
    newVisitors,
    returningVisitors: Math.max(0, input.visitors - newVisitors),
    avgPagesPerVisit: ratio(input.pageViews, input.visits),
    bounceRate: percent(input.singlePageVisits, input.visits),
    bookingClickVisits: input.bookingClickVisits,
    knownClients: input.knownClients,
    bookedVisitors: input.bookedVisitors,
    bookings: input.bookings,
    newClients: input.newClients,
    goalVisitors: input.goalVisitors,
    // "Conversions" are visitors who went on to book.
    totalConversions: input.bookedVisitors,
    conversionRate: percent(input.bookedVisitors, input.visitors),
  }
}

function periodKey(date: Date, timeZone: string, unit: "hour" | "day") {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00"
  return `${get("year")}-${get("month")}-${get("day")}T${unit === "hour" ? get("hour") : "00"}:00`
}

/** Every hour or day between the two dates, as the studio's local labels the database groups by. */
export function buildTrendPeriods(args: { startDate: Date; endDate: Date; timeZone: string; unit: "hour" | "day" }) {
  const keys: string[] = []
  const seen = new Set<string>()
  const stepMs = 60 * 60 * 1000
  for (let time = args.startDate.getTime(); time < args.endDate.getTime() + stepMs; time += stepMs) {
    const key = periodKey(new Date(Math.min(time, args.endDate.getTime())), args.timeZone, args.unit)
    if (!seen.has(key)) {
      seen.add(key)
      keys.push(key)
    }
  }
  return keys
}
