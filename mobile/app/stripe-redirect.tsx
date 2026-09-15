import { Redirect } from "expo-router"

export default function StripeReturn() {
  // Stripe handles authentication; only the server confirmation grants a booking.
  return <Redirect href="/(app)/schedule" />
}
