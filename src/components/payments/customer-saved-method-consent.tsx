"use client"

import { Switch } from "@/components/ui/switch"
import { PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_TEXT } from "@/lib/payments/provider-customer-saved-method-consent"

export function CustomerSavedMethodConsent({
  checked,
  onCheckedChange,
  locked = false,
  accentColor,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  locked?: boolean
  accentColor?: string | null
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border border-gray-200 bg-white p-4">
      <div>
        <p className="text-sm font-medium text-gray-900">
          Save payment method for next time
        </p>
        <p className="mt-1 text-xs text-gray-500">
          {PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_TEXT}
        </p>
        {locked ? (
          <p className="mt-1 text-xs text-gray-500">
            Cancel and restart this payment if you want to change this choice.
          </p>
        ) : null}
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={locked}
        aria-label="Save payment method for future customer-confirmed purchases"
        className="data-[state=checked]:bg-[var(--studio-primary)] focus-visible:ring-[var(--studio-primary)]"
        style={
          accentColor
            ? ({ "--studio-primary": accentColor } as React.CSSProperties)
            : undefined
        }
      />
    </div>
  )
}
