"use client"

import { useEffect, useState } from "react"
import { CalendarDays, Clock, MapPin } from "lucide-react"
import { formatCurrency } from "@/lib/utils"
import { formatDateInTimeZone, formatTimeInTimeZone } from "@/lib/timezone"
import { eventPriceLine } from "@/lib/class-event-settings"
import { resolveBrandPalette } from "@/components/booking/brand-contrast"

export type PublicEvent = {
  id: string
  startTime: string
  endTime: string
  timezone: string
  classType: { id: string; name: string; description: string | null; duration: number; imageUrl?: string | null }
  location: { id: string; name: string; address: string | null; city: string | null }
  price: number
  currency: string
  capacity: number
  spotsLeft: number
  isFull: boolean
  canJoinWaitlist: boolean
}

// The event's own time zone (the API resolves it like the rest of the app). Never UTC: a missing
// zone falls back to the viewer's own clock.
function eventTimeZone(event: PublicEvent) {
  return event.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
}

function placesLabel(event: PublicEvent) {
  if (event.isFull) return "Full, waitlist open"
  return `${event.spotsLeft} place${event.spotsLeft === 1 ? "" : "s"} left`
}

// Upcoming events (class types ticked "This is an event"). Used by the events booking box on a
// studio's website (all events) and at the top of the booking page (events also shown there).
export function BookingEventsList({
  subdomain,
  scope,
  classSessionId,
  classTypeId,
  heading,
  primaryColor,
  onPrimaryColor,
  accentColor,
  hideWhenEmpty = false,
  onBook,
}: {
  subdomain: string
  scope: "all" | "booking-page"
  classSessionId?: string | null
  classTypeId?: string | null
  heading?: string | null
  primaryColor: string
  /** Text on the studio-colour button (dark for pale colours when the studio's full look is on). */
  onPrimaryColor?: string
  /** Brand colour used as an icon colour; defaults to the studio colour. */
  accentColor?: string
  hideWhenEmpty?: boolean
  onBook: (event: PublicEvent) => void
}) {
  const [events, setEvents] = useState<PublicEvent[] | null>(null)
  const [failed, setFailed] = useState(false)
  // True when the studio's full look is switched on (the events list says so): readable text on
  // pale studio colours, brand text in the readable second colour.
  const [fullLook, setFullLook] = useState(false)

  useEffect(() => {
    let active = true
    const params = new URLSearchParams({ scope })
    if (classSessionId) params.set("classSessionId", classSessionId)
    if (classTypeId) params.set("classTypeId", classTypeId)
    fetch(`/api/booking/${subdomain}/events?${params.toString()}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("failed"))))
      .then((data) => {
        if (!active) return
        setEvents(Array.isArray(data?.events) ? data.events : [])
        setFullLook(data?.studioBranding === true)
      })
      .catch(() => {
        if (active) {
          setFailed(true)
          setEvents([])
        }
      })
    return () => {
      active = false
    }
  }, [classSessionId, classTypeId, scope, subdomain])

  if (events === null) {
    return hideWhenEmpty ? null : <p className="py-8 text-center text-sm text-gray-500">Loading events...</p>
  }
  if (events.length === 0) {
    if (hideWhenEmpty) return null
    return (
      <div className="rounded-2xl border border-dashed border-gray-200 bg-white py-10 text-center">
        <p className="font-medium text-gray-900">{failed ? "Events couldn't be loaded" : "No upcoming events"}</p>
        <p className="mt-1 text-sm text-gray-500">{failed ? "Please refresh the page." : "Check back soon."}</p>
      </div>
    )
  }

  const buttonText = onPrimaryColor || (fullLook ? resolveBrandPalette(primaryColor).onPrimary : "#ffffff")
  const iconColor = accentColor || (fullLook ? "var(--studio-ink)" : primaryColor)
  const buttonStyle = { backgroundColor: primaryColor, borderColor: primaryColor, color: buttonText }
  return (
    <section className="space-y-3" aria-label={heading || "Upcoming events"}>
      {heading ? (
        <div className="flex items-center gap-2">
          <CalendarDays className="h-5 w-5" style={{ color: iconColor }} />
          <h2 className="text-lg font-semibold text-gray-900">{heading}</h2>
        </div>
      ) : null}
      <div className="space-y-3">
        {events.map((event) => {
          const timeZone = eventTimeZone(event)
          const whenLabel = formatDateInTimeZone(event.startTime, timeZone, { weekday: "long", day: "numeric", month: "long" })
          return (
            <div key={event.id} className="flex flex-col gap-3 rounded-2xl border border-gray-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
              {event.classType.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- studio photos live on their own hosts
                <img src={event.classType.imageUrl} alt="" className="h-36 w-full rounded-xl object-cover sm:h-24 sm:w-32 sm:shrink-0" />
              ) : null}
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-semibold text-gray-900">{event.classType.name}</p>
                <p className="flex items-center gap-1.5 text-sm text-gray-600">
                  <CalendarDays className="h-4 w-4 shrink-0" />
                  {formatDateInTimeZone(event.startTime, timeZone, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
                  <Clock className="ml-2 h-4 w-4 shrink-0" />
                  {formatTimeInTimeZone(event.startTime, timeZone)}
                </p>
                <p className="flex items-center gap-1.5 text-sm text-gray-600">
                  <MapPin className="h-4 w-4 shrink-0" />
                  {event.location.name}
                </p>
                {event.classType.description ? (
                  <p className="line-clamp-3 whitespace-pre-line text-sm text-gray-500">{event.classType.description}</p>
                ) : null}
                <p className="text-sm">
                  <span className="font-semibold text-gray-900">{eventPriceLine(formatCurrency(event.price, event.currency))}</span>
                  <span className={event.isFull ? "text-amber-700" : "text-emerald-700"}> · {placesLabel(event)}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => onBook(event)}
                aria-label={event.isFull ? `Join the waitlist for ${event.classType.name}, ${whenLabel}` : `Book ${event.classType.name}, ${whenLabel}`}
                className="shrink-0 rounded-xl px-5 py-2.5 text-sm font-semibold"
                style={buttonStyle}
              >
                {event.isFull ? "Join waitlist" : "Book"}
              </button>
            </div>
          )
        })}
      </div>
    </section>
  )
}
