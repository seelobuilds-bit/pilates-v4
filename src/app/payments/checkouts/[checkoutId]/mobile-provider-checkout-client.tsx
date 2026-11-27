"use client"

import {
  ProviderEmbeddedCheckout,
  type ProviderCheckoutEnvelope,
} from "@/components/payments/provider-embedded-checkout"

export function MobileProviderCheckoutClient({
  checkout,
  mode = "APP",
  brandStyle,
}: {
  checkout: ProviderCheckoutEnvelope
  // The studio's colours as CSS variables, so buttons match the studio.
  brandStyle?: Record<string, string>
  // WEB: a customer sent here from the booking page or a studio website to pay
  // with Apple Pay on SumUp's payment address. APP: inside the phone apps.
  mode?: "APP" | "WEB"
}) {
  return (
    <main className={`${brandStyle ? "studio-brand-scope " : ""}min-h-screen bg-gray-50 px-4 py-6 text-gray-950 sm:px-6`} style={brandStyle as React.CSSProperties | undefined}>
      <div className="mx-auto max-w-lg space-y-5">
        <div className="space-y-1 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">
            Secure checkout
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">
            Complete your payment
          </h1>
          <p className="text-sm text-gray-600">
            {mode === "WEB"
              ? "When you have paid you go straight back to the booking page."
              : "Pay without leaving the app. Your card details go directly to the selected processor."}
          </p>
        </div>

        <ProviderEmbeddedCheckout
          checkout={checkout}
          onCancel={() => {
            if (mode !== "WEB") {
              window.location.assign("current-checkout://cancel")
            } else if (checkout.cancelUrl) {
              window.location.assign(checkout.cancelUrl)
            } else {
              window.history.back()
            }
          }}
        />
      </div>
    </main>
  )
}
