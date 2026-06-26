import { parseStudioBookingFlowConfig } from "./booking-flow-config"
import { getDatePartsInTimeZone } from "./timezone"

export function getMaxAdvanceBookingDays(bookingFlowConfig: unknown) {
  return parseStudioBookingFlowConfig(bookingFlowConfig).normal.maxAdvanceBookingDays
}

export function isDateWithinAdvanceBookingWindow(args: {
  date: string
  timeZone: string
  maxAdvanceBookingDays: number
  now?: Date
}) {
  const now = args.now ?? new Date()
  const today = getDatePartsInTimeZone(now, args.timeZone).date
  const lastBookableDate = new Date(now)
  lastBookableDate.setDate(now.getDate() + Math.max(1, args.maxAdvanceBookingDays) - 1)
  const maxDate = getDatePartsInTimeZone(lastBookableDate, args.timeZone).date

  return args.date >= today && args.date <= maxDate
}

export function isInstantWithinAdvanceBookingWindow(args: {
  instant: Date | string
  timeZone: string
  maxAdvanceBookingDays: number
  now?: Date
}) {
  return isDateWithinAdvanceBookingWindow({
    date: getDatePartsInTimeZone(args.instant, args.timeZone).date,
    timeZone: args.timeZone,
    maxAdvanceBookingDays: args.maxAdvanceBookingDays,
    now: args.now,
  })
}
