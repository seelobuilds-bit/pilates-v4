import type { Metadata } from "next"
import { verifyCheckoutAccessToken } from "@/lib/payments/checkout-contract"
import {
  createProviderCheckoutEnvelopeFromState,
  parseProviderCheckoutRequestMetadata,
} from "@/lib/payments/provider-checkout-service"
import { getProviderCheckoutPublicConfiguration } from "@/lib/payments/provider-platform-runtime"
import { loadProviderCheckoutOperation } from "@/lib/payments/payment-operation-service"
import { MobileProviderCheckoutClient } from "./mobile-provider-checkout-client"

export const dynamic = "force-dynamic"
export const metadata: Metadata = {
  referrer: "no-referrer",
  robots: { index: false, follow: false },
}

function UnavailableCheckout() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 px-6 text-center">
      <div className="max-w-sm space-y-2">
        <h1 className="text-xl font-semibold text-gray-950">
          Checkout unavailable
        </h1>
        <p className="text-sm text-gray-600">
          This secure checkout link is invalid or has expired. Close this
          window and reopen the payment from the schedule.
        </p>
      </div>
    </main>
  )
}

export default async function MobileProviderCheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ checkoutId: string }>
  searchParams: Promise<{ token?: string | string[] }>
}) {
  try {
    const [{ checkoutId }, query] = await Promise.all([params, searchParams])
    const token = Array.isArray(query.token) ? query.token[0] : query.token
    const configuration = getProviderCheckoutPublicConfiguration()
    const claims = verifyCheckoutAccessToken({
      token,
      secret: configuration.checkoutAccessSecret,
      expectedAction: "PRESENT",
    })
    if (claims.checkoutId !== checkoutId) return <UnavailableCheckout />

    const state = await loadProviderCheckoutOperation(checkoutId)
    const requestMetadata = parseProviderCheckoutRequestMetadata(
      state?.requestMetadata
    )
    if (
      !state ||
      !requestMetadata ||
      requestMetadata.purpose !== claims.purpose
    ) {
      return <UnavailableCheckout />
    }

    const checkout = createProviderCheckoutEnvelopeFromState({
      state,
      purpose: claims.purpose,
      checkoutBaseUrl: configuration.checkoutBaseUrl,
      checkoutAccessSecret: configuration.checkoutAccessSecret,
      cancelUrl: requestMetadata.clientCancelUrl,
    })
    if (
      checkout.status !== "REQUIRES_ACTION" ||
      checkout.presentation?.kind !== "EMBEDDED_WEB"
    ) {
      return <UnavailableCheckout />
    }

    return (
      <MobileProviderCheckoutClient
        checkout={{ ...checkout, presentation: checkout.presentation }}
      />
    )
  } catch {
    return <UnavailableCheckout />
  }
}
