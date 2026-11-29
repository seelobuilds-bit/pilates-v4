"use client"

import { CalendarDays, Clock, MapPin, Ticket } from "lucide-react"
import type { PublicAvailabilityDisplay } from "@/lib/booking-flow-config"
import { formatDateInTimeZone, formatTimeInTimeZone } from "@/lib/timezone"

// The top of an event's checkout (the page an event's booking link opens): what it is, when,
// where, the price per place, places left and, unless the studio unticked it, the description.
// Class types have no picture yet; `imageUrl` is ready for when they do.

export function eventLengthLabel(startTime: string, endTime: string) {
  const minutes = Math.round((new Date(endTime).getTime() - new Date(startTime).getTime()) / 60000)
  if (!Number.isFinite(minutes) || minutes <= 0) return null
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest} min`
  const hoursLabel = `${hours} hour${hours === 1 ? "" : "s"}`
  return rest ? `${hoursLabel} ${rest} min` : hoursLabel
}

export function eventPlacesLabel(input: {
  spotsLeft: number
  isFull?: boolean
  canJoinWaitlist?: boolean
  display: PublicAvailabilityDisplay
  lowAvailabilityThreshold: number
}) {
  if (input.isFull || input.spotsLeft <= 0) return input.canJoinWaitlist === false ? "Full" : "Full: you can join the waitlist"
  if (input.display === "hidden") return "Places available"
  if (input.display === "low_only" && input.spotsLeft > input.lowAvailabilityThreshold) return "Places available"
  return `${input.spotsLeft} place${input.spotsLeft === 1 ? "" : "s"} left`
}

export function EventCheckoutSummary({
  name,
  description,
  imageUrl,
  startTime,
  endTime,
  timeZone,
  locationName,
  address,
  priceLabel,
  placesLabel,
  isFull,
  primaryColor,
}: {
  name: string
  /** Already checked against the "Show the description on the booking page" tick. */
  description: string | null
  imageUrl?: string | null
  startTime: string
  endTime: string
  timeZone: string
  locationName: string
  address?: string | null
  priceLabel: string | null
  placesLabel: string
  isFull: boolean
  primaryColor: string
}) {
  const dateLabel = formatDateInTimeZone(startTime, timeZone, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
  const timeLabel = `${formatTimeInTimeZone(startTime, timeZone)} – ${formatTimeInTimeZone(endTime, timeZone)}`
  const lengthLabel = eventLengthLabel(startTime, endTime)
  return (
    <section aria-label={`About ${name}`} className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt="" className="h-40 w-full object-cover sm:h-56" />
      ) : null}
      <div className="space-y-3 p-4 sm:p-5">
        <h2 className="text-xl font-semibold leading-tight text-gray-900">{name}</h2>
        <ul className="space-y-1.5 text-sm text-gray-700">
          <li className="flex items-start gap-2">
            <CalendarDays className="mt-0.5 h-4 w-4 shrink-0" style={{ color: primaryColor }} aria-hidden />
            <span>{dateLabel}</span>
          </li>
          <li className="flex items-start gap-2">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" style={{ color: primaryColor }} aria-hidden />
            <span>
              {timeLabel}
              {lengthLabel ? <span className="text-gray-500"> ({lengthLabel})</span> : null}
            </span>
          </li>
          <li className="flex items-start gap-2">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0" style={{ color: primaryColor }} aria-hidden />
            <span>
              {locationName}
              {address ? <span className="block text-gray-500">{address}</span> : null}
            </span>
          </li>
          <li className="flex items-start gap-2">
            <Ticket className="mt-0.5 h-4 w-4 shrink-0" style={{ color: primaryColor }} aria-hidden />
            <span>
              {priceLabel ? <span className="font-semibold text-gray-900">{priceLabel} per place</span> : null}
              {priceLabel ? " · " : null}
              <span className={isFull ? "font-medium text-amber-700" : "text-emerald-700"}>{placesLabel}</span>
            </span>
          </li>
        </ul>
        {description ? (
          <p className="whitespace-pre-line border-t border-gray-100 pt-3 text-sm leading-relaxed text-gray-700">{description}</p>
        ) : null}
      </div>
    </section>
  )
}

/** "12 High Street, Richmond": the location's address lines that are filled in, without repeats. */
export function eventAddressLine(location: { address?: string | null; city?: string | null; state?: string | null }) {
  const parts = [location.address, location.city, location.state]
    .map((part) => (part || "").trim())
    .filter(Boolean)
  return Array.from(new Set(parts)).join(", ") || null
}
