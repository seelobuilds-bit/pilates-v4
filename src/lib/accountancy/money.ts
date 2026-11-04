import { getCurrencyMinorUnitMultiplier, normalizeCurrencyCode } from "../currency-minor-units"

// Shared words, VAT rates and money helpers for Reports > Accountancy. No database here.
// Amounts are whole cents/pence ("minor units") everywhere; prices and costs include VAT.

export const COST_CATEGORY_LABELS = {
  RENT: "Rent",
  RATES: "Rates",
  UTILITIES: "Electricity, heat and water",
  WAGES: "Wages",
  INSURANCE: "Insurance",
  EQUIPMENT: "Equipment",
  MAINTENANCE: "Repairs and cleaning",
  MARKETING: "Marketing",
  SOFTWARE: "Software and subscriptions",
  PROFESSIONAL_FEES: "Accountant and other fees",
  BANK_AND_CARD_FEES: "Bank and card fees",
  SUPPLIES: "Studio supplies",
  TRAVEL: "Travel",
  LOAN: "Loan repayments",
  TAX: "Tax payments",
  OTHER: "Other",
} as const

export type CostCategory = keyof typeof COST_CATEGORY_LABELS

export const PAYMENT_METHOD_LABELS = {
  DIRECT_DEBIT: "Direct debit",
  STANDING_ORDER: "Standing order",
  CARD: "Card",
  BANK_TRANSFER: "Bank transfer",
  CASH: "Cash",
  OTHER: "Other",
} as const

export type PaymentMethod = keyof typeof PAYMENT_METHOD_LABELS

export const FREQUENCY_LABELS = {
  WEEKLY: "Every week",
  FORTNIGHTLY: "Every two weeks",
  FOUR_WEEKLY: "Every four weeks",
  MONTHLY: "Every month",
  QUARTERLY: "Every three months",
  YEARLY: "Every year",
} as const

export type Frequency = keyof typeof FREQUENCY_LABELS

/**
 * VAT rates a business can pick, by the country it files VAT in.
 * Ireland (Revenue, 2026): 23% standard, 13.5% reduced, 9% second reduced, 0%.
 * UK (HMRC, 2026; Northern Ireland follows UK VAT for services): 20% standard, 5% reduced, 0%.
 * null means "no VAT on this" (exempt, outside the scope, or the business is not VAT registered).
 */
export const VAT_RATE_OPTIONS = {
  IE: [
    { value: 23, label: "23% (standard)" },
    { value: 13.5, label: "13.5% (reduced)" },
    { value: 9, label: "9% (second reduced)" },
    { value: 0, label: "0%" },
  ],
  UK: [
    { value: 20, label: "20% (standard)" },
    { value: 5, label: "5% (reduced)" },
    { value: 0, label: "0%" },
  ],
} as const

export function vatRateOptionsFor(vatCountry: "UK" | "IE" | null) {
  return vatCountry ? VAT_RATE_OPTIONS[vatCountry] : []
}

/** VAT inside a VAT-inclusive amount: amount × rate ÷ (100 + rate), rounded to the cent. */
export function vatInsideGross(grossMinor: number, ratePercent: number | null | undefined) {
  if (ratePercent == null || !Number.isFinite(ratePercent) || ratePercent <= 0) return 0
  return Math.round((grossMinor * ratePercent) / (100 + ratePercent))
}

/** Parse "12.50" or "12,50" typed by a person into minor units; null when it is not money. */
export function parseMoneyInput(value: unknown, currency: string): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value * getCurrencyMinorUnitMultiplier(currency)) : null
  if (typeof value !== "string") return null
  const cleaned = value.replace(/[£€$\s]/g, "").replace(/,(\d{1,2})$/, ".$1").replace(/,/g, "")
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null
  return Math.round(Number(cleaned) * getCurrencyMinorUnitMultiplier(currency))
}

export function formatMoneyMinor(minor: number, currency: string) {
  const code = normalizeCurrencyCode(currency).toUpperCase()
  const amount = minor / getCurrencyMinorUnitMultiplier(currency)
  try {
    return new Intl.NumberFormat("en-IE", { style: "currency", currency: code }).format(amount)
  } catch {
    return `${code} ${amount.toFixed(2)}`
  }
}

/** "YYYY-MM-DD" for a date-only column (stored at midnight UTC). */
export function toDateOnly(value: Date) {
  return value.toISOString().slice(0, 10)
}

/** A date-only column value from "YYYY-MM-DD"; null when it is not a real date. */
export function parseDateOnly(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isNaN(date.getTime()) || toDateOnly(date) !== value ? null : date
}
