import type { Metadata } from "next"
import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { verifyCheckoutAccessToken } from "@/lib/payments/checkout-contract"
import {
  createProviderCheckoutEnvelopeFromState,
  parseProviderCheckoutRequestMetadata,
} from "@/lib/payments/provider-checkout-service"
import { getProviderCheckoutPublicConfiguration } from "@/lib/payments/provider-platform-runtime"
import { loadProviderCheckoutOperation } from "@/lib/payments/payment-operation-service"
import {
  isSumupPaymentHost,
  sumupHostedCheckoutRedirect,
  sumupPaymentHostOrigin,
} from "@/lib/payments/sumup-payment-host"
import { MobileProviderCheckoutClient } from "./mobile-provider-checkout-client"
import { db } from "@/lib/db"
import { buildStudioBrandCssVariables } from "@/lib/brand-color"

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
  searchParams: Promise<{ token?: string | string[]; handoff?: string | string[] }>
}) {
  let movedToPaymentHost: string | null = null
  try {
    const [{ checkoutId }, query, requestHeaders] = await Promise.all([
      params,
      searchParams,
      headers(),
    ])
    const token = Array.isArray(query.token) ? query.token[0] : query.token
    const handoff = Array.isArray(query.handoff) ? query.handoff[0] : query.handoff
    const requestHost = requestHeaders.get("host")
    const onSumupPaymentHost = isSumupPaymentHost(requestHost)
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
    // SumUp's payment address only ever shows SumUp payments.
    if (onSumupPaymentHost && state.provider !== "SUMUP") {
      return <UnavailableCheckout />
    }
    // A SumUp payment page opened on the main site (the apps do this) moves to
    // SumUp's payment address, where Apple Pay works. Other processors stay.
    const search = new URLSearchParams()
    search.set("token", token || "")
    if (handoff === "web") search.set("handoff", "web")
    movedToPaymentHost = sumupHostedCheckoutRedirect({
      provider: state.provider,
      requestHost,
      pathAndQuery: `/payments/checkouts/${encodeURIComponent(checkoutId)}?${search}`,
    })

    if (!movedToPaymentHost) {
      const checkout = createProviderCheckoutEnvelopeFromState({
        state,
        purpose: claims.purpose,
        // On SumUp's payment address the page talks to the same address, so
        // the browser never makes cross-site calls back to the main site.
        checkoutBaseUrl:
          (onSumupPaymentHost && sumupPaymentHostOrigin()) ||
          configuration.checkoutBaseUrl,
        checkoutAccessSecret: configuration.checkoutAccessSecret,
        cancelUrl: requestMetadata.clientCancelUrl,
      })
      if (
        checkout.status !== "REQUIRES_ACTION" ||
        checkout.presentation?.kind !== "EMBEDDED_WEB"
      ) {
        return <UnavailableCheckout />
      }

      // The page wears the studio's colour, not Current's default red.
      const studio = await db.studio.findUnique({
        where: { id: state.studioId },
        select: { primaryColor: true },
      }).catch(() => null)
      return (
        <MobileProviderCheckoutClient
          checkout={{ ...checkout, presentation: checkout.presentation }}
          mode={onSumupPaymentHost && handoff === "web" ? "WEB" : "APP"}
          brandStyle={buildStudioBrandCssVariables(studio?.primaryColor)}
        />
      )
    }
  } catch {
    return <UnavailableCheckout />
  }
  // Outside the try: redirect() works by throwing.
  redirect(movedToPaymentHost)
}
