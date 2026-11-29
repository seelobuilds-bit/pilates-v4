import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import { formatLocalDate } from "@/lib/date-locale"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function getCurrencySymbol(currencyCode?: string | null): string {
  const normalizedCurrency = normalizeCurrencyCode(currencyCode).toUpperCase()
  try {
    const part = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: normalizedCurrency,
      currencyDisplay: "narrowSymbol",
    })
      .formatToParts(0)
      .find((value) => value.type === "currency")

    return part?.value || normalizedCurrency
  } catch {
    return "USD"
  }
}

export function formatCurrency(amount: number, currencyCode?: string | null, locale = "en-US"): string {
  const normalizedCurrency = normalizeCurrencyCode(currencyCode).toUpperCase()

  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: normalizedCurrency,
    }).format(amount)
  } catch {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "USD",
    }).format(amount)
  }
}

export function formatDate(date: Date | string): string {
  return formatLocalDate(new Date(date), {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

export function formatTime(date: Date | string): string {
  return new Date(date).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  })
}
