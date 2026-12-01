import type { MobileBookingCatalogEntry, MobileGiftRecipient, MobileInAppGiftVouchers, MobileScheduleResponse } from "@/src/types/mobile"

// Plain rules for buying a gift voucher in the app. The payment itself is the Shop's own purchase
// call (create-credit-purchase-intent with purchaseFor "gift", the booking page's route); the server
// re-checks every rule here, so these only decide what the sheet offers and when "Pay" is ready.

export const GIFT_MESSAGE_LIMIT = 500
const NAME_LIMIT = 100
const EMAIL_PATTERN = /^\S+@\S+\.\S+$/

/** The server's in-app gift settings, or null (older server, or gifts off): then the app links out. */
export function inAppGiftSettings(bookingSettings: MobileScheduleResponse["bookingSettings"] | null | undefined): MobileInAppGiftVouchers | null {
  const settings = bookingSettings?.inAppGiftVouchers
  if (!settings || settings.inApp !== true || bookingSettings?.giftVouchersEnabled !== true) return null
  if (!settings.singleCredits && !settings.classPacks) return null
  return settings
}

/** Single credits and class packs the studio lets members gift. Never a membership, intro offer or refill. */
export function giftableOffers(settings: MobileInAppGiftVouchers | null, offers: MobileBookingCatalogEntry[]) {
  if (!settings) return []
  return offers
    .filter((offer) => {
      const option = offer.bookingOption
      if (option.recurring) return false
      if (option.bookingType === "single") return settings.singleCredits
      if (option.bookingType === "pack") return settings.classPacks
      return false
    })
    .sort((a, b) =>
      a.location.name.localeCompare(b.location.name) ||
      a.bookingOption.credits - b.bookingOption.credits ||
      a.bookingOption.price - b.bookingOption.price
    )
}

/** Trimmed the way the server stores it. The message is dropped when the studio doesn't allow one. */
export function cleanGiftRecipient(recipient: MobileGiftRecipient, allowMessage: boolean): MobileGiftRecipient {
  return {
    firstName: recipient.firstName.trim().replace(/\s+/g, " "),
    lastName: recipient.lastName.trim().replace(/\s+/g, " "),
    email: recipient.email.trim().toLowerCase(),
    message: allowMessage ? recipient.message.trim() : "",
  }
}

/** What still needs filling in before the summary, in plain words. Null when ready. */
export function giftRecipientProblem(recipient: MobileGiftRecipient, allowMessage: boolean, ownEmail?: string | null): string | null {
  const clean = cleanGiftRecipient(recipient, allowMessage)
  if (!clean.firstName) return "Add their first name."
  if (clean.firstName.length > NAME_LIMIT) return "Their first name is too long."
  if (!clean.lastName) return "Add their last name."
  if (clean.lastName.length > NAME_LIMIT) return "Their last name is too long."
  if (!EMAIL_PATTERN.test(clean.email) || clean.email.length > 320) return "Add a valid email address for them."
  if (ownEmail && clean.email === ownEmail.trim().toLowerCase()) return "That's your own email. To buy credits for yourself, use the Shop."
  if (clean.message.length > GIFT_MESSAGE_LIMIT) return `Keep the message to ${GIFT_MESSAGE_LIMIT} characters.`
  return null
}

/**
 * The key the payment attempt id is kept under (SecureStore allows letters, digits, ".", "-", "_").
 * One attempt per member, gift and recipient: tapping Pay again for the same gift reuses the same
 * checkout instead of charging twice; changing who it's for starts a fresh one, as on the website.
 */
export function giftAttemptKey(userId: string, offerId: string, recipient: MobileGiftRecipient) {
  const text = JSON.stringify([userId, offerId, recipient.firstName, recipient.lastName, recipient.email, recipient.message])
  // FNV-1a, 32-bit, twice with different seeds: short, stable, not a secret.
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = Math.imul(b ^ code, 0x811c9dc5) >>> 0
  }
  return `gift.${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`
}

/** "They have 90 days to claim it." when the studio set a claim window. */
export function giftClaimWindowText(days: number | null | undefined) {
  if (!days || days < 1) return null
  return `They have ${days} day${days === 1 ? "" : "s"} to claim it.`
}
