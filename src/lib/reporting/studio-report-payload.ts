import { buildReportRangePayload } from "./date-range"

export function buildStudioReportPayload<
  Revenue,
  Clients,
  Instructors,
  Retention,
  Classes,
  Bookings,
  Marketing,
  Social,
  Series = never,
>(args: {
  days: number
  startDate: Date
  reportEndDate: Date
  locationId?: string
  locations?: Array<{ id: string; name: string; isActive?: boolean }>
  paymentCurrencies?: string[]
  revenue: Revenue
  clients: Clients
  instructors: Instructors
  retention: Retention
  classes: Classes
  bookings: Bookings
  marketing: Marketing
  social: Social
  series?: Series
  fastMode?: boolean
}) {
  return {
    revenue: args.revenue,
    clients: args.clients,
    instructors: args.instructors,
    retention: args.retention,
    classes: args.classes,
    bookings: args.bookings,
    marketing: args.marketing,
    social: args.social,
    ...(args.series !== undefined ? { series: args.series } : {}),
    range: buildReportRangePayload(args.days, args.startDate, args.reportEndDate),
    selectedLocationId: args.locationId ?? null,
    locations: args.locations ?? [],
    paymentCurrencies: args.paymentCurrencies ?? [],
    ...(args.fastMode ? { fastMode: true } : {}),
  }
}
