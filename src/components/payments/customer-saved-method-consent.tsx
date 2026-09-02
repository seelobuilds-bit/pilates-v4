"use client"

import { CreditCard } from "lucide-react"
import { PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_TEXT } from "@/lib/payments/provider-customer-saved-method-consent"

export function CustomerSavedMethodConsent({
  accentColor,
}: {
  accentColor?: string | null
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
        </p>
      </div>
    </div>
  )
}
