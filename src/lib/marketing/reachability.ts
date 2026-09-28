import { normalizeTextNumber, studioUsesUkIrishNumbers } from "../texts/phone-numbers"

export type MarketingChannel = "EMAIL" | "SMS"

type MarketingPhoneCountry = "IE" | "UK" | "US"

const MARKETING_PHONE_CALLING_CODES: Record<MarketingPhoneCountry, string> = {
  IE: "353",
  UK: "44",
  US: "1",
}

const MARKETING_PHONE_NATIONAL_LENGTHS: Record<MarketingPhoneCountry, number> = {
  IE: 9,
  UK: 10,
  US: 10,
}

export type MarketingReachabilityClient = {
  email?: string | null
  phone?: string | null
  isActive?: boolean | null
  marketingEmailOptIn?: boolean | null
  marketingSmsOptIn?: boolean | null
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function normalizeMarketingRecipientAddress(
  channel: MarketingChannel,
  value: string | null | undefined,
  country?: string | null
) {
  const trimmed = value?.trim() || ""
  if (channel === "EMAIL") return trimmed.toLowerCase()

  // UK and Irish mobiles however they were typed, whatever the studio's country (a studio with
  // a location on each side of the border has both). See src/lib/texts/phone-numbers.ts.
  const mobile = normalizeTextNumber(trimmed, { nationalFormats: studioUsesUkIrishNumbers(country) })
  if (mobile.ok) return mobile.e164

  if (!trimmed || !/^[+\d\s().\-/]+$/.test(trimmed)) return ""
  if (trimmed.includes("+") && !trimmed.startsWith("+")) return ""
  if ((trimmed.match(/\+/g) || []).length > 1) return ""

  const digits = trimmed.replace(/\D/g, "")
  if (!digits) return ""

  let internationalDigits: string
  if (trimmed.startsWith("+")) {
    internationalDigits = digits
  } else if (digits.startsWith("00")) {
    internationalDigits = digits.slice(2)
  } else if (country === "US") {
    if (digits.length === 10) internationalDigits = `1${digits}`
    else if (digits.length === 11 && digits.startsWith("1")) internationalDigits = digits
    else return ""
  } else if (country === "UK" || country === "IE") {
    const callingCode = MARKETING_PHONE_CALLING_CODES[country]
    const nationalLength = MARKETING_PHONE_NATIONAL_LENGTHS[country]
    if (
      digits.startsWith(callingCode) &&
      digits.length === callingCode.length + nationalLength
    ) {
      internationalDigits = digits
    } else {
      const nationalDigits = digits.startsWith("0") ? digits.slice(1) : digits
      if (nationalDigits.length !== nationalLength) return ""
      internationalDigits = `${callingCode}${nationalDigits}`
    }
  } else {
    // Without a studio country, only an explicitly international number is safe
    // to canonicalize. Returning an empty string keeps the recipient out of the
    // queue instead of guessing a country and risking delivery to the wrong phone.
    return ""
  }

  // Some people write an international number with the national trunk prefix in
  // brackets (for example +44 (0) 7700...). Remove that one redundant zero for
  // any calling code the platform supports, including foreign clients.
  for (const callingCode of ["353", "44", "1"]) {
    if (internationalDigits.startsWith(`${callingCode}0`)) {
      internationalDigits = `${callingCode}${internationalDigits.slice(callingCode.length + 1)}`
      break
    }
  }

  if (!/^[1-9]\d{7,14}$/.test(internationalDigits)) return ""
  return `+${internationalDigits}`
}

export function canReachMarketingClient(channel: MarketingChannel, client: MarketingReachabilityClient) {
  if (client.isActive === false) return false

  if (channel === "EMAIL") {
    return client.marketingEmailOptIn === true && EMAIL_PATTERN.test(client.email?.trim() || "")
  }

  return client.marketingSmsOptIn === true && Boolean(client.phone?.trim())
}

export function marketingReachabilityWhere(channel: MarketingChannel) {
  if (channel === "EMAIL") {
    return { email: { not: "" }, marketingEmailOptIn: true }
  }

  return { phone: { not: null }, marketingSmsOptIn: true }
}
