import { normalizeCurrencyCode } from "../currency-minor-units"
import type { AccountingBusiness, BusinessLocation } from "./businesses"
import {
  COST_CATEGORY_LABELS,
  type CostCategory,
  FREQUENCY_LABELS,
  type Frequency,
  PAYMENT_METHOD_LABELS,
  type PaymentMethod,
  parseDateOnly,
  parseMoneyInput,
  vatRateOptionsFor,
} from "./money"

// Checks what an owner typed for a regular cost or a paid cost before it is saved. Every
// message is shown to the owner as it is, so it is written in plain words. No database here.

type Result<T> = { ok: true; data: T } | { ok: false; error: string }

export type CostInputContext = {
  businesses: readonly AccountingBusiness[]
  /** Every location of the studio. */
  locations: readonly BusinessLocation[]
}

/** The locations a business's costs can be put against: its own, or all of them for a one-business studio. */
export function locationsForBusiness(business: AccountingBusiness, context: CostInputContext): BusinessLocation[] {
  if (context.businesses.length <= 1 || business.locationIds.length === 0) return [...context.locations]
  return context.locations.filter((location) => business.locationIds.includes(location.id))
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const cleaned = value.replace(/\s+/g, " ").trim()
  return cleaned.length > 0 ? cleaned.slice(0, max) : null
}

function longText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const cleaned = value.trim()
  return cleaned.length > 0 ? cleaned.slice(0, max) : null
}

function pickBusiness(value: unknown, context: CostInputContext): AccountingBusiness | null {
  if (typeof value !== "string" || !value) return null
  const code = normalizeCurrencyCode(value)
  return context.businesses.find((business) => business.currency === code) ?? null
}

function pickLocation(value: unknown, business: AccountingBusiness, context: CostInputContext): Result<string | null> {
  if (value === undefined || value === null || value === "" || value === "none") return { ok: true, data: null }
  if (typeof value !== "string" || !context.locations.some((location) => location.id === value)) {
    return { ok: false, error: "That location wasn't found for your studio." }
  }
  if (!locationsForBusiness(business, context).some((location) => location.id === value)) {
    return { ok: false, error: `That location isn't part of ${business.name}.` }
  }
  return { ok: true, data: value }
}

function pickVatRate(value: unknown, business: AccountingBusiness): Result<number | null> {
  if (value === undefined || value === null || value === "" || value === "none") return { ok: true, data: null }
  const rate = typeof value === "number" ? value : Number(value)
  if (!vatRateOptionsFor(business.vatCountry).some((option) => option.value === rate)) {
    return { ok: false, error: "Pick one of the VAT rates in the list, or No VAT." }
  }
  return { ok: true, data: rate }
}

function pickEnum<T extends string>(value: unknown, labels: Record<T, string>, fallback: T): T {
  return typeof value === "string" && value in labels ? (value as T) : fallback
}

export type RegularCostData = {
  name: string
  payee: string | null
  currency: string
  locationId: string | null
  category: CostCategory
  method: PaymentMethod
  amountMinor: number
  vatRatePercent: number | null
  frequency: Frequency
  startDate: Date
  endDate: Date | null
  notes: string | null
}

export function parseRegularCostInput(body: unknown, context: CostInputContext): Result<RegularCostData> {
  const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  const name = text(input.name, 120)
  if (!name) return { ok: false, error: "Give the cost a name, like Rent." }
  const business = pickBusiness(input.currency, context)
  if (!business) return { ok: false, error: "Pick which business pays this cost." }
  const location = pickLocation(input.locationId, business, context)
  if (!location.ok) return location
  const amountMinor = parseMoneyInput(input.amount, business.currency)
  if (amountMinor === null || amountMinor <= 0) return { ok: false, error: "Enter the amount each time, like 850.00." }
  const vat = pickVatRate(input.vatRatePercent, business)
  if (!vat.ok) return vat
  const startDate = parseDateOnly(input.startDate)
  if (!startDate) return { ok: false, error: "Enter the date of the first payment." }
  let endDate: Date | null = null
  if (input.endDate !== undefined && input.endDate !== null && input.endDate !== "") {
    endDate = parseDateOnly(input.endDate)
    if (!endDate) return { ok: false, error: "The end date isn't a real date." }
    if (endDate < startDate) return { ok: false, error: "The end date can't be before the first payment." }
  }
  return {
    ok: true,
    data: {
      name,
      payee: text(input.payee, 120),
      currency: business.currency,
      locationId: location.data,
      category: pickEnum(input.category, COST_CATEGORY_LABELS, "OTHER"),
      method: pickEnum(input.method, PAYMENT_METHOD_LABELS, "DIRECT_DEBIT"),
      amountMinor,
      vatRatePercent: vat.data,
      frequency: pickEnum(input.frequency, FREQUENCY_LABELS, "MONTHLY"),
      startDate,
      endDate,
      notes: longText(input.notes, 1000),
    },
  }
}

export type ExpenseData = {
  date: Date
  supplier: string
  description: string | null
  currency: string
  locationId: string | null
  category: CostCategory
  method: PaymentMethod
  amountMinor: number
  vatMinor: number | null
  vatRatePercent: number | null
  notes: string | null
}

export function parseExpenseInput(body: unknown, context: CostInputContext): Result<ExpenseData> {
  const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  const date = parseDateOnly(input.date)
  if (!date) return { ok: false, error: "Enter the date it was paid." }
  const supplier = text(input.supplier, 120)
  if (!supplier) return { ok: false, error: "Enter who it was paid to." }
  const business = pickBusiness(input.currency, context)
  if (!business) return { ok: false, error: "Pick which business paid this cost." }
  const location = pickLocation(input.locationId, business, context)
  if (!location.ok) return location
  const amountMinor = parseMoneyInput(input.amount, business.currency)
  if (amountMinor === null || amountMinor <= 0) return { ok: false, error: "Enter the amount paid, like 42.50." }
  const vat = pickVatRate(input.vatRatePercent, business)
  if (!vat.ok) return vat
  let vatMinor: number | null = null
  if (input.vatAmount !== undefined && input.vatAmount !== null && input.vatAmount !== "") {
    vatMinor = parseMoneyInput(input.vatAmount, business.currency)
    if (vatMinor === null || vatMinor < 0 || vatMinor > amountMinor) {
      return { ok: false, error: "The VAT amount must be between zero and the amount paid." }
    }
  }
  return {
    ok: true,
    data: {
      date,
      supplier,
      description: text(input.description, 200),
      currency: business.currency,
      locationId: location.data,
      category: pickEnum(input.category, COST_CATEGORY_LABELS, "OTHER"),
      method: pickEnum(input.method, PAYMENT_METHOD_LABELS, "CARD"),
      amountMinor,
      vatMinor,
      vatRatePercent: vat.data,
      notes: longText(input.notes, 1000),
    },
  }
}
