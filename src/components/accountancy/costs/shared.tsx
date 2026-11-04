"use client"

import type { ReactNode } from "react"
import type { AccountingBusiness } from "@/lib/accountancy/businesses"
import type { CostsMonthView } from "@/lib/accountancy/costs-store"
import { formatMoneyMinor, vatRateOptionsFor } from "@/lib/accountancy/money"
import { formatMinorAsDecimal } from "@/lib/reporting/accountant-export"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ACCOUNTANCY_API } from "../types"

// Small helpers shared by the Costs, Overview and VAT tabs.

export const COSTS_API = `${ACCOUNTANCY_API}/costs`

export type CostsData = CostsMonthView
export type RegularCostRow = CostsData["regularCosts"][number]
export type ExpenseRow = CostsData["expenses"][number]
export type OccurrenceRow = CostsData["occurrences"][number]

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

export const labelsToOptions =(labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }))

export function ErrorNote({ message }: { message: string | null }) {
  return message ? <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{message}</p> : null
}
