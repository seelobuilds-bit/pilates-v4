"use client"

import { useMemo, useState } from "react"
import { useSearchParams } from "next/navigation"
import { AlertCircle, CheckCircle, X } from "lucide-react"
import { providerCheckoutReturnNotice } from "@/lib/payments/provider-checkout-return-notice"

// Shown on the account pages after a processor sends the customer back from a
// card payment (for example after a 3D Secure bank check).
export function CheckoutReturnNotice({ className = "" }: { className?: string }) {
  const searchParams = useSearchParams()
  const [dismissed, setDismissed] = useState(false)
  const notice = useMemo(
    () =>
      dismissed
        ? null
        : providerCheckoutReturnNotice({
            purpose: searchParams.get("provider_checkout_purpose"),
            status: searchParams.get("provider_checkout_status"),
          }),
    [dismissed, searchParams]
  )
  if (!notice) return null
  return (
    <div
      role={notice.tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-3 rounded-lg border p-4 text-sm ${
        notice.tone === "success"
          ? "border-emerald-200 bg-emerald-50 text-emerald-900"
          : notice.tone === "error"
            ? "border-red-200 bg-red-50 text-red-900"
            : "border-amber-200 bg-amber-50 text-amber-900"
      } ${className}`}
    >
      {notice.tone === "success" ? (
        <CheckCircle className="mt-0.5 h-5 w-5 shrink-0" />
      ) : (
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
      )}
      <div className="flex-1">
        <p className="font-semibold">{notice.title}</p>
        <p className="mt-1">{notice.message}</p>
      </div>
      <button
        type="button"
        aria-label="Dismiss"
        className="shrink-0 opacity-70 hover:opacity-100"
        onClick={() => setDismissed(true)}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}
