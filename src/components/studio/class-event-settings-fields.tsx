"use client"

import { describeEventPrices, type ClassEventSettings, type EventPriceAtLocation } from "@/lib/class-event-settings"
import { formatCurrency } from "@/lib/utils"

type Tick = {
  key: keyof ClassEventSettings
  label: string
  help: string
}

const TICKS: Tick[] = [
  {
    key: "isEvent",
    label: "This is an event",
    help: "For retreats and workshops. Customers book it at its own price only (no intro offers, packs or memberships), can book as far ahead as it's scheduled, and it appears in your events booking box for your website.",
  },
  {
    key: "showOnBookingPage",
    label: "Also show on your booking page",
    help: "Off: the event only appears in your events box and through its own booking link. On: it's also listed at the top of your normal booking page and in the app.",
  },
  {
    key: "creditsCanPay",
    label: "Class credits can pay for this event",
    help: "Off: customers pay the event price. On: a class credit from a pack or membership can pay for a place instead.",
  },
]

// The three event ticks on a class type (Classes > class type, next to the price).
export function ClassEventSettingsFields({
  value,
  onChange,
  prices = [],
}: {
  value: ClassEventSettings
  onChange: (next: ClassEventSettings) => void
  /** The event price at each location this class runs at (the class type's own prices). */
  prices?: readonly EventPriceAtLocation[]
}) {
  const priceSummary = value.isEvent ? describeEventPrices(prices, formatCurrency) : null
  return (
    <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
      <p className="font-medium text-gray-900">Events</p>
      {TICKS.map((tick) => {
        const disabled = tick.key !== "isEvent" && !value.isEvent
        const id = `class-event-${tick.key}`
        return (
          <label
            key={tick.key}
            htmlFor={id}
            className={`flex items-start gap-3 ${disabled ? "opacity-50" : ""}`}
          >
            <input
              id={id}
              type="checkbox"
              className="mt-1 h-4 w-4 shrink-0"
              checked={value[tick.key]}
              disabled={disabled}
              onChange={(event) => {
                const checked = event.target.checked
                onChange(
                  tick.key === "isEvent"
                    ? { isEvent: checked, showOnBookingPage: checked ? value.showOnBookingPage : false, creditsCanPay: checked ? value.creditsCanPay : false }
                    : { ...value, [tick.key]: checked }
                )
              }}
            />
            <span>
              <span className="block text-sm font-medium text-gray-900">{tick.label}</span>
              <span className="block text-sm text-gray-500">{tick.help}</span>
            </span>
          </label>
        )
      })}
      {priceSummary ? (
        <p className="rounded-md bg-gray-50 px-3 py-2 text-sm text-gray-700">
          <span className="font-medium text-gray-900">{priceSummary}</span>
          <span className="block text-gray-500">
            What customers pay for this event: its own price, not your drop-in or membership prices.
          </span>
        </p>
      ) : null}
    </div>
  )
}
