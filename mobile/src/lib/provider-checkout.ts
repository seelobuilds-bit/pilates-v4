import * as WebBrowser from "expo-web-browser"
import * as SecureStore from "expo-secure-store"
import { mobileApi } from "@/src/lib/api"
import { requireSecureMobileCheckoutUrl } from "@/src/lib/secure-checkout-url"
import type {
  MobileBookClassResponse,
  MobileProviderCheckoutCompletion,
  MobileProviderCheckoutEnvelope,
} from "@/src/types/mobile"

const ATTEMPT_KEY_PREFIX = "current.mobile.booking-payment-attempt.v1."

function paymentAttemptStorageKey(classSessionId: string) {
  return `${ATTEMPT_KEY_PREFIX}${classSessionId}`
}

function newPaymentAttemptId() {
  return `mobile_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`
}

export async function getMobileBookingPaymentAttemptId(classSessionId: string) {
  const key = paymentAttemptStorageKey(classSessionId)
  const existing = await SecureStore.getItemAsync(key)
  if (existing && /^[A-Za-z0-9_-]{8,100}$/.test(existing)) return existing
  const created = newPaymentAttemptId()
  await SecureStore.setItemAsync(key, created)
  return created
}

export async function clearMobileBookingPaymentAttemptId(classSessionId: string) {
  await SecureStore.deleteItemAsync(paymentAttemptStorageKey(classSessionId))
}

function requireHostedCheckout(
  response: MobileBookClassResponse
): MobileProviderCheckoutEnvelope {
  const checkout = response.checkout
  if (
    !response.requiresProviderCheckout ||
    !checkout ||
    checkout.version !== 1 ||
    checkout.purpose !== "BOOKING"
  ) {
    throw new Error("The studio did not return a supported mobile checkout.")
  }
  if (
    checkout.status === "REQUIRES_ACTION" &&
    checkout.presentation?.kind !== "HOSTED_REDIRECT"
  ) {
    throw new Error(
      "This provider cannot be presented safely in the current mobile app."
    )
  }
  if (checkout.presentation) {
    requireSecureMobileCheckoutUrl(checkout.presentation.url)
  }
  return checkout
}

export function requireSecureMobileWebCheckoutUrl(value: unknown) {
  return requireSecureMobileCheckoutUrl(value).toString()
}

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds))
}

export async function completeMobileBookingCheckout(input: {
  token: string
  classSessionId: string
  response: MobileBookClassResponse
}): Promise<MobileProviderCheckoutCompletion> {
  if (
    input.response.checkout?.status === "FAILED" ||
    input.response.checkout?.status === "CANCELED"
  ) {
    await clearMobileBookingPaymentAttemptId(input.classSessionId)
    throw new Error("Payment was not completed.")
  }
  const checkout = requireHostedCheckout(input.response)
  if (checkout.status === "MANUAL_REVIEW") {
    throw new Error(
      "Payment needs review. Do not try to pay again until the studio confirms it."
    )
  }

  if (checkout.status === "REQUIRES_ACTION" && checkout.presentation) {
    await WebBrowser.openBrowserAsync(requireSecureMobileCheckoutUrl(checkout.presentation.url).toString(), {
      presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
      controlsColor: "#111827",
    })
  }

  let latest: MobileProviderCheckoutCompletion | null = null
  for (let attempt = 0; attempt < 5; attempt += 1) {
    latest = await mobileApi.completeProviderBookingCheckout(
      input.token,
      checkout.checkoutId
    )
    if (latest.status === "SUCCEEDED") {
      await clearMobileBookingPaymentAttemptId(input.classSessionId)
      return latest
    }
    if (latest.status === "FAILED") {
      await clearMobileBookingPaymentAttemptId(input.classSessionId)
      throw new Error(latest.message || "Payment was not completed.")
    }
    if (latest.status === "MANUAL_REVIEW") {
      throw new Error(
        latest.message ||
          "Payment needs review. Do not try to pay again until the studio confirms it."
      )
    }
    if (attempt < 4) await wait(1_200)
  }

  throw new Error(
    latest?.message ||
      "Payment is still being confirmed. Do not pay again; refresh the schedule shortly."
  )
}
