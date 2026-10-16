"use client"

import { CreditCard } from "lucide-react"
import { PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_TEXT } from "@/lib/payments/provider-customer-saved-method-consent"

export function CustomerSavedMethodConsent({
  accentColor,
  checked,
  onCheckedChange,
  disabled,
}: {
  accentColor?: string | null
  checked?: boolean
  onCheckedChange?: (checked: boolean) => void
  disabled?: boolean
}) {
  const title = !onCheckedChange
    ? "Card saved for faster checkout"
    : checked ? "Save a new card for faster checkout" : "Pay without saving a new card"
  return (
    <div className="flex items-start gap-3 rounded-lg border border-gray-200 bg-white p-4">
      {onCheckedChange ? <input
        type="checkbox"
        aria-label="Save a new card for faster checkout"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onCheckedChange(event.target.checked)}
        className="mt-1 h-4 w-4 shrink-0"
        style={{ accentColor: accentColor || undefined }}
      /> : <CreditCard
        className="mt-0.5 h-4 w-4 shrink-0"
        style={accentColor ? { color: accentColor } : undefined}
      />}
      <div>
        <p className="text-sm font-medium text-gray-900">
          {title}
        </p>
        <p className="mt-1 text-xs text-gray-500">
          {onCheckedChange && !checked
            ? "Eligible Apple Pay and Google Pay options can appear in the secure payment form. Wallet payments do not save a card for future charges."
            : <>By continuing, you confirm: {PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_TEXT}</>}
        </p>
      </div>
    </div>
  )
}
