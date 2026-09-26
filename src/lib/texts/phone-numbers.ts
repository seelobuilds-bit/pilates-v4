// Phone numbers for studio texts. Studios are in the UK and Ireland, and customers type their
// numbers every way imaginable (087 123 4567, +44 07700 900123, 0044 7700...), so every number
// is tidied into one +44 7... or +353 8... form before a text goes out. Anything else (landlines,
// part-numbers, numbers from other countries) is skipped and counted, never guessed at.

export type TextNumberCountry = "UK" | "IE"

export type TextNumberSkipReason = "no_number" | "not_a_number" | "not_a_mobile" | "other_country"

export type TextNumberResult =
  | { ok: true; e164: string; country: TextNumberCountry }
  | { ok: false; reason: TextNumberSkipReason }

const UK_MOBILE = /^447[1-9]\d{8}$/
const IE_MOBILE = /^3538[3-9]\d{7}$/

/** Numbers without a country code are only read as UK or Irish for a UK or Irish studio. */
export function studioUsesUkIrishNumbers(country: string | null | undefined) {
  return country === "UK" || country === "IE"
}

export function normalizeTextNumber(
  raw: string | null | undefined,
  options: { nationalFormats?: boolean } = {}
): TextNumberResult {
  const nationalFormats = options.nationalFormats ?? true
  const trimmed = raw?.trim() || ""
  if (!trimmed) return { ok: false, reason: "no_number" }
  if (!/^[+\d\s().\-/]+$/.test(trimmed)) return { ok: false, reason: "not_a_number" }
  if ((trimmed.match(/\+/g) || []).length > 1 || (trimmed.includes("+") && !trimmed.startsWith("+"))) {
    return { ok: false, reason: "not_a_number" }
  }

  const digits = trimmed.replace(/\D/g, "")
  if (!digits) return { ok: false, reason: "not_a_number" }

  let international: string
  if (trimmed.startsWith("+")) international = digits
  else if (digits.startsWith("00")) international = digits.slice(2)
  else if (!nationalFormats) return { ok: false, reason: "other_country" }
  else if (/^447\d{9}$/.test(digits) || /^3538\d{8}$/.test(digits)) international = digits // missing its +
  else if (/^07\d{9}$/.test(digits)) international = `44${digits.slice(1)}` // UK mobile, 11 digits
  else if (/^08\d{8}$/.test(digits)) international = `353${digits.slice(1)}` // Irish mobile, 10 digits
  else if (/^7\d{9}$/.test(digits)) international = `44${digits}` // UK mobile without its 0
  else if (/^8[3-9]\d{7}$/.test(digits)) international = `353${digits}` // Irish mobile without its 0
  else return { ok: false, reason: "not_a_mobile" }

  // "+44 (0)7700..." and "+353 087..." keep the national 0 after the country code.
  if (international.startsWith("440")) international = `44${international.slice(3)}`
  else if (international.startsWith("3530")) international = `353${international.slice(4)}`

  if (UK_MOBILE.test(international)) return { ok: true, e164: `+${international}`, country: "UK" }
  if (IE_MOBILE.test(international)) return { ok: true, e164: `+${international}`, country: "IE" }
  if (international.startsWith("44") || international.startsWith("353")) return { ok: false, reason: "not_a_mobile" }
  return { ok: false, reason: "other_country" }
}

/** The digits after the country code, used to find a customer from an incoming text. */
export function nationalMobileDigits(e164: string) {
  if (e164.startsWith("+44")) return e164.slice(3)
  if (e164.startsWith("+353")) return e164.slice(4)
  return e164.replace(/\D/g, "")
}

/** "+447700900123" -> "07700 •••123". Safe for screens and logs. */
export function maskTextNumber(value: string | null | undefined) {
  const parsed = normalizeTextNumber(value)
  if (!parsed.ok) {
    const digits = (value || "").replace(/\D/g, "")
    return digits.length > 3 ? `•••${digits.slice(-3)}` : "•••"
  }
  const national = `0${nationalMobileDigits(parsed.e164)}`
  return `${national.slice(0, parsed.country === "UK" ? 5 : 3)} •••${national.slice(-3)}`
}

/** "+447700900100" -> "+44 7700 900100", "+353871234567" -> "+353 87 123 4567"; other values as given. */
export function formatTextSender(value: string | null | undefined) {
  const text = value?.trim() || ""
  const uk = /^\+44(7\d{3})(\d{6})$/.exec(text)
  if (uk) return `+44 ${uk[1]} ${uk[2]}`
  const ie = /^\+353(8\d)(\d{3})(\d{4})$/.exec(text)
  if (ie) return `+353 ${ie[1]} ${ie[2]} ${ie[3]}`
  return text
}

export type TextSender =
  | { ok: true; kind: "number"; value: string }
  | { ok: true; kind: "name"; value: string }
  | { ok: false; error: string }

const SENDER_NAME = /^[A-Za-z0-9 ]{1,11}$/

/**
 * A studio's sender: either a phone number in its Twilio account, or a name of up to 11 letters,
 * digits and spaces (Twilio's rule for sender names). A name must contain at least one letter.
 */
export function parseTextSender(raw: string | null | undefined): TextSender {
  const value = raw?.trim() || ""
  if (!value) return { ok: false, error: "Enter the sender: a Twilio phone number or a name of up to 11 letters." }

  if (/^[+\d\s().\-]+$/.test(value)) {
    const mobile = normalizeTextNumber(value)
    if (mobile.ok) return { ok: true, kind: "number", value: mobile.e164 }
    const digits = value.replace(/\D/g, "")
    if (value.startsWith("+") && /^[1-9]\d{7,14}$/.test(digits)) return { ok: true, kind: "number", value: `+${digits}` }
    return { ok: false, error: "That number doesn't look right. Use the full number from Twilio, for example +44 7700 900123." }
  }

  if (!SENDER_NAME.test(value) || !/[A-Za-z]/.test(value) || value !== value.replace(/\s{2,}/g, " ")) {
    return { ok: false, error: "A sender name can have up to 11 letters, numbers and spaces, and needs at least one letter." }
  }
  return { ok: true, kind: "name", value }
}

export function describeTextNumberSkip(reason: TextNumberSkipReason) {
  if (reason === "no_number") return "No phone number"
  if (reason === "not_a_number") return "Phone number has letters or symbols in it"
  if (reason === "not_a_mobile") return "Landline or incomplete number"
  return "Number from another country"
}
