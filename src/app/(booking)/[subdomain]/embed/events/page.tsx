"use client"

import { useEffect, useState } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { BookingEventsList, type PublicEvent } from "@/components/booking/booking-events-list"
import { resolveStudioPrimaryColor } from "@/lib/brand-color"
import { resolveEmbedFontFamily, resolveEmbedFontGoogleHref, resolveEmbedFontKey } from "@/lib/embed-fonts"
import { startEmbedAutoResize } from "@/lib/embed-resize"

// The events booking box for a studio's own website (Charlie, 26 Sep). The web team builds the
// events page and pastes this box onto it. It lists upcoming events; Book continues inside the box
// on the event-only checkout of the embedded booking page (sign in, waiver, pay, confirmation).
//   ?classSessionId=...  one event    ?classTypeId=...  every date of one event    ?font=...
export default function EventsBookingBox() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const subdomain = params.subdomain as string
  const classSessionId = searchParams.get("classSessionId")
  const classTypeId = searchParams.get("classTypeId")
  const queryFontParam = searchParams.get("font")
  const [studio, setStudio] = useState<{ primaryColor: string | null; bookingFontKey?: string | null } | null>(null)

  useEffect(() => startEmbedAutoResize(), [])

  useEffect(() => {
    let active = true
    fetch(`/api/booking/${subdomain}/data`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (active && data) setStudio({ primaryColor: data.primaryColor, bookingFontKey: data.bookingFontKey })
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [subdomain])

  const studioFontKey = studio?.bookingFontKey
  const fontKey =
    (queryFontParam ? resolveEmbedFontKey(queryFontParam) : null) ||
    (studioFontKey ? resolveEmbedFontKey(studioFontKey) : null) ||
    "inter"
  const fontHref = resolveEmbedFontGoogleHref(fontKey)
  useEffect(() => {
    if (!fontHref || typeof document === "undefined") return
    if (document.querySelector(`link[data-embed-font="${fontKey}"]`)) return
    const link = document.createElement("link")
    link.rel = "stylesheet"
    link.href = fontHref
    link.setAttribute("data-embed-font", fontKey)
    document.head.appendChild(link)
  }, [fontHref, fontKey])

  const primaryColor = resolveStudioPrimaryColor(studio?.primaryColor)

  function openEvent(event: PublicEvent) {
    const next = new URLSearchParams({ classSessionId: event.id, from: "events" })
    if (queryFontParam) next.set("font", queryFontParam)
    if (classSessionId) next.set("eventsSession", classSessionId)
    if (classTypeId) next.set("eventsType", classTypeId)
    router.push(`/${subdomain}/embed?${next.toString()}`)
  }

  return (
    <div
      className="booking-font-scope embed-transparent-shell mx-auto w-full max-w-2xl bg-transparent px-2 py-6 sm:px-4"
      style={{ "--booking-font-family": resolveEmbedFontFamily(fontKey) } as React.CSSProperties}
    >
      <BookingEventsList
        subdomain={subdomain}
        scope="all"
        classSessionId={classSessionId}
        classTypeId={classTypeId}
        heading={classSessionId ? null : "Upcoming events"}
        primaryColor={primaryColor}
        onBook={openEvent}
      />
    </div>
  )
}
