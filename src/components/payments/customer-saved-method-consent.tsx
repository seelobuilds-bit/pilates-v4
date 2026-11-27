"use client"

import { CreditCard } from "lucide-react"
import { PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_TEXT } from "@/lib/payments/provider-customer-saved-method-consent"

// There is no "save my card" choice: a card typed in at checkout is always kept
// for faster checkout, and this line is the customer's notice of that.
export function CustomerSavedMethodConsent({
  accentColor,
  walletsNotSaved,
}: {
  accentColor?: string | null
  // SumUp keeps only typed cards; an Apple Pay or Google Pay payment is not kept.
  walletsNotSaved?: boolean
  disabled?: boolean
}) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-gray-200 bg-white p-4">
      <CreditCard
        className="mt-0.5 h-4 w-4 shrink-0"
        style={accentColor ? { color: accentColor } : undefined}
      />
      <div>
        <p className="text-sm font-medium text-gray-900">
          Card saved for faster checkout
        </p>
        <p className="mt-1 text-xs text-gray-500">
          By continuing, you confirm: {PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_TEXT}
          {walletsNotSaved ? " Apple Pay and Google Pay payments are not saved." : null}
        </p>
      </div>
    </div>
  )
}
