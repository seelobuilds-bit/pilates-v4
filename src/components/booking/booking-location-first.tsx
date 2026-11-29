"use client"

import type React from "react"
import { Card, CardContent } from "@/components/ui/card"
import { ChevronRight, MapPin } from "lucide-react"

type LocationOption = {
  id: string
  name: string
  address: string
  city: string
  state: string
  imageUrl?: string | null
}

function currencyLabel(currency: string | null | undefined) {
  const code = String(currency || "").toLowerCase()
  if (code === "eur") return "prices in €"
  if (code === "gbp") return "prices in £"
  if (code === "usd") return "prices in $"
  return code ? `prices in ${code.toUpperCase()}` : null
}

// "Choose the location first" (switch booking.locationFirst): the first screen of the timetable
// view for studios with more than one location.
export function BookingLocationFirstPicker({
  locations,
  currencyForLocation,
  accentTextStyle,
  onSelect,
  showPhotos = false,
}: {
  locations: LocationOption[]
  /** The studio's full look is on: each studio's photo shows on its card. */
  showPhotos?: boolean
  currencyForLocation?: (locationId: string) => string | null
  accentTextStyle: React.CSSProperties
  onSelect: (location: LocationOption) => void
}) {
  const showCurrency = new Set(locations.map((location) => currencyForLocation?.(location.id) || "")).size > 1
  return (
    <Card className="border-0 shadow-none bg-transparent">
      <CardContent className="p-3 sm:p-6">
        <div className="mb-5 flex items-center gap-2">
          <MapPin className="h-5 w-5" style={accentTextStyle} />
          <h2 className="text-lg font-semibold text-gray-900">Where would you like to book?</h2>
        </div>
        <div className="space-y-3">
          {locations.map((location) => {
            const details = [
              [location.address, location.city].filter(Boolean).join(", "),
              showCurrency ? currencyLabel(currencyForLocation?.(location.id)) : null,
            ].filter(Boolean)
            return (
              <button
                key={location.id}
                type="button"
                onClick={() => onSelect(location)}
                className="flex w-full items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white p-4 text-left transition hover:border-gray-300"
              >
                {showPhotos && location.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- studio photos live on their own hosts
                  <img src={location.imageUrl} alt="" className="h-16 w-20 shrink-0 rounded-xl object-cover sm:h-20 sm:w-28" />
                ) : null}
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-gray-900">{location.name}</span>
                  {details.length > 0 ? (
                    <span className="block text-sm text-gray-500">{details.join(" · ")}</span>
                  ) : null}
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-gray-300" />
              </button>
            )
          })}
        </div>
        <p className="mt-4 text-center text-xs text-gray-500">We&apos;ll remember your choice on this device.</p>
      </CardContent>
    </Card>
  )
}

/** The chosen location at the top of the timetable, with a way back to the picker. */
export function BookingLocationFirstBar({
  locationName,
  accentTextStyle,
  onChange,
}: {
  locationName: string
  accentTextStyle: React.CSSProperties
  onChange: () => void
}) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white px-4 py-3">
      <span className="flex min-w-0 items-center gap-2 text-sm text-gray-700">
        <MapPin className="h-4 w-4 shrink-0" style={accentTextStyle} />
        <span className="truncate font-semibold text-gray-900">{locationName}</span>
      </span>
      <button
        type="button"
        onClick={onChange}
        className="shrink-0 text-sm font-semibold underline underline-offset-2"
        style={accentTextStyle}
      >
        Change location
      </button>
    </div>
  )
}
