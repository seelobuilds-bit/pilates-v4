"use client"

import { Sparkles } from "lucide-react"
import { describeEventPrices, type ClassEventSettings, type EventPriceAtLocation } from "@/lib/class-event-settings"
import { formatCurrency, cn } from "@/lib/utils"

type Tick = {
  key: "isEvent" | "showOnBookingPage" | "creditsCanPay"
  label: string
  help: string
}

const EVENT_TICK: Tick = {
  key: "isEvent",
  label: "This is an event or pop-up",
  help: "For retreats, workshops and one-off pop-ups. Booked at its own price only (no intro offers, packs or memberships), bookable as far ahead as it's scheduled, listed under Events & pop-ups and in your website's events box.",
}

const SUB_TICKS: Tick[] = [
  {
    key: "showOnBookingPage",
    label: "Also show on your booking page",
    help: "Off: only through its own booking link and your events box. On: also at the top of your normal booking page and in the app.",
  },
  {
    key: "creditsCanPay",
    label: "Class credits can pay for this event",
    help: "Off: customers pay the event price. On: a class credit from a pack or membership can pay for a place instead.",
  },
]

function TickRow({
  tick,
  checked,
  disabled = false,
  onChange,
}: {
  tick: Tick
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  const id = `class-event-${tick.key}`
  return (
    <label htmlFor={id} className={cn("flex cursor-pointer items-start gap-3", disabled && "cursor-not-allowed opacity-50")}>
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 h-4 w-4 shrink-0 accent-violet-600"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-gray-900">{tick.label}</span>
        <span className="block text-xs leading-relaxed text-gray-500">{tick.help}</span>
      </span>
    </label>
  )
}

// The event ticks on a class type (Classes > class type): "This is an event or pop-up", then its
// two options and the price customers pay. The description tick sits under the description.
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
    <div className={cn("rounded-lg border p-3 sm:p-4", value.isEvent ? "border-violet-200 bg-violet-50/40" : "border-gray-200 bg-white")}>
      <div className="flex items-start gap-2">
        <Sparkles className={cn("mt-0.5 h-4 w-4 shrink-0", value.isEvent ? "text-violet-600" : "text-gray-400")} aria-hidden />
        <div className="min-w-0 flex-1">
          <TickRow
            tick={EVENT_TICK}
            checked={value.isEvent}
            onChange={(checked) =>
              onChange(
                checked
                  ? { ...value, isEvent: true }
                  : { isEvent: false, showOnBookingPage: false, creditsCanPay: false }
              )
            }
          />
          {value.isEvent ? (
            <div className="mt-3 space-y-3 border-t border-violet-100 pt-3">
              {SUB_TICKS.map((tick) => (
                <TickRow
                  key={tick.key}
                  tick={tick}
                  checked={value[tick.key] === true}
                  onChange={(checked) => onChange({ ...value, [tick.key]: checked })}
                />
              ))}
              {priceSummary ? (
                <p className="rounded-md bg-white px-3 py-2 text-sm text-gray-700">
                  <span className="font-medium text-gray-900">{priceSummary}</span>
                  <span className="block text-xs text-gray-500">
                    What customers pay for this event: its own price, not your drop-in or membership prices.
                  </span>
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
