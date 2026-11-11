// Checkout without a member sign-in ("guest checkout").
//
// A guest only types an email. That is enough to start a brand-new customer record, but it must
// never be enough to act as a member who already exists: before November 2026 a typed email
// attached the checkout to that member's account and returned their saved card (brand, last four
// digits, expiry and the card's id) together with a payment that could be confirmed on it.
//
// Rule: an email that already belongs to a customer at the studio needs that customer's own
// sign-in. The booking pages, embeds and apps always send one once a person is signed in.

export const GUEST_CHECKOUT_SIGN_IN_CODE = "CLIENT_SIGN_IN_REQUIRED"
export const GUEST_CHECKOUT_SIGN_IN_MESSAGE = "Please sign in to finish booking."

/** True when a checkout with no verified member session names an email that already has an account. */
export function guestCheckoutNeedsSignIn(args: {
  hasVerifiedMemberSession: boolean
  existingClientForEmail: unknown
}) {
  return !args.hasVerifiedMemberSession && Boolean(args.existingClientForEmail)
}

/** How to look a guest's typed email up: the whole address, ignoring capitals, as plain text only. */
export function guestEmailLookup(email: string) {
  return { equals: email.trim(), mode: "insensitive" as const }
}
