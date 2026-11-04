import { Prisma } from "@prisma/client"
import { db } from "./db"
import { signClassBookingLink } from "./class-booking-link"
import { NOT_CANCELLED_BY_STUDIO } from "./class-capacity"
import { classEventSettingsFromConfig, EVENTS_LOOKAHEAD_DAYS } from "./class-event-settings"
import { sendStudioEmail } from "./email"
import { resolveEmailTheme } from "./email-layout"
import {
  addQrMoney,
  buildQrSignupCodeEmail,
  describePromotionDiscount,
  parseQrAttributionCookie,
  resolveQrAppOpen,
  resolveQrTarget,
  type QrAppScreen,
  type QrCodeDestinationValue,
  type QrMoney,
  type QrScanDevice,
  type QrTargetInput,
} from "./qr-code-logic"
import { specialOfferState } from "./special-offers"
import { loadStudioEmailBranding } from "./studio-email-branding"
import { isStudioFeatureOn } from "./studio-features/store"
import { getAppBaseUrl } from "./studio-links"
import { appLinkBaseUrl, studioQrLinkPath } from "./app-links"
import { paymentAmountMinor } from "./payment-receipts/receipt-format"

// Staff side and scan side of QR codes (Marketing > Offers > QR codes). The pure rules live in
// qr-code-logic.ts. Nothing here touches checkout: a scan only opens the booking page, with the
// studio's own discount code in the link when the code carries one.

export const QR_CODES_SCHEMA_PENDING_MESSAGE = "QR codes need a database update before they can be used. Please contact CURRENT."

const LIVE_BOOKING_STATUSES = ["CONFIRMED", "COMPLETED", "NO_SHOW"] as const

export function isMissingQrCodeTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021") return true
  return error.code === "P2010" && (error.meta as { code?: string } | undefined)?.code === "42P01"
}

/**
 * The link printed in a QR code. It carries the studio ("www.thecurrent.app/reformed/q/k7q2mxp4")
 * so the studio's own phone app can open it when installed (src/lib/app-links.ts). Codes printed
 * before November 2026 hold the short /q/{code} link, which keeps working on the website.
 */
export function qrCodeShortUrl(shortCode: string, subdomain: string) {
  return `${appLinkBaseUrl()}${studioQrLinkPath(subdomain, shortCode)}`
}

/** The studio's address on the platform, for building its QR code links. */
export async function loadQrStudioSubdomain(studioId: string) {
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { subdomain: true } })
  return studio?.subdomain || ""
}

function promotionIsUsable(
  promotion: { active: boolean; startsAt: Date | null; endsAt: Date | null } | null | undefined,
  now: Date
) {
  if (!promotion?.active) return false
  if (promotion.startsAt && promotion.startsAt > now) return false
  if (promotion.endsAt && promotion.endsAt <= now) return false
  return true
}

/** What the staff form can pick from: locations, upcoming events, offers and live discount codes. */
export async function loadQrCodeChoices(studioId: string, now = new Date()) {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      subdomain: true,
      timezone: true,
      locations: { where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } },
    },
  })
  if (!studio) return null

  const until = new Date(now.getTime() + EVENTS_LOOKAHEAD_DAYS * 24 * 60 * 60 * 1000)
  const classTypes = await db.classType.findMany({
    where: { studioId, isActive: true },
    select: { id: true, name: true, bookingFlowConfig: true },
  })
  const eventTypes = classTypes.filter((classType) => classEventSettingsFromConfig(classType.bookingFlowConfig).isEvent)
  const eventSessions = eventTypes.length
    ? await db.classSession.findMany({
        where: {
          studioId,
          classTypeId: { in: eventTypes.map((classType) => classType.id) },
          startTime: { gte: now, lte: until },
          ...NOT_CANCELLED_BY_STUDIO,
        },
        orderBy: { startTime: "asc" },
        take: 200,
        select: { id: true, startTime: true, classTypeId: true, location: { select: { name: true } } },
      })
    : []
  const typeNames = new Map(eventTypes.map((classType) => [classType.id, classType.name]))

  const [offers, promotions] = await Promise.all([
    (await isStudioFeatureOn(studioId, "offers.offerLinks"))
      ? db.specialOffer.findMany({
          where: { studioId },
          orderBy: { createdAt: "desc" },
          select: { id: true, name: true, startsAt: true, endsAt: true, endedAt: true },
        }).catch(() => [])
      : Promise.resolve([]),
    db.promotion.findMany({
      where: { studioId, active: true },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        code: true,
        active: true,
        startsAt: true,
        endsAt: true,
        discountType: true,
        percentOff: true,
        amountOffMinor: true,
        currency: true,
        newClientsOnly: true,
      },
    }),
  ])

  return {
    subdomain: studio.subdomain,
    timeZone: studio.timezone,
    locations: studio.locations,
    events: eventSessions.map((session) => ({
      id: session.id,
      name: typeNames.get(session.classTypeId) || "Event",
      startTime: session.startTime.toISOString(),
      locationName: session.location?.name || null,
    })),
    offers: offers
      .filter((offer) => specialOfferState(offer, now) !== "ENDED")
      .map((offer) => ({ id: offer.id, name: offer.name })),
    promotions: promotions
      .filter((promotion) => promotionIsUsable(promotion, now))
      .map((promotion) => ({
        id: promotion.id,
        name: promotion.name,
        code: promotion.code,
        value: describePromotionDiscount(promotion),
        newClientsOnly: promotion.newClientsOnly,
      })),
  }
}

export function qrFormScope(choices: NonNullable<Awaited<ReturnType<typeof loadQrCodeChoices>>>) {
  return {
    locationIds: choices.locations.map((location) => location.id),
    eventSessionIds: choices.events.map((event) => event.id),
    specialOfferIds: choices.offers.map((offer) => offer.id),
    promotionIds: choices.promotions.map((promotion) => promotion.id),
  }
}

export type QrCodeStats = {
  scans: number
  people: number
  signups: number
  booked: number
  bookings: number
  codeUses: number
  money: QrMoney
}

const emptyStats = (): QrCodeStats => ({ scans: 0, people: 0, signups: 0, booked: 0, bookings: 0, codeUses: 0, money: {} })

/**
 * Figures per code. Sign-ups are new accounts made after scanning; "booked" and money count only
 * what those customers did after signing up, so existing members who scan don't inflate them.
 */
export async function loadQrCodeStats(studioId: string, codes: ReadonlyArray<{ id: string; promotionId: string | null }>) {
  const stats = new Map(codes.map((code) => [code.id, emptyStats()]))
  if (codes.length === 0) return stats
  const ids = codes.map((code) => code.id)

  const [scanCounts, visitorRows, signups] = await Promise.all([
    db.qrCodeScan.groupBy({ by: ["qrCodeId"], where: { studioId, qrCodeId: { in: ids } }, _count: { _all: true } }),
    db.qrCodeScan.groupBy({ by: ["qrCodeId", "visitorId"], where: { studioId, qrCodeId: { in: ids } }, _count: { _all: true } }),
    db.qrCodeSignup.findMany({ where: { studioId, qrCodeId: { in: ids } }, select: { qrCodeId: true, clientId: true, createdAt: true } }),
  ])
  for (const row of scanCounts) stats.get(row.qrCodeId)!.scans = row._count._all
  for (const row of visitorRows) {
    // Scans without the visitor cookie (cookies blocked) can't be told apart, so each counts as a person.
    stats.get(row.qrCodeId)!.people += row.visitorId ? 1 : row._count._all
  }
  for (const signup of signups) stats.get(signup.qrCodeId)!.signups += 1
  if (signups.length === 0) return stats

  const signupByClient = new Map(signups.map((signup) => [signup.clientId, signup]))
  const clientIds = [...signupByClient.keys()]
  const earliest = new Date(Math.min(...signups.map((signup) => signup.createdAt.getTime())))
  const promotionIds = [...new Set(codes.map((code) => code.promotionId).filter((id): id is string => Boolean(id)))]
  const promotionByCode = new Map(codes.map((code) => [code.id, code.promotionId]))

  const [bookings, payments, redemptions] = await Promise.all([
    db.booking.findMany({
      where: {
        studioId,
        clientId: { in: clientIds },
        status: { in: [...LIVE_BOOKING_STATUSES] },
        isPrimarySeat: true,
        createdAt: { gte: earliest },
      },
      select: { clientId: true, createdAt: true },
    }),
    db.payment.findMany({
      where: {
        studioId,
        clientId: { in: clientIds },
        status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] },
        createdAt: { gte: earliest },
      },
      select: {
        clientId: true,
        amount: true,
        amountMinor: true,
        currency: true,
        createdAt: true,
        refunds: { where: { status: "SUCCEEDED" }, select: { amountMinor: true } },
      },
    }),
    promotionIds.length
      ? db.promotionRedemption.findMany({
          where: { studioId, clientId: { in: clientIds }, promotionId: { in: promotionIds }, status: "REDEEMED" },
          select: { clientId: true, promotionId: true },
        })
      : Promise.resolve([]),
  ])

  const bookedClients = new Map<string, Set<string>>()
  for (const booking of bookings) {
    const signup = signupByClient.get(booking.clientId)
    if (!signup || booking.createdAt < signup.createdAt) continue
    const entry = stats.get(signup.qrCodeId)!
    entry.bookings += 1
    const people = bookedClients.get(signup.qrCodeId) || new Set<string>()
    people.add(booking.clientId)
    bookedClients.set(signup.qrCodeId, people)
  }
  for (const [qrCodeId, people] of bookedClients) stats.get(qrCodeId)!.booked = people.size

  for (const payment of payments) {
    const signup = signupByClient.get(payment.clientId)
    if (!signup || payment.createdAt < signup.createdAt) continue
    const refunded = payment.refunds.reduce((sum, refund) => sum + refund.amountMinor, 0)
    addQrMoney(stats.get(signup.qrCodeId)!.money, payment.currency, paymentAmountMinor(payment) - refunded)
  }

  for (const redemption of redemptions) {
    const signup = signupByClient.get(redemption.clientId)
    if (signup && promotionByCode.get(signup.qrCodeId) === redemption.promotionId) stats.get(signup.qrCodeId)!.codeUses += 1
  }
  return stats
}

type QrCodeRow = {
  id: string
  name: string
  shortCode: string
  destination: QrCodeDestinationValue
  locationId: string | null
  classSessionId: string | null
  specialOfferId: string | null
  promotionId: string | null
  emailCodeOnSignup: boolean
  iosAppUrl: string | null
  androidAppUrl: string | null
  pausedAt: Date | null
  createdAt: Date
}

export function presentQrCode(code: QrCodeRow, stats: QrCodeStats | undefined, subdomain: string) {
  return {
    id: code.id,
    name: code.name,
    shortCode: code.shortCode,
    url: qrCodeShortUrl(code.shortCode, subdomain),
    destination: code.destination,
    locationId: code.locationId,
    classSessionId: code.classSessionId,
    specialOfferId: code.specialOfferId,
    promotionId: code.promotionId,
    emailCodeOnSignup: code.emailCodeOnSignup,
    iosAppUrl: code.iosAppUrl,
    androidAppUrl: code.androidAppUrl,
    paused: Boolean(code.pausedAt),
    createdAt: code.createdAt.toISOString(),
    stats: stats || emptyStats(),
  }
}

/** Everything a scan of this code needs to know right now (live event, offer, code, switch). */
async function loadQrTargetInput(
  code: QrCodeRow & { studioId: string; archivedAt: Date | null },
  subdomain: string,
  device: QrScanDevice,
  now: Date
): Promise<QrTargetInput> {
  const stopped = Boolean(code.pausedAt || code.archivedAt) || !(await isStudioFeatureOn(code.studioId, "offers.qrCodes"))
  const [location, session, offer, promotion] = stopped
    ? [null, null, null, null]
    : await Promise.all([
        code.locationId
          ? db.location.findFirst({ where: { id: code.locationId, studioId: code.studioId, isActive: true }, select: { id: true } })
          : null,
        code.classSessionId
          ? db.classSession.findFirst({
              where: { id: code.classSessionId, studioId: code.studioId, startTime: { gt: now }, ...NOT_CANCELLED_BY_STUDIO },
              select: { id: true, startTime: true },
            })
          : null,
        code.specialOfferId
          ? db.specialOffer
              .findFirst({
                where: { id: code.specialOfferId, studioId: code.studioId },
                select: { linkToken: true, startsAt: true, endsAt: true, endedAt: true },
              })
              .catch(() => null)
          : null,
        code.promotionId
          ? db.promotion.findFirst({
              where: { id: code.promotionId, studioId: code.studioId },
              select: { code: true, active: true, startsAt: true, endsAt: true },
            })
          : null,
      ])

  return {
    subdomain,
    destination: code.destination,
    stopped,
    device,
    locationId: location?.id || null,
    event: session
      ? {
          classSessionId: session.id,
          linkCode: signClassBookingLink({ studioId: code.studioId, classSessionId: session.id }),
          startsAt: session.startTime.toISOString(),
        }
      : null,
    offerLinkToken: offer && specialOfferState(offer, now) === "LIVE" ? offer.linkToken : null,
    promotionCode: promotionIsUsable(promotion, now) ? promotion!.code : null,
    iosAppUrl: code.iosAppUrl,
    androidAppUrl: code.androidAppUrl,
    shortCode: code.shortCode,
  }
}

/** Where a scan of this code goes right now (see resolveQrTarget for the fallbacks). */
export async function resolveQrScanTarget(
  code: QrCodeRow & { studioId: string; archivedAt: Date | null },
  subdomain: string,
  device: QrScanDevice,
  now = new Date()
) {
  return resolveQrTarget(await loadQrTargetInput(code, subdomain, device, now))
}

/** What the studio's own app shows when it opened this code's link (see resolveQrAppOpen). */
export async function resolveQrAppOpenForCode(
  code: QrCodeRow & { studioId: string; archivedAt: Date | null },
  subdomain: string,
  device: QrScanDevice,
  app: { subdomain: string; screens: ReadonlySet<QrAppScreen> },
  now = new Date()
) {
  return resolveQrAppOpen(await loadQrTargetInput(code, subdomain, device, now), app)
}

/**
 * Called when a new customer creates an account on the booking page. If they scanned one of this
 * studio's QR codes in the last 30 days, the sign-up is counted for that code and, when the code
 * carries a discount code, the code is emailed to them. Never throws: sign-up must not fail.
 */
export async function recordQrCodeSignup(input: {
  studio: { id: string; name: string; subdomain: string }
  client: { id: string; email: string; firstName: string }
  cookieValue: string | null | undefined
}) {
  try {
    const parsed = parseQrAttributionCookie(input.cookieValue)
    if (!parsed) return null
    if (!(await isStudioFeatureOn(input.studio.id, "offers.qrCodes"))) return null
    const code = await db.qrCode.findFirst({
      where: { shortCode: parsed.shortCode, studioId: input.studio.id, archivedAt: null },
      select: { id: true, promotionId: true, emailCodeOnSignup: true, pausedAt: true },
    })
    if (!code) return null
    const signup = await db.qrCodeSignup
      .create({ data: { qrCodeId: code.id, clientId: input.client.id, studioId: input.studio.id } })
      .catch((error) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null
        throw error
      })
    if (!signup || code.pausedAt || !code.promotionId || !code.emailCodeOnSignup) return signup

    const promotion = await db.promotion.findFirst({
      where: { id: code.promotionId, studioId: input.studio.id },
      select: { code: true, active: true, startsAt: true, endsAt: true, discountType: true, percentOff: true, amountOffMinor: true, currency: true },
    })
    if (!promotionIsUsable(promotion, new Date())) return signup
    const sent = await sendQrSignupCodeEmail({
      studio: input.studio,
      client: input.client,
      code: promotion!.code,
      value: describePromotionDiscount(promotion!),
      signupId: signup.id,
    })
    if (sent) await db.qrCodeSignup.update({ where: { id: signup.id }, data: { codeEmailedAt: new Date() } }).catch(() => null)
    return signup
  } catch (error) {
    if (!isMissingQrCodeTable(error)) console.error("Failed to record QR code sign-up:", error)
    return null
  }
}

async function sendQrSignupCodeEmail(input: {
  studio: { id: string; name: string; subdomain: string }
  client: { id: string; email: string; firstName: string }
  code: string
  value: string
  signupId: string
}) {
  const bookingUrl = new URL(`/${encodeURIComponent(input.studio.subdomain)}/book`, getAppBaseUrl())
  bookingUrl.searchParams.set("promo", input.code)
  const theme = resolveEmailTheme(await loadStudioEmailBranding(input.studio.id))
  const email = buildQrSignupCodeEmail({
    studioName: input.studio.name,
    firstName: input.client.firstName,
    code: input.code,
    value: input.value,
    bookingUrl: bookingUrl.toString(),
    theme,
  })
  const result = await sendStudioEmail(input.studio.id, {
    to: input.client.email,
    subject: email.subject,
    html: email.html,
    text: email.text,
    idempotencyKey: `qr-signup-code-${input.signupId}`,
  })
  if (!result.success) console.error("Failed to email QR sign-up code:", result.error)
  return result.success
}
