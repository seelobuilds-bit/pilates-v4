import type { MobileProviderCheckoutCompletion } from "../types/mobile"

export async function confirmBookingCheckout(
  readStatus: () => Promise<MobileProviderCheckoutCompletion>,
  clearTerminalAttempt: () => Promise<void>,
  pause: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 1200)),
) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = await readStatus()
    if (result.status === "SUCCEEDED" && result.success) return
    if (result.status === "FAILED") {
      await clearTerminalAttempt()
      throw new Error(result.message || "Payment was not completed.")
    }
    if (result.status === "MANUAL_REVIEW") throw new Error("Payment needs review. Do not pay again until the studio confirms it.")
    if (attempt < 4) await pause()
  }
  // Preserve the attempt while the outcome is unknown; never create another charge.
  throw new Error("Payment is still being confirmed. Do not pay again; refresh your bookings shortly.")
}
