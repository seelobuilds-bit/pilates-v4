import { mobileApi, type MobileCreditPurchaseExtras } from "@/src/lib/api"
import { mobileConfig } from "@/src/lib/config"
import { clearMobileBookingPaymentAttemptId, getMobileBookingPaymentAttemptId } from "@/src/lib/provider-checkout"
import type { MobileBookingCatalogEntry, MobileBookingPaymentSheet, MobileGiftRecipient, MobileProviderCheckoutEnvelope } from "@/src/types/mobile"

// One credit purchase in the app: the booking page's own create-credit-purchase-intent, the card
// sheet or secure payment page, then confirm-credit-purchase. Used by the Shop, gift vouchers and
// the special offer screen, so they all pay the same way. `extras` is empty for Shop and gift
// purchases (the same body as before) and carries an offer's link token or a checked discount code.

type Presenters = {
  token: string | null
  present: (checkout: MobileProviderCheckoutEnvelope, purpose: "BOOKING" | "CREDIT_PURCHASE" | "GIFT_CREDIT_PURCHASE", paymentId?: string) => Promise<void>
  presentCard: (sheet: MobileBookingPaymentSheet) => Promise<void>
}
type Consent = { autoRenew: boolean; recurringConsentAccepted: boolean; savePaymentMethod: boolean }

export async function runCreditPurchase(
  { token, present, presentCard }: Presenters,
  offer: MobileBookingCatalogEntry,
  consent: Consent,
  key: string,
  gift?: MobileGiftRecipient,
  extras?: MobileCreditPurchaseExtras,
) {
  if (!token) throw new Error("Please sign in again.")
  const result = await mobileApi.purchaseCredits(token, offer, { purchaseAttemptId: await getMobileBookingPaymentAttemptId(key), ...consent, gift, extras })
  if (result.checkout) {
    if (result.checkout.status === "FAILED" || result.checkout.status === "CANCELED") await clearMobileBookingPaymentAttemptId(key)
    await present(result.checkout, gift ? "GIFT_CREDIT_PURCHASE" : "CREDIT_PURCHASE", result.paymentId)
  }
  else {
    if (!result.clientSecret || !result.paymentIntentId || !result.paymentId || !result.publishableKey || !result.amount || !result.currency) throw new Error("The studio did not return a supported card checkout.")
    const sheet: MobileBookingPaymentSheet = {
      paymentIntentClientSecret: result.clientSecret, paymentIntentId: result.paymentIntentId, paymentId: result.paymentId,
      publishableKey: result.publishableKey, merchantDisplayName: result.merchantDisplayName || mobileConfig.studioName,
      amount: result.amount, currency: result.currency, connectedAccountId: result.connectedAccountId,
      customerId: result.customerId, customerEphemeralKeySecret: result.customerEphemeralKeySecret,
      returnUrl: mobileConfig.urlScheme + "://stripe-redirect",
    }
    await presentCard(sheet)
  }
  const confirmed = await mobileApi.confirmCreditPurchase(token, {
    checkoutId: result.checkout?.checkoutId, paymentIntentId: result.checkout ? undefined : result.paymentIntentId, paymentId: result.paymentId,
  })
  if (!confirmed.success) throw new Error(gift ? "Payment is still being confirmed. Do not pay again; the studio will see the gift shortly." : "Payment is still being confirmed. Do not pay again; refresh your credits shortly.")
  await clearMobileBookingPaymentAttemptId(key)
  return confirmed
}
