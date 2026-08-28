import type { PaymentProviderName } from "./provider-types"

export type MobileCheckoutPresentationPreference =
  | "HOSTED_REDIRECT"
  | "EMBEDDED_WEB"
  | "NATIVE_SDK"

/**
 * A native client asks for in-app checkout without needing to know which
 * processor a studio routes a location through. Stripe can use PaymentSheet;
 * every other processor keeps its provider-secure embedded fields.
 */
export function resolveProviderAwareMobileCheckoutPresentation(input: {
  requested: MobileCheckoutPresentationPreference
  provider: PaymentProviderName
  nativeReturnUrl: string | null
}): MobileCheckoutPresentationPreference {
  if (input.requested === "HOSTED_REDIRECT") return "HOSTED_REDIRECT"
  if (input.provider === "STRIPE" && input.nativeReturnUrl) {
    return "NATIVE_SDK"
  }
  return "EMBEDDED_WEB"
}
