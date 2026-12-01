import type { MobileBookingPaymentSheet, MobileProviderCheckoutEnvelope } from "../types/mobile"
import { requireSecureMobileCheckoutUrl } from "./secure-checkout-url"

export function resolveNativeCheckout(checkout: MobileProviderCheckoutEnvelope, purpose: "BOOKING" | "CREDIT_PURCHASE" | "GIFT_CREDIT_PURCHASE", paymentId: string | undefined, apiBaseUrl: string): { kind: "stripe"; paymentSheet: MobileBookingPaymentSheet } | { kind: "web"; url: string } | { kind: "confirm" } {
  if (checkout.version !== 1 || checkout.purpose !== purpose || !/^[A-Za-z0-9_-]{8,200}$/.test(checkout.checkoutId)) {
    throw new Error("The studio returned an unsupported payment checkout.")
  }
  if (checkout.status === "FAILED" || checkout.status === "CANCELED") throw new Error("Payment was not completed.")
  if (checkout.status === "MANUAL_REVIEW") throw new Error("Payment needs review. Do not pay again until the studio confirms it.")
  if (checkout.status === "PROCESSING" || checkout.status === "SUCCEEDED") return { kind: "confirm" }
  if (checkout.status !== "REQUIRES_ACTION" || !checkout.presentation) throw new Error("The studio did not return a supported checkout.")
  const p = checkout.presentation
  if (p.kind === "NATIVE_STRIPE") {
    if (checkout.provider !== "STRIPE" || !p.clientSecret || !p.publishableKey || !p.merchantDisplayName || !paymentId || !checkout.amount || !Number.isSafeInteger(checkout.amount.minor) || checkout.amount.minor <= 0) {
      throw new Error("The studio did not return a complete secure card checkout.")
    }
    return { kind: "stripe", paymentSheet: {
      paymentIntentClientSecret: p.clientSecret, paymentIntentId: checkout.checkoutId, paymentId,
      publishableKey: p.publishableKey, merchantDisplayName: p.merchantDisplayName,
      customerId: p.customerId, customerEphemeralKeySecret: p.ephemeralKeySecret,
      customerSessionClientSecret: p.customerSessionClientSecret, connectedAccountId: p.stripeAccountId,
      amount: checkout.amount.minor, currency: checkout.amount.currency, returnUrl: p.returnUrl, checkoutId: checkout.checkoutId,
    } }
  }
  if (p.kind === "HOSTED_REDIRECT") return { kind: "web", url: requireSecureMobileCheckoutUrl(p.url).toString() }
  if (p.kind === "EMBEDDED_WEB") {
    const page = requireSecureMobileCheckoutUrl(checkout.presentUrl)
    const status = requireSecureMobileCheckoutUrl(checkout.statusUrl)
    if (page.origin !== status.origin || page.origin !== new URL(apiBaseUrl).origin) throw new Error("The checkout does not belong to this studio service.")
    return { kind: "web", url: page.toString() }
  }
  throw new Error("This provider cannot be presented safely in the current app.")
}

export function checkoutNavigationAction(url: string): "allow" | "finish" | "block" {
  try {
    const destination = new URL(url)
    if (destination.protocol === "current-checkout:") return "finish"
    if (destination.protocol !== "https:" || destination.username || destination.password) return "block"
    if (destination.searchParams.has("provider_checkout_status")) return "finish"
    return "allow"
  } catch { return "block" }
}
