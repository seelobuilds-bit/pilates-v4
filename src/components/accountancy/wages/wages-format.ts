import { getCurrencyMinorUnitMultiplier } from "@/lib/currency-minor-units"
import { ACCOUNTANCY_API } from "../types"

export const WAGES_API = `${ACCOUNTANCY_API}/wages`

export const FIELD_CLASS =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"

export function formatHours(hours: number) {
  const rounded = Math.round(hours * 100) / 100
  return `${rounded.toLocaleString("en-IE", { maximumFractionDigits: 2 })} h`
}

/** Minor units to the text a person would type, e.g. 2250 -> "22.50". */
export function minorToInput(minor: number | null | undefined, currency: string) {
  if (minor == null) return ""
  const multiplier = getCurrencyMinorUnitMultiplier(currency)
  return (minor / multiplier).toFixed(multiplier === 1 ? 0 : 2)
}

export function currentMonthKey(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
}

export function todayKey(now = new Date()) {
  return `${currentMonthKey(now)}-${String(now.getDate()).padStart(2, "0")}`
}

export function formatMonthLabel(month: string) {
  const date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1))
  return date.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
}

export function formatDayLabel(date: string) {
  const value = new Date(`${date}T12:00:00Z`)
  return value.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
}

export async function sendJson(url: string, method: string, body?: unknown): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok) return { ok: false, error: (data && typeof data.error === "string" && data.error) || "Something went wrong. Please try again." }
    return { ok: true, data }
  } catch {
    return { ok: false, error: "Couldn't reach CURRENT. Check your connection and try again." }
  }
}
