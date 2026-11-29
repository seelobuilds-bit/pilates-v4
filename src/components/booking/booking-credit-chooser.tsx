"use client"

import type React from "react"
import { Card, CardContent } from "@/components/ui/card"
import { formatLocalDate } from "@/lib/date-locale"

export type BookingCreditOption = {
  grantId: string
  title: string
  kindLabel: string
  remainingCredits: number
  expiresAt: string | null
  suggested: boolean
}

function formatEnds(expiresAt: string | null, timeZone: string) {
  if (!expiresAt) return "no end date"
  return `ends ${formatLocalDate(new Date(expiresAt), { day: "numeric", month: "short", timeZone })}`
}

// "Customers choose which credits pay" (switch booking.chooseCredits). Only shown when two or
// more balances could pay for this class; the one that runs out first is suggested.
export function BookingCreditChooser({
  options,
  selectedGrantId,
  onSelect,
  timeZone,
  primaryColor,
  accentTextStyle,
}: {
  options: BookingCreditOption[]
  selectedGrantId: string | null
  onSelect: (grantId: string) => void
  timeZone: string
  primaryColor: string
  accentTextStyle: React.CSSProperties
}) {
  if (options.length < 2) return null
  return (
    <Card className="border-0 shadow-none bg-transparent">
      <CardContent className="space-y-2 p-4">
        <p className="text-sm font-medium text-gray-900">Paying with</p>
        <div role="radiogroup" aria-label="Choose which credits pay" className="space-y-2">
          {options.map((option) => {
            const selected = option.grantId === selectedGrantId
            return (
              <button
                key={option.grantId}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onSelect(option.grantId)}
                className="flex w-full items-start gap-3 rounded-xl border bg-white px-3 py-2.5 text-left transition"
                style={{ borderColor: selected ? primaryColor : "#e5e7eb" }}
              >
                <span
                  className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2"
                  style={{ borderColor: selected ? primaryColor : "#d1d5db" }}
                >
                  {selected ? <span className="h-2 w-2 rounded-full" style={{ backgroundColor: primaryColor }} /> : null}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-gray-900">{option.title}</span>
                  <span className="block text-xs text-gray-500">
                    {option.remainingCredits} left · {formatEnds(option.expiresAt, timeZone)}
                    {option.suggested ? (
                      <span className="font-semibold" style={accentTextStyle}> · suggested</span>
                    ) : null}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
        <p className="text-xs text-gray-500">The suggested one runs out first.</p>
      </CardContent>
    </Card>
  )
}
