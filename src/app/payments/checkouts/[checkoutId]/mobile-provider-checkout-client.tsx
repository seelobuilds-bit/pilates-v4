"use client"

import {
  ProviderEmbeddedCheckout,
  type ProviderCheckoutEnvelope,
} from "@/components/payments/provider-embedded-checkout"

export function MobileProviderCheckoutClient({
  checkout,
}: {
  checkout: ProviderCheckoutEnvelope
}) {
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-6 text-gray-950 sm:px-6">
      <div className="mx-auto max-w-lg space-y-5">
        <div className="space-y-1 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">
            Secure checkout
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">
            Complete your payment
          </h1>
          <p className="text-sm text-gray-600">
            Pay without leaving the app. Your card details go directly to the
            selected processor.
          </p>
        </div>

        <ProviderEmbeddedCheckout
          checkout={checkout}
          onCancel={() => window.location.assign("current-checkout://cancel")}
        />
      </div>
    </main>
  )
}
