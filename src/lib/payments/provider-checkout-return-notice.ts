// What a customer sees on their account page after a processor sends them back
// from a card payment (for example after a 3D Secure bank check). The status
// comes from the server's checkout refresh, so it only tells the customer what
// already happened; it never changes a booking or payment.

export type ProviderCheckoutReturnNotice = Readonly<{
  tone: "success" | "warning" | "error"
  title: string
  message: string
}>

const ACCOUNT_RETURN_PURPOSES = new Set(["BOOKING", "CREDIT_PURCHASE"])

export function providerCheckoutReturnNotice(input: {
  purpose: string | null
  status: string | null
}): ProviderCheckoutReturnNotice | null {
  if (!input.purpose || !ACCOUNT_RETURN_PURPOSES.has(input.purpose)) return null
  const booking = input.purpose === "BOOKING"
  switch (input.status) {
    case "SUCCEEDED":
      return Object.freeze({
        tone: "success" as const,
        title: "Payment received",
        message: booking
          ? "You're booked in. Your class is in your upcoming classes below."
          : "Your purchase is ready to use.",
      })
    case "FAILED":
      return Object.freeze({
        tone: "error" as const,
        title: "Payment didn't go through",
        message: booking
          ? "You haven't been charged and nothing was booked. Please book again and try another card."
          : "You haven't been charged. Please try again with another card.",
      })
    case "PROCESSING":
      return Object.freeze({
        tone: "warning" as const,
        title: "Still confirming your payment",
        message: booking
          ? "Please don't pay again. Your class will appear here as soon as your bank confirms the payment."
          : "Please don't pay again. Your purchase will appear here as soon as your bank confirms the payment.",
      })
    case "MANUAL_REVIEW":
      return Object.freeze({
        tone: "warning" as const,
        title: "Your payment needs a quick check",
        message: "Please don't pay again. The studio will check it and be in touch.",
      })
    default:
      return null
  }
}
