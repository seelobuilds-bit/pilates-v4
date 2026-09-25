import { createHash } from "node:crypto"
import { toMajorCurrencyAmount, toMinorCurrencyAmount } from "@/lib/currency-minor-units"

// Pure rules for payment receipts (RRF-026), shared by the receipt page, the
// staff and customer lists, the email and the automatic sender.

export const RECEIPTABLE_PAYMENT_STATUSES = ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"] as const

/** The per-studio switch that emails a receipt automatically after each payment. */
export const AUTO_RECEIPT_EMAIL_FEATURE_KEY = "memberships.autoReceiptEmails" as const

/** Automatic receipts only look this far back, even right after the switch goes on. */
export const AUTO_RECEIPT_LOOKBACK_MS = 48 * 60 * 60 * 1000
export const AUTO_RECEIPT_MAX_FAILED_ATTEMPTS = 3
export const AUTO_RECEIPT_STALE_CLAIM_MS = 15 * 60 * 1000

export function paymentAmountMinor(payment: { amount: number; amountMinor?: number | null }) {
  if (typeof payment.amountMinor === "number" && Number.isFinite(payment.amountMinor)) return Math.round(payment.amountMinor)
  return Number.isFinite(payment.amount) ? Math.round(payment.amount) : 0
}

export function isReceiptablePayment(payment: { status: string; amount: number; amountMinor?: number | null }) {
  return (RECEIPTABLE_PAYMENT_STATUSES as readonly string[]).includes(payment.status) && paymentAmountMinor(payment) > 0
}

/**
 * Card and wallet payments taken by the app get an automatic receipt. Money
 * staff record as taken outside the app (cash, bank transfer) only gets one
 * when staff send it (decided with CURRENT, 25 Sep 2026).
 */
export function isAutomaticReceiptPayment(payment: {
  status: string
  amount: number
  amountMinor?: number | null
  collectionMethod: string
}) {
  return payment.status !== "REFUNDED" && isReceiptablePayment(payment) && payment.collectionMethod !== "EXTERNAL"
}

/** Automatic receipts start from when the switch went on, and never reach further back than the lookback. */
export function automaticReceiptCutoff(input: { switchedOnAt: Date; now: Date }) {
  const earliest = new Date(input.now.getTime() - AUTO_RECEIPT_LOOKBACK_MS)
  return input.switchedOnAt.getTime() > earliest.getTime() ? input.switchedOnAt : earliest
}

/** Short, stable reference printed on the receipt and quoted by staff (a hash, so similar ids never share one). */
export function receiptNumberForPayment(paymentId: string) {
  return `R-${createHash("sha256").update(paymentId).digest("hex").slice(0, 8).toUpperCase()}`
}

/**
 * A refund recorded only on the payment row. CURRENT stores it in whole units,
 * but payments imported from LegitFit stored it in cents like the amount, so
 * a value that can't be right in whole units is read as cents. Never more than
 * was paid.
 */
export function legacyRefundMinor(payment: {
  refundedAmount: number | null
  currency: string
  amountMinor: number
  description?: string | null
}) {
  const raw = payment.refundedAmount
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return 0
  const asWholeUnits = toMinorCurrencyAmount(raw, payment.currency)
  const importedInCents = (payment.description || "").startsWith("LegitFit ") || asWholeUnits > payment.amountMinor
  return Math.min(payment.amountMinor, importedInCents ? Math.round(raw) : asWholeUnits)
}

const WALLET_LABELS: Record<string, string> = {
  LINK: "Link",
  APPLE_PAY: "Apple Pay",
  GOOGLE_PAY: "Google Pay",
  REVOLUT_PAY: "Revolut Pay",
  PAYPAL: "PayPal",
  SEPA_DEBIT: "Bank debit",
  BANK_TRANSFER: "Bank transfer",
}

function titleCase(value: string) {
  return value
    .toLowerCase()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

export function receiptPaymentMethodLabel(input: {
  collectionMethod: string
  methodType?: string | null
  cardBrand?: string | null
  cardLast4?: string | null
}) {
  if (input.collectionMethod === "EXTERNAL") return "Paid in the studio"
  const type = input.methodType?.trim().toUpperCase() || null
  const wallet = type ? WALLET_LABELS[type] : undefined
  const card =
    input.cardLast4 && /^\d{4}$/.test(input.cardLast4)
      ? `${input.cardBrand ? titleCase(input.cardBrand) : "Card"} ending ${input.cardLast4}`
      : null
  const how = wallet || card || "Card"
  if (input.collectionMethod === "TAP_TO_PAY") return `${how}, in the studio`
  if (input.collectionMethod === "CARD_ON_FILE") return `${how}, saved card`
  return `${how}, online`
}

export function formatReceiptMoney(amountMinor: number, currency: string) {
  const code = (currency || "eur").toUpperCase()
  const amount = toMajorCurrencyAmount(amountMinor, currency)
  try {
    return new Intl.NumberFormat("en-IE", { style: "currency", currency: code }).format(amount)
  } catch {
    return `${amount.toFixed(2)} ${code}`
  }
}

export function formatReceiptDate(value: Date, timeZone: string, withTime = false) {
  const options: Intl.DateTimeFormatOptions = withTime
    ? { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone }
    : { day: "numeric", month: "long", year: "numeric", timeZone }
  try {
    return new Intl.DateTimeFormat("en-GB", options).format(value)
  } catch {
    return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(value)
  }
}
