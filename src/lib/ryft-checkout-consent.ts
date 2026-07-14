type RyftCheckoutConsentInput = {
  bookingType: string
  autoRenew?: boolean
}

export type RyftStoredCredentialPaymentType = "Recurring" | "Unscheduled"

export function resolveRyftStoredCredentialPaymentType(
  input: RyftCheckoutConsentInput
): RyftStoredCredentialPaymentType | null {
  if (input.bookingType === "recurring") return "Recurring"
  if (input.bookingType === "pack" && input.autoRenew === true) return "Unscheduled"
  return null
}

/**
 * Returns true only when the selected offer creates an ongoing stored-credential
 * agreement. One-time bookings, non-renewing packs, introductions, and store
 * purchases must remain Standard checkouts and cannot establish MIT authority.
 */
export function requiresRyftPaymentMethodStorage(input: RyftCheckoutConsentInput) {
  return resolveRyftStoredCredentialPaymentType(input) !== null
}
