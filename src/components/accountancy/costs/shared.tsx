"use client"

import { type ReactNode, useCallback, useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import type { AccountingBusiness } from "@/lib/accountancy/businesses"
import type { CostsMonthView, UpcomingCostView } from "@/lib/accountancy/costs-store"
import type { AccountancySummary } from "@/lib/accountancy/month-summary"
import { formatMoneyMinor, vatRateOptionsFor } from "@/lib/accountancy/money"
import { formatMinorAsDecimal } from "@/lib/reporting/accountant-export"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ACCOUNTANCY_API } from "../types"

// Small helpers shared by the Costs, Overview and VAT tabs.

export const COSTS_API = `${ACCOUNTANCY_API}/costs`

export type CostsData = CostsMonthView & { upcoming: UpcomingCostView[] }
export type UpcomingRow = UpcomingCostView

/** What /api/studio/accountancy/summary answers. */
export type SummaryData = AccountancySummary & { currentMonth: string; today: string; timeZone: string; upcoming: UpcomingCostView[] }
export type RegularCostRow = CostsData["regularCosts"][number]
export type ExpenseRow = CostsData["expenses"][number]
export type OccurrenceRow = CostsData["occurrences"][number]

export const WAGES_HINT = "Wages from the Wages tab are added by themselves. Only add wages here if you don't use that tab."

/** Sentinel for "nothing picked" in a Select (Radix doesn't allow an empty value). */
export const NONE = "none"

export const money = formatMoneyMinor

/** Minor units as "850.00" for an input box. */
export const moneyInput = (minor: number | null | undefined, currency: string) => (minor == null ? "" : formatMinorAsDecimal(minor, currency))

export function shortDate(iso: string, withYear = false) {
  const [year, month, day] = iso.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-GB", {
    weekday: withYear ? undefined : "short",
    day: "numeric",
    month: "short",
    year: withYear ? "numeric" : undefined,
    timeZone: "UTC",
  })
}

export function businessName(businesses: readonly AccountingBusiness[], currency: string) {
  return businesses.find((business) => business.currency === currency)?.name ?? currency.toUpperCase()
}

/** Sends JSON and returns the plain-words error the server gave, if any. */
export async function sendJson(url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (res.ok) return null
    const data = await res.json().catch(() => null)
    return data?.error || "That didn't save. Please try again."
  } catch {
    return "That didn't save. Please check your connection and try again."
  }
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-sm text-gray-700">{label}</Label>
      {children}
      {hint ? <p className="text-xs text-gray-500">{hint}</p> : null}
    </div>
  )
}

export function Choice({
  value,
  onChange,
  options,
  label,
  disabled,
}: {
  value: string
  onChange: (value: string) => void
  options: ReadonlyArray<{ value: string; label: string }>
  label: string
  disabled?: boolean
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger className="w-full bg-white" aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** VAT rate choices for a business's country, plus "No VAT". */
export function vatChoices(business: AccountingBusiness | undefined) {
  return [
    ...vatRateOptionsFor(business?.vatCountry ?? null).map((option) => ({ value: String(option.value), label: option.label })),
    { value: NONE, label: "No VAT" },
  ]
}

export const labelsToOptions = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }))

export function ErrorNote({ message }: { message: string | null }) {
  return message ? <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{message}</p> : null
}

/** Reads JSON from the server; `reload` reads it again after a change. */
export function useJson<T>(url: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetch(url, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => null)
        if (cancelled) return
        if (!res.ok) {
          setError(body?.error || "Something went wrong. Please try again.")
          return
        }
        setData(body as T)
      })
      .catch(() => {
        if (!cancelled) setError("Couldn't reach the server. Please check your connection and try again.")
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [url, version])

  const reload = useCallback(() => setVersion((value) => value + 1), [])
  return { data, error, loading, reload }
}

export function Loading({ text = "Loading..." }: { text?: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-white p-6 text-sm text-gray-500 shadow-sm">
      <Loader2 className="h-4 w-4 animate-spin" />
      {text}
    </div>
  )
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-gray-200 bg-gray-50/60 px-4 py-5 text-center text-sm text-gray-500">{children}</p>
}

/** "VAT to pay" when positive, "VAT to get back" when negative. */
export function vatToPayLabel(minor: number) {
  return minor < 0 ? "VAT to get back" : "VAT to pay"
}

/** The months a studio can look back over: this month and the 23 before it, newest first. */
export function recentMonths(currentMonth: string, count = 24) {
  const months: string[] = []
  let year = Number(currentMonth.slice(0, 4))
  let month = Number(currentMonth.slice(5, 7))
  while (months.length < count) {
    months.push(`${year}-${String(month).padStart(2, "0")}`)
    month -= 1
    if (month === 0) {
      month = 12
      year -= 1
    }
  }
  return months
}

export function monthLabel(month: string, short = false) {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1)).toLocaleDateString("en-GB", {
    month: short ? "short" : "long",
    year: "numeric",
    timeZone: "UTC",
  })
}
