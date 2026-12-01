import { randomBytes } from "node:crypto"
import { toMajorCurrencyAmount } from "./currency-minor-units"
import { emailButton, emailHeading, emailMuted, emailNotice, emailParagraph, type ResolvedEmailTheme } from "./email-layout"

// QR codes for leaflets, posters and events (Marketing > Offers > QR codes). The printed code holds a
// short link (/q/{shortCode}); this file decides where a scan goes and how scans and sign-ups are
// remembered. No database access here, so the rules can be tested on their own.

export const QR_CODE_DESTINATIONS = ["BOOKING_PAGE", "EVENT", "SPECIAL_OFFER", "APP_DOWNLOAD"] as const
export type QrCodeDestinationValue = (typeof QR_CODE_DESTINATIONS)[number]

// Letters and digits that can't be mistaken for each other when someone types the link by hand.
const SHORT_CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz"
const SHORT_CODE_PATTERN = /^[2-9a-hjkmnp-z]{8}$/
const VISITOR_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/

export const QR_NAME_MAX_LENGTH = 80
/** A sign-up counts for a QR code if the account is made within this many days of the scan. */
export const QR_ATTRIBUTION_DAYS = 30
export const QR_VISITOR_COOKIE = "cqr_vid"
export const QR_VISITOR_COOKIE_DAYS = 365

// Phones and chat apps fetch a link to draw a preview; those fetches are not people scanning.
const LINK_PREVIEW_AGENTS = /facebookexternalhit|facebot|instagram.*bot|whatsapp|twitterbot|slackbot|discordbot|linkedinbot|telegrambot|googlebot|bingbot|bot\b|crawler|spider|preview/i

export function createQrShortCode(bytes: (size: number) => Buffer = randomBytes) {
  const raw = bytes(8)
  let code = ""
  for (let index = 0; index < 8; index += 1) code += SHORT_CODE_ALPHABET[raw[index] % SHORT_CODE_ALPHABET.length]
  return code
}

export function normalizeQrShortCode(value: unknown) {
  if (typeof value !== "string") return null
  const code = value.trim().toLowerCase()
  return SHORT_CODE_PATTERN.test(code) ? code : null
}

export function newQrVisitorId() {
  return randomBytes(16).toString("base64url")
}

export function normalizeQrVisitorId(value: unknown) {
  if (typeof value !== "string") return null
  return VISITOR_ID_PATTERN.test(value) ? value : null
}

/** The cookie that remembers which QR code someone scanned, until they sign up (one per studio). */
export function qrAttributionCookieName(studioId: string) {
  return `cqr_${studioId.replace(/[^A-Za-z0-9_]/g, "")}`
}

export function isLinkPreviewAgent(userAgent: string | null | undefined) {
  return LINK_PREVIEW_AGENTS.test(userAgent || "")
}

export type QrScanDevice = "ios" | "android" | "other"

export function qrScanDevice(userAgent: string | null | undefined): QrScanDevice {
  const agent = userAgent || ""
  if (/iPhone|iPad|iPod/i.test(agent)) return "ios"
  if (/Android/i.test(agent)) return "android"
  return "other"
}

// "Download our app" codes may only send people to the real app stores.
const APP_STORE_HOSTS = { ios: ["apps.apple.com", "itunes.apple.com"], android: ["play.google.com"] } as const

export function cleanAppStoreUrl(value: unknown, platform: "ios" | "android") {
  if (typeof value !== "string" || !value.trim()) return null
  try {
    const url = new URL(value.trim())
    if (url.protocol !== "https:") return null
    if (!(APP_STORE_HOSTS[platform] as readonly string[]).includes(url.hostname.toLowerCase())) return null
    return url.toString()
  } catch {
    return null
  }
}

export type QrTargetInput = {
  subdomain: string
  destination: QrCodeDestinationValue
  /** Paused or deleted codes still open the studio's booking page, without the discount. */
  stopped: boolean
  device: QrScanDevice
  /** An active location of the studio, else null. */
  locationId: string | null
  /** The event's class, only while it is still ahead, with its signed booking link code. */
  event: { classSessionId: string; linkCode: string | null; startsAt?: string | null } | null
  /** The special offer's link token, only while the offer is live. */
  offerLinkToken: string | null
  /** The discount code, only while it is active and inside its dates. */
  promotionCode: string | null
  iosAppUrl: string | null
  androidAppUrl: string | null
  shortCode: string
}

function bookingPath(subdomain: string, params: Record<string, string | null | undefined>) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value)
  const text = query.toString()
  return `/${encodeURIComponent(subdomain)}/book${text ? `?${text}` : ""}`
}

/**
 * Where one scan goes: a path on the app (starting with "/") or, for app downloads, an app store
 * address. Every stopped, expired or broken choice falls back to the booking page, so a printed
 * code always opens something.
 */
export function resolveQrTarget(input: QrTargetInput) {
  const tracking = { utm_source: "qr", utm_medium: "print", utm_campaign: input.shortCode }
  if (input.stopped) return bookingPath(input.subdomain, tracking)

  if (input.destination === "APP_DOWNLOAD") {
    if (input.device === "ios" && input.iosAppUrl) return input.iosAppUrl
    if (input.device === "android" && input.androidAppUrl) return input.androidAppUrl
    return bookingPath(input.subdomain, tracking)
  }

  if (input.destination === "SPECIAL_OFFER") {
    // Offer links don't take discount codes, so none is added here.
    return bookingPath(input.subdomain, { offer: input.offerLinkToken, ...tracking })
  }

  if (input.destination === "EVENT" && input.event) {
    return bookingPath(input.subdomain, {
      classSessionId: input.event.classSessionId,
      link: input.event.linkCode,
      promo: input.promotionCode,
      ...tracking,
    })
  }

  return bookingPath(input.subdomain, {
    location: input.destination === "BOOKING_PAGE" ? input.locationId : null,
    promo: input.promotionCode,
    ...tracking,
  })
}

/**
 * What the studio's phone app can show itself when it opens a QR code link. "offer" (a special
 * offer screen) and "discount" (the Shop with a discount code) are asked for only by apps from
 * December 2026 on, and only while the studio's new member look is on (src/app/api/mobile/qr).
 */
export const QR_APP_SCREENS = ["class", "schedule", "offer", "discount"] as const
export type QrAppScreen = (typeof QR_APP_SCREENS)[number]

export type QrAppOpen =
  | { open: "class"; classSessionId: string; startsAt: string | null }
  | { open: "schedule"; locationId: string | null }
  | { open: "offer"; offerToken: string }
  | { open: "discount"; promotionCode: string; locationId: string | null }
  | { open: "web" }

export function parseQrAppScreens(value: unknown): Set<QrAppScreen> {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : []
  return new Set(list.map((item) => String(item).trim()).filter((item): item is QrAppScreen => (QR_APP_SCREENS as readonly string[]).includes(item)))
}

/**
 * Where a scan goes when the studio's own app opened the link. The apps can show one class and
 * the timetable, and newer apps a special offer and the Shop with a discount code. Everything else
 * (an app that doesn't list the screen, an event with a code, another studio's code) opens the web
 * page inside the app, exactly as a scan without the app would, so no price or code is lost.
 */
export function resolveQrAppOpen(
  input: QrTargetInput,
  app: { subdomain: string; screens: ReadonlySet<QrAppScreen> }
): QrAppOpen {
  const web = { open: "web" } as const
  if (input.subdomain.toLowerCase() !== app.subdomain.trim().toLowerCase()) return web
  const schedule = (locationId: string | null): QrAppOpen => (app.screens.has("schedule") ? { open: "schedule", locationId } : web)

  // Paused codes open the plain booking page, and "download our app" codes have done their job.
  if (input.stopped || input.destination === "APP_DOWNLOAD") return schedule(null)

  if (input.destination === "SPECIAL_OFFER") {
    if (!input.offerLinkToken) return schedule(null)
    return app.screens.has("offer") ? { open: "offer", offerToken: input.offerLinkToken } : web
  }

  // A live event with a code keeps the web page (the apps book a class without codes). Any other
  // code opens the Shop with the code when the app can, else the web booking page.
  if (input.promotionCode) {
    if (input.destination === "EVENT" && input.event) return web
    return app.screens.has("discount")
      ? {
          open: "discount",
          promotionCode: input.promotionCode,
          locationId: input.destination === "BOOKING_PAGE" ? input.locationId : null,
        }
      : web
  }

  if (input.destination === "EVENT" && input.event) {
    return app.screens.has("class")
      ? { open: "class", classSessionId: input.event.classSessionId, startsAt: input.event.startsAt || null }
      : web
  }

  return schedule(input.destination === "BOOKING_PAGE" ? input.locationId : null)
}

export type QrCodeFormInput = {
  name: string
  destination: QrCodeDestinationValue
  locationId: string | null
  classSessionId: string | null
  specialOfferId: string | null
  promotionId: string | null
  emailCodeOnSignup: boolean
  iosAppUrl: string | null
  androidAppUrl: string | null
}

export class QrCodeInputError extends Error {
  constructor(message: string) {
    super(message)
  }
}

function optionalId(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

/**
 * The staff form, checked against what belongs to the studio. Fields that don't apply to the
 * chosen destination are cleared, so a code never carries a leftover discount or event.
 */
export function parseQrCodeForm(
  body: Record<string, unknown>,
  scope: {
    locationIds: readonly string[]
    eventSessionIds: readonly string[]
    specialOfferIds: readonly string[]
    promotionIds: readonly string[]
  }
): QrCodeFormInput {
  const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : ""
  if (!name) throw new QrCodeInputError("Give the QR code a name, for example \"Leaflets: cafés in town\".")
  if (name.length > QR_NAME_MAX_LENGTH) throw new QrCodeInputError(`Keep the name to ${QR_NAME_MAX_LENGTH} characters.`)

  const destination = QR_CODE_DESTINATIONS.find((value) => value === body.destination)
  if (!destination) throw new QrCodeInputError("Choose where the QR code goes.")

  let locationId = optionalId(body.locationId)
  let classSessionId = optionalId(body.classSessionId)
  let specialOfferId = optionalId(body.specialOfferId)
  let promotionId = optionalId(body.promotionId)
  let iosAppUrl: string | null = null
  let androidAppUrl: string | null = null

  if (destination !== "BOOKING_PAGE") locationId = null
  if (destination !== "EVENT") classSessionId = null
  if (destination !== "SPECIAL_OFFER") specialOfferId = null
  if (destination === "SPECIAL_OFFER" || destination === "APP_DOWNLOAD") promotionId = null

  if (locationId && !scope.locationIds.includes(locationId)) throw new QrCodeInputError("Choose one of your locations.")
  if (destination === "EVENT") {
    if (!classSessionId) throw new QrCodeInputError("Choose the event.")
    if (!scope.eventSessionIds.includes(classSessionId)) throw new QrCodeInputError("Choose one of your upcoming events.")
  }
  if (destination === "SPECIAL_OFFER") {
    if (!specialOfferId) throw new QrCodeInputError("Choose the special offer.")
    if (!scope.specialOfferIds.includes(specialOfferId)) throw new QrCodeInputError("Choose one of your special offers.")
  }
  if (promotionId && !scope.promotionIds.includes(promotionId)) throw new QrCodeInputError("Choose one of your active discount codes.")
  if (destination === "APP_DOWNLOAD") {
    iosAppUrl = cleanAppStoreUrl(body.iosAppUrl, "ios")
    androidAppUrl = cleanAppStoreUrl(body.androidAppUrl, "android")
    if (typeof body.iosAppUrl === "string" && body.iosAppUrl.trim() && !iosAppUrl) {
      throw new QrCodeInputError("The iPhone link must be an App Store address (https://apps.apple.com/...).")
    }
    if (typeof body.androidAppUrl === "string" && body.androidAppUrl.trim() && !androidAppUrl) {
      throw new QrCodeInputError("The Android link must be a Google Play address (https://play.google.com/...).")
    }
    if (!iosAppUrl && !androidAppUrl) throw new QrCodeInputError("Paste the App Store link, the Google Play link, or both.")
  }

  return {
    name,
    destination,
    locationId,
    classSessionId,
    specialOfferId,
    promotionId,
    emailCodeOnSignup: promotionId ? body.emailCodeOnSignup !== false : false,
    iosAppUrl,
    androidAppUrl,
  }
}

/** File name for a download, from the code's name: "Leaflets: cafés" -> "qr-leaflets-cafes". */
export function qrDownloadFileName(name: string, extension: "png" | "svg") {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
  return `qr-${slug || "code"}.${extension}`
}

export type QrMoney = Record<string, number>

/** Net money in minor units per currency, from paid payments minus completed refunds. */
export function addQrMoney(total: QrMoney, currency: string, amountMinor: number) {
  const key = currency.toLowerCase()
  if (!Number.isFinite(amountMinor) || amountMinor <= 0) return total
  total[key] = (total[key] || 0) + Math.round(amountMinor)
  return total
}

export function describePromotionDiscount(promotion: {
  discountType: string
  percentOff: number | null
  amountOffMinor: number | null
  currency: string | null
}) {
  if (promotion.discountType === "PERCENT_OFF") {
    const percent = Number(promotion.percentOff || 0)
    return percent >= 100 ? "a free class" : `${Number.isInteger(percent) ? percent : percent.toFixed(1)}% off`
  }
  const currency = (promotion.currency || "eur").toUpperCase()
  const amount = toMajorCurrencyAmount(Number(promotion.amountOffMinor || 0), currency)
  return `${new Intl.NumberFormat("en-IE", { style: "currency", currency }).format(amount)} off`
}

/** The value kept in the studio's QR cookie: "<shortCode>.<scan time in seconds>". */
export function qrAttributionCookieValue(shortCode: string, scannedAt = new Date()) {
  return `${shortCode}.${Math.floor(scannedAt.getTime() / 1000)}`
}

export function parseQrAttributionCookie(value: string | null | undefined, now = new Date()) {
  if (!value) return null
  const [rawCode, rawSeconds] = value.split(".")
  const shortCode = normalizeQrShortCode(rawCode)
  const seconds = Number(rawSeconds)
  if (!shortCode || !Number.isSafeInteger(seconds)) return null
  const scannedAt = new Date(seconds * 1000)
  const ageMs = now.getTime() - scannedAt.getTime()
  if (ageMs < -5 * 60 * 1000 || ageMs > QR_ATTRIBUTION_DAYS * 24 * 60 * 60 * 1000) return null
  return { shortCode, scannedAt }
}

export function buildQrSignupCodeEmail(input: {
  studioName: string
  firstName: string
  code: string
  value: string
  bookingUrl: string
  theme: ResolvedEmailTheme
}) {
  const subject = `Your code for ${input.value} at ${input.studioName}`
  const html = [
    emailHeading(`Here's ${input.value}`, input.theme),
    emailParagraph(`Hi ${input.firstName},`, input.theme),
    emailParagraph(`Thanks for joining ${input.studioName}. Use this code when you book to get ${input.value}:`, input.theme),
    emailNotice(input.code, input.theme, "success"),
    emailButton("Book a class", input.bookingUrl, input.theme),
    emailMuted("If the code is already filled in on the booking page, you don't need to type it.", input.theme),
  ].join("")
  const text = `Hi ${input.firstName},\n\nThanks for joining ${input.studioName}. Use this code when you book to get ${input.value}: ${input.code}\n\nBook a class: ${input.bookingUrl}`
  return { subject, html, text }
}
