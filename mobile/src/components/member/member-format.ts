import { formatOfferPrice } from "@/src/lib/client-booking"
import type { MobileBookingOption, MobileScheduleItem } from "@/src/types/mobile"

// Dates and times read the same way the existing Bookings screen shows them (en-GB, the phone's clock).

export function timeLabel(iso: string) {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
}

/** "Mon 30 Nov" */
export function shortDay(value: string | Date) {
  return new Date(value).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })
}

/** "Monday 30 November" */
export function longDay(value: string | Date) {
  return new Date(value).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })
}

export function startOfDay(value: Date) {
  const day = new Date(value)
  day.setHours(0, 0, 0, 0)
  return day
}

export function sameDay(a: Date | string, b: Date | string) {
  return startOfDay(new Date(a)).getTime() === startOfDay(new Date(b)).getTime()
}

/** "Today", "Tomorrow" or "Tue 1 Dec". */
export function relativeDay(iso: string) {
  const today = startOfDay(new Date())
  const day = startOfDay(new Date(iso))
  const difference = Math.round((day.getTime() - today.getTime()) / 86_400_000)
  if (difference === 0) return "Today"
  if (difference === 1) return "Tomorrow"
  return shortDay(iso)
}

export function durationMinutes(item: Pick<MobileScheduleItem, "startTime" | "endTime">) {
  const minutes = Math.round((new Date(item.endTime).getTime() - new Date(item.startTime).getTime()) / 60_000)
  return Number.isFinite(minutes) && minutes > 0 ? minutes : null
}

export function greeting(now = new Date()) {
  const hour = now.getHours()
  if (hour < 12) return "Morning"
  if (hour < 17) return "Afternoon"
  return "Evening"
}

export function teacherFirstName(item: MobileScheduleItem) {
  return (item.teacher.firstName || "").trim() || [item.teacher.firstName, item.teacher.lastName].filter(Boolean).join(" ").trim()
}

export function teacherFullName(item: MobileScheduleItem) {
  return [item.teacher.firstName, item.teacher.lastName].filter(Boolean).join(" ").trim()
}

export function remainingSpotsFor(item: MobileScheduleItem) {
  return item.remainingSpots ?? Math.max(0, item.capacity - item.bookedCount)
}

/** The server's own words when it sends them, otherwise "3 spots left". */
export function spotsText(item: MobileScheduleItem) {
  if (item.availabilityLabel) return item.availabilityLabel
  const remaining = remainingSpotsFor(item)
  if (remaining <= 0) return "Full"
  return `${remaining} spot${remaining === 1 ? "" : "s"} left`
}

export function spotsAreLow(item: MobileScheduleItem, threshold?: number) {
  const remaining = remainingSpotsFor(item)
  return remaining > 0 && remaining <= (typeof threshold === "number" && threshold > 0 ? threshold : 3)
}

export function hasStarted(item: Pick<MobileScheduleItem, "startTime">, now = Date.now()) {
  return new Date(item.startTime).getTime() <= now
}

export function money(amount: number, currency: string) {
  // Whole amounts read as "€85", not "€85.00".
  const whole = Math.round(amount * 100) % 100 === 0
  return new Intl.NumberFormat("en-IE", { style: "currency", currency: currency.toUpperCase(), minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(amount)
}

/** Today's total for this option and number of spaces, the same sum the old options screen shows. */
export function optionTotal(option: MobileBookingOption, quantity: number) {
  return quantity > 1 && option.totalPriceByQuantity?.[String(quantity)] !== undefined
    ? money(option.totalPriceByQuantity[String(quantity)], option.currency)
    : formatOfferPrice(option)
}

export function perClassPrice(option: MobileBookingOption) {
  if (!(option.credits > 1) || !(option.price > 0)) return null
  return `${money(Math.round((option.price / option.credits) * 100) / 100, option.currency)} a class`
}

export function creditsText(count: number) {
  return `${count} credit${count === 1 ? "" : "s"}`
}
