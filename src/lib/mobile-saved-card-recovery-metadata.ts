export const MOBILE_SAVED_CARD_BOOKING_SOURCE = "mobile_card_on_file_booking"

export type MobileSavedCardRecoveryMetadata = {
  paymentId: string
  bookingId: string
  studioId: string
  clientId: string
  classSessionId: string
  classTypeId: string
  locationId: string
  bookingType: "single" | "pack"
  offerId: string
  offerLabel: string
  creditsPurchased: number
  autoRenew: boolean
  packExpiresAfterDays: number | null
  unitClassPriceMinor: number
}

function requireMetadataText(
  metadata: Record<string, string>,
  key: string
) {
  const value = String(metadata[key] || "").trim()
  if (!value) throw new Error(`Saved-card PaymentIntent metadata.${key} is missing`)
  return value
}

function requirePositiveInteger(value: string, key: string, max: number) {
  if (!/^[1-9][0-9]*$/.test(value)) {
    throw new Error(`Saved-card PaymentIntent metadata.${key} is invalid`)
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed > max) {
    throw new Error(`Saved-card PaymentIntent metadata.${key} is invalid`)
  }
  return parsed
}

export function parseMobileSavedCardRecoveryMetadata(
  metadata: Record<string, string>,
  processor: "PRIMARY" | "BACKUP"
): MobileSavedCardRecoveryMetadata {
  if (metadata.source !== MOBILE_SAVED_CARD_BOOKING_SOURCE) {
    throw new Error("PaymentIntent is not a mobile saved-card booking")
  }

  const expectedProcessor = processor.toLowerCase()
  if (metadata.currentStripeProcessor !== expectedProcessor) {
    throw new Error("Saved-card PaymentIntent processor metadata does not match the webhook")
  }

  const bookingType = requireMetadataText(metadata, "bookingType")
  if (bookingType !== "single" && bookingType !== "pack") {
    throw new Error("Saved-card PaymentIntent booking type is not recoverable")
  }

  const creditsPurchased = requirePositiveInteger(
    requireMetadataText(metadata, "creditsPurchased"),
    "creditsPurchased",
    1000
  )
  const unitClassPriceMinor = requirePositiveInteger(
    requireMetadataText(metadata, "unitClassPriceMinor"),
    "unitClassPriceMinor",
    Number.MAX_SAFE_INTEGER
  )
  const rawAutoRenew = requireMetadataText(metadata, "autoRenew")
  if (rawAutoRenew !== "true" && rawAutoRenew !== "false") {
    throw new Error("Saved-card PaymentIntent metadata.autoRenew is invalid")
  }

  const rawPackSize = String(metadata.packSize || "").trim()
  const rawExpiryDays = String(metadata.packExpiresAfterDays || "").trim()
  let packExpiresAfterDays: number | null = null

  if (bookingType === "single") {
    if (creditsPurchased !== 1 || rawPackSize || rawAutoRenew !== "false" || rawExpiryDays) {
      throw new Error("Saved-card single-booking metadata is inconsistent")
    }
  } else {
    const packSize = requirePositiveInteger(rawPackSize, "packSize", 1000)
    if (packSize !== creditsPurchased) {
      throw new Error("Saved-card pack size does not match credits purchased")
    }
    if (rawExpiryDays) {
      packExpiresAfterDays = requirePositiveInteger(
        rawExpiryDays,
        "packExpiresAfterDays",
        3650
      )
    }
  }

  return {
    paymentId: requireMetadataText(metadata, "paymentId"),
    bookingId: requireMetadataText(metadata, "bookingId"),
    studioId: requireMetadataText(metadata, "studioId"),
    clientId: requireMetadataText(metadata, "clientId"),
    classSessionId: requireMetadataText(metadata, "classSessionId"),
    classTypeId: requireMetadataText(metadata, "classTypeId"),
    locationId: requireMetadataText(metadata, "locationId"),
    bookingType,
    offerId: requireMetadataText(metadata, "offerId"),
    offerLabel: requireMetadataText(metadata, "offerLabel"),
    creditsPurchased,
    autoRenew: rawAutoRenew === "true",
    packExpiresAfterDays,
    unitClassPriceMinor,
  }
}
