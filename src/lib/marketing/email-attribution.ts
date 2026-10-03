// "Booked from this email": the one rule every email result uses (the Reports marketing tab, the
// campaign list's "X of Y booked" and "Sales after this email").
//
// Bookings carry no note of where they came from, so a booking counts as from an email when the
// person it was sent to either
// - used the offer link or discount code in that email (after it reached them), or
// - clicked a link in that email and booked within EMAIL_ATTRIBUTION_DAYS of the click.
// Opt-out clicks and email security scanners (which open every link in a message within seconds)
// are not clicks. Opening an email is not enough: mail apps open emails by themselves.
//
// The rules are pure; the loaders import the database lazily so the ts-node logic tests can load
// this file without one (same as campaign-conversions.ts).

export const EMAIL_ATTRIBUTION_DAYS = 7
// Clicks on two different links of the same message this close together are a scanner, not a person.
export const SCANNER_CLICK_GAP_MS = 5000

const DAY_MS = 24 * 60 * 60 * 1000
const LIVE_BOOKING_STATUSES = ["CONFIRMED", "COMPLETED", "NO_SHOW"] as const
const CLIENT_ID_CHUNK_SIZE = 5000

/** "campaign:<id>" or "automation:<id>" (the same keys as "Sales after this email"). */
export function emailKeyOf(message: { campaignId?: string | null; automationId?: string | null }) {
  if (message.campaignId) return `campaign:${message.campaignId}`
  if (message.automationId) return `automation:${message.automationId}`
  return null
}

function pairKey(emailKey: string, clientId: string) {
  return `${emailKey}|${clientId}`
}

export type EmailCopy = { emailKey: string; clientId: string; sentAt: Date }

export type EmailClick = { emailKey: string; clientId: string; messageId: string; link: string; clickedAt: Date }

/** A use of the email's own offer or code, with the live bookings made with it. */
export type EmailOfferUse = {
  emailKey: string
  clientId: string
  createdAt: Date
  paymentId: string | null
  bookingIds: string[]
}

export type EmailBooking = { id: string; clientId: string; createdAt: Date }

export type BookedFromEmail = { bookingIds: Set<string>; clientIds: Set<string> }

export function isOptOutLink(link: string) {
  return /\/api\/marketing\/opt-out(?:$|[/?#])|unsubscribe/i.test(link)
}

/** Clicks a person made: opt-out links and scanner bursts are left out. */
export function realEmailClicks<T extends EmailClick>(clicks: readonly T[]): T[] {
  const byMessage = new Map<string, T[]>()
  for (const click of clicks) {
    const list = byMessage.get(click.messageId) || []
    list.push(click)
    byMessage.set(click.messageId, list)
  }
  const real: T[] = []
  for (const list of byMessage.values()) {
    for (const click of list) {
      if (isOptOutLink(click.link)) continue
      const scanned = list.some(
        (other) =>
          other !== click &&
          other.link !== click.link &&
          Math.abs(other.clickedAt.getTime() - click.clickedAt.getTime()) < SCANNER_CLICK_GAP_MS
      )
      if (!scanned) real.push(click)
    }
  }
  return real
}

/** First send of each email to each person. */
export function firstSentAtByEmailClient(copies: readonly EmailCopy[]) {
  const firstSentAt = new Map<string, number>()
  for (const copy of copies) {
    const key = pairKey(copy.emailKey, copy.clientId)
    const sentAt = copy.sentAt.getTime()
    const current = firstSentAt.get(key)
    if (current === undefined || sentAt < current) firstSentAt.set(key, sentAt)
  }
  return firstSentAt
}

/** Uses of an email's offer or code that count for it: by someone it was sent to, after it reached them. */
export function offerUsesFromEmails<T extends Omit<EmailOfferUse, "bookingIds">>(
  copies: readonly EmailCopy[],
  uses: readonly T[]
): T[] {
  const firstSentAt = firstSentAtByEmailClient(copies)
  return uses.filter((use) => {
    const sentAt = firstSentAt.get(pairKey(use.emailKey, use.clientId))
    return sentAt !== undefined && use.createdAt.getTime() >= sentAt
  })
}

/** Per email: the bookings made from it, and the people who made them. */
export function bookingsFromEmails(input: {
  copies: readonly EmailCopy[]
  clicks: readonly EmailClick[]
  offerUses: readonly EmailOfferUse[]
  bookings: readonly EmailBooking[]
  windowDays?: number
}) {
  const windowMs = (input.windowDays ?? EMAIL_ATTRIBUTION_DAYS) * DAY_MS
  const firstSentAt = firstSentAtByEmailClient(input.copies)
  const result = new Map<string, BookedFromEmail>()
  const add = (emailKey: string, clientId: string, bookingId: string) => {
    const entry = result.get(emailKey) || { bookingIds: new Set<string>(), clientIds: new Set<string>() }
    entry.bookingIds.add(bookingId)
    entry.clientIds.add(clientId)
    result.set(emailKey, entry)
  }

  for (const use of offerUsesFromEmails(input.copies, input.offerUses)) {
    for (const bookingId of use.bookingIds) add(use.emailKey, use.clientId, bookingId)
  }

  const clickTimes = new Map<string, number[]>()
  for (const click of realEmailClicks(input.clicks)) {
    const key = pairKey(click.emailKey, click.clientId)
    const sentAt = firstSentAt.get(key)
    if (sentAt === undefined || click.clickedAt.getTime() < sentAt) continue
    const times = clickTimes.get(key) || []
    times.push(click.clickedAt.getTime())
    clickTimes.set(key, times)
  }
  const clickedEmailsByClient = new Map<string, string[]>()
  for (const key of clickTimes.keys()) {
    const [emailKey, clientId] = key.split("|")
    const list = clickedEmailsByClient.get(clientId) || []
    list.push(emailKey)
    clickedEmailsByClient.set(clientId, list)
  }
  for (const booking of input.bookings) {
    const bookedAt = booking.createdAt.getTime()
    for (const emailKey of clickedEmailsByClient.get(booking.clientId) || []) {
      const times = clickTimes.get(pairKey(emailKey, booking.clientId)) || []
      if (times.some((clickedAt) => clickedAt <= bookedAt && bookedAt < clickedAt + windowMs)) {
        add(emailKey, booking.clientId, booking.id)
      }
    }
  }
  return result
}

// ---------------------------------------------------------------------------------------------
// Loaders

const PROMO_LINK_PATTERN = /[?&](?:amp;)?promo=([A-Za-z0-9_-]{2,64})/g

/** Discount codes put in an email as booking links (…/book?promo=CODE). */
export function extractPromoLinkCodes(...contents: Array<string | null | undefined>) {
  const codes = new Set<string>()
  for (const content of contents) {
    if (!content) continue
    for (const match of content.matchAll(PROMO_LINK_PATTERN)) codes.add(match[1].toUpperCase())
  }
  return Array.from(codes)
}

function chunk<T>(values: readonly T[], size: number) {
  const chunks: T[][] = []
  for (let index = 0; index < values.length; index += size) chunks.push(values.slice(index, index + size))
  return chunks
}

function idsOf(emailKeys: Iterable<string>, kind: "campaign" | "automation") {
  const prefix = `${kind}:`
  return Array.from(new Set(Array.from(emailKeys).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))))
}

/** Real clicks by these people (default everyone) on these emails (default any campaign or automation), up to `until`. */
export async function loadRealEmailClicks(input: {
  studioId: string
  emailKeys?: Iterable<string>
  clientIds?: Iterable<string>
  from: Date
  until: Date
}): Promise<EmailClick[]> {
  const { db } = await import("@/lib/db")
  const emailKeys = input.emailKeys ? Array.from(input.emailKeys) : null
  const campaignIds = emailKeys ? idsOf(emailKeys, "campaign") : []
  const automationIds = emailKeys ? idsOf(emailKeys, "automation") : []
  if (emailKeys && campaignIds.length === 0 && automationIds.length === 0) return []
  const emailFilter = emailKeys
    ? [
        ...(campaignIds.length ? [{ campaignId: { in: campaignIds } }] : []),
        ...(automationIds.length ? [{ automationId: { in: automationIds } }] : []),
      ]
    : [{ campaignId: { not: null } }, { automationId: { not: null } }]
  const clientChunks = input.clientIds ? chunk(Array.from(new Set(input.clientIds)), CLIENT_ID_CHUNK_SIZE) : [null]

  const clicks: EmailClick[] = []
  try {
    for (const ids of clientChunks) {
      if (ids && ids.length === 0) continue
      const rows = await db.emailLinkClick.findMany({
        where: {
          studioId: input.studioId,
          clientId: ids ? { in: ids } : { not: null },
          clickedAt: { gte: input.from, lt: input.until },
          OR: emailFilter,
        },
        select: { campaignId: true, automationId: true, clientId: true, messageId: true, link: true, clickedAt: true },
      })
      for (const row of rows) {
        const emailKey = emailKeyOf(row)
        if (!emailKey || !row.clientId) continue
        clicks.push({ emailKey, clientId: row.clientId, messageId: row.messageId, link: row.link, clickedAt: row.clickedAt })
      }
    }
  } catch (error) {
    console.warn("[Marketing] Email clicks unavailable:", error instanceof Error ? error.message : error)
    return []
  }
  return realEmailClicks(clicks)
}

/**
 * Uses of each email's offer link or discount code by the people it was sent to, after it reached
 * them, with the live bookings made with each purchase: the class booked at checkout, classes booked
 * later with its credits, and the class a free-class code was used on.
 */
export async function loadEmailOfferUses(input: {
  studioId: string
  copies: readonly EmailCopy[]
  until: Date
}): Promise<EmailOfferUse[]> {
  const [{ db }, { extractSpecialOfferLinkTokens, isMissingSpecialOfferTable }, { freeClassPromotionBookingIds }] =
    await Promise.all([import("@/lib/db"), import("@/lib/special-offers"), import("@/lib/promotions")])
  const { studioId, until } = input
  const emailKeys = new Set(input.copies.map((copy) => copy.emailKey))
  const campaignIds = idsOf(emailKeys, "campaign")
  const automationIds = idsOf(emailKeys, "automation")
  if (campaignIds.length === 0 && automationIds.length === 0) return []

  const [campaigns, automations] = await Promise.all([
    campaignIds.length
      ? db.campaign.findMany({
          where: { studioId, id: { in: campaignIds } },
          select: { id: true, body: true, htmlBody: true, variantBBody: true, variantBHtmlBody: true, promotionId: true },
        })
      : Promise.resolve([]),
    automationIds.length
      ? db.automation.findMany({
          where: { studioId, id: { in: automationIds } },
          select: { id: true, body: true, htmlBody: true, steps: { select: { body: true, htmlBody: true, variantB: true } } },
        })
      : Promise.resolve([]),
  ])
  // An A/B test's version B, and every step of an automation, can carry its own offer link or code.
  const joined = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join("\n") || null
  const variantText = (value: unknown) => {
    const variant = value && typeof value === "object" ? (value as { body?: unknown; htmlBody?: unknown }) : null
    return joined(typeof variant?.body === "string" ? variant.body : null, typeof variant?.htmlBody === "string" ? variant.htmlBody : null)
  }
  const contents = [
    ...campaigns.map((campaign) => ({
      emailKey: `campaign:${campaign.id}`,
      body: campaign.body,
      htmlBody: joined(campaign.htmlBody, campaign.variantBBody, campaign.variantBHtmlBody),
      promotionId: campaign.promotionId,
    })),
    ...automations.map((automation) => ({
      emailKey: `automation:${automation.id}`,
      body: automation.body,
      htmlBody: joined(automation.htmlBody, ...automation.steps.flatMap((step) => [step.body, step.htmlBody, variantText(step.variantB)])),
      promotionId: null,
    })),
  ]
  const tokensByEmail = new Map(contents.map((email) => [email.emailKey, extractSpecialOfferLinkTokens(email.body, email.htmlBody)]))
  const codesByEmail = new Map(contents.map((email) => [email.emailKey, extractPromoLinkCodes(email.body, email.htmlBody)]))
  const tokens = Array.from(new Set(Array.from(tokensByEmail.values()).flat()))
  const codes = Array.from(new Set(Array.from(codesByEmail.values()).flat()))
  const promotionIds = Array.from(new Set(contents.map((email) => email.promotionId).filter((id): id is string => Boolean(id))))
  if (tokens.length === 0 && codes.length === 0 && promotionIds.length === 0) return []

  let offers: Array<{ id: string; linkToken: string }> = []
  let offerRedemptions: Array<{ offerId: string; clientId: string; createdAt: Date; paymentId: string | null }> = []
  if (tokens.length) {
    try {
      offers = await db.specialOffer.findMany({ where: { studioId, linkToken: { in: tokens } }, select: { id: true, linkToken: true } })
      offerRedemptions = offers.length
        ? await db.specialOfferRedemption.findMany({
            where: { studioId, offerId: { in: offers.map((offer) => offer.id) }, status: "REDEEMED", createdAt: { lt: until } },
            select: { offerId: true, clientId: true, createdAt: true, paymentId: true },
          })
        : []
    } catch (error) {
      if (!isMissingSpecialOfferTable(error)) throw error
    }
  }
  const promotions =
    codes.length || promotionIds.length
      ? await db.promotion.findMany({
          where: { studioId, OR: [{ id: { in: promotionIds } }, { normalizedCode: { in: codes } }] },
          select: { id: true, normalizedCode: true },
        })
      : []
  const codeRedemptions = promotions.length
    ? await db.promotionRedemption.findMany({
        where: { studioId, promotionId: { in: promotions.map((promotion) => promotion.id) }, status: "REDEEMED", createdAt: { lt: until } },
        select: { promotionId: true, clientId: true, createdAt: true, paymentId: true, metadata: true },
      })
    : []

  // Which emails carry each offer or code.
  const offerIdByToken = new Map(offers.map((offer) => [offer.linkToken, offer.id]))
  const promotionIdByCode = new Map(promotions.map((promotion) => [promotion.normalizedCode, promotion.id]))
  const emailsBySource = new Map<string, string[]>()
  const carry = (source: string, emailKey: string) => emailsBySource.set(source, [...(emailsBySource.get(source) || []), emailKey])
  for (const email of contents) {
    const sources = new Set<string>()
    for (const token of tokensByEmail.get(email.emailKey) || []) {
      const offerId = offerIdByToken.get(token)
      if (offerId) sources.add(`offer:${offerId}`)
    }
    for (const code of codesByEmail.get(email.emailKey) || []) {
      const promotionId = promotionIdByCode.get(code)
      if (promotionId) sources.add(`code:${promotionId}`)
    }
    if (email.promotionId) sources.add(`code:${email.promotionId}`)
    for (const source of sources) carry(source, email.emailKey)
  }

  const uses = offerUsesFromEmails(input.copies, [
    ...offerRedemptions.flatMap((redemption) =>
      (emailsBySource.get(`offer:${redemption.offerId}`) || []).map((emailKey) => ({
        emailKey,
        clientId: redemption.clientId,
        createdAt: redemption.createdAt,
        paymentId: redemption.paymentId,
        freeBookingIds: [] as string[],
      }))
    ),
    ...codeRedemptions.flatMap((redemption) =>
      (emailsBySource.get(`code:${redemption.promotionId}`) || []).map((emailKey) => ({
        emailKey,
        clientId: redemption.clientId,
        createdAt: redemption.createdAt,
        paymentId: redemption.paymentId,
        freeBookingIds: freeClassPromotionBookingIds(redemption.metadata),
      }))
    ),
  ])
  if (uses.length === 0) return []

  const paymentIds = Array.from(new Set(uses.map((use) => use.paymentId).filter((id): id is string => Boolean(id))))
  const paymentIdSet = new Set(paymentIds)
  const freeBookingIds = uses.flatMap((use) => use.freeBookingIds)
  const creditBookings = paymentIds.length
    ? await db.clientCreditLedger.findMany({
        where: {
          studioId,
          delta: { lt: 0 },
          bookingId: { not: null },
          OR: [{ paymentId: { in: paymentIds } }, { clientCreditGrant: { paymentId: { in: paymentIds } } }],
        },
        select: { bookingId: true, paymentId: true, clientCreditGrant: { select: { paymentId: true } } },
      })
    : []
  const creditBookingIds = creditBookings.map((row) => row.bookingId).filter((id): id is string => Boolean(id))
  const liveBookings =
    paymentIds.length || creditBookingIds.length || freeBookingIds.length
      ? await db.booking.findMany({
          where: {
            studioId,
            status: { in: [...LIVE_BOOKING_STATUSES] },
            createdAt: { lt: until },
            OR: [{ paymentId: { in: paymentIds } }, { id: { in: [...creditBookingIds, ...freeBookingIds] } }],
          },
          select: { id: true, paymentId: true },
        })
      : []
  const liveBookingIds = new Set(liveBookings.map((booking) => booking.id))
  const bookingIdsByPaymentId = new Map<string, Set<string>>()
  const addBooking = (paymentId: string | null | undefined, bookingId: string | null) => {
    if (!paymentId || !paymentIdSet.has(paymentId) || !bookingId || !liveBookingIds.has(bookingId)) return
    const bookingIds = bookingIdsByPaymentId.get(paymentId) || new Set<string>()
    bookingIds.add(bookingId)
    bookingIdsByPaymentId.set(paymentId, bookingIds)
  }
  for (const booking of liveBookings) addBooking(booking.paymentId, booking.id)
  for (const row of creditBookings) {
    addBooking(row.clientCreditGrant?.paymentId, row.bookingId)
    addBooking(row.paymentId, row.bookingId)
  }

  return uses.map(({ freeBookingIds: ownBookingIds, ...use }) => ({
    ...use,
    bookingIds: [
      ...Array.from((use.paymentId && bookingIdsByPaymentId.get(use.paymentId)) || []),
      ...ownBookingIds.filter((id) => liveBookingIds.has(id)),
    ],
  }))
}

/** Per email: the bookings made from it (see the rule at the top), up to `until`. */
export async function loadBookingsFromEmails(input: {
  studioId: string
  copies: readonly EmailCopy[]
  until: Date
}): Promise<Map<string, BookedFromEmail>> {
  if (input.copies.length === 0) return new Map()
  const { db } = await import("@/lib/db")
  const emailKeys = new Set(input.copies.map((copy) => copy.emailKey))
  const recipientIds = new Set(input.copies.map((copy) => copy.clientId))
  let earliestSent = Number.POSITIVE_INFINITY
  for (const copy of input.copies) earliestSent = Math.min(earliestSent, copy.sentAt.getTime())

  const [offerUses, clicks] = await Promise.all([
    loadEmailOfferUses(input),
    loadRealEmailClicks({
      studioId: input.studioId,
      emailKeys,
      clientIds: recipientIds,
      from: new Date(earliestSent),
      until: input.until,
    }),
  ])

  const clickerIds = Array.from(new Set(clicks.map((click) => click.clientId)))
  let firstClick = Number.POSITIVE_INFINITY
  let lastClick = Number.NEGATIVE_INFINITY
  for (const click of clicks) {
    firstClick = Math.min(firstClick, click.clickedAt.getTime())
    lastClick = Math.max(lastClick, click.clickedAt.getTime())
  }
  const bookings: EmailBooking[] = []
  if (clickerIds.length) {
    const bookingsUntil = new Date(Math.min(input.until.getTime(), lastClick + EMAIL_ATTRIBUTION_DAYS * DAY_MS))
    for (const ids of chunk(clickerIds, CLIENT_ID_CHUNK_SIZE)) {
      const rows = await db.booking.findMany({
        where: {
          studioId: input.studioId,
          clientId: { in: ids },
          status: { in: [...LIVE_BOOKING_STATUSES] },
          createdAt: { gte: new Date(firstClick), lt: bookingsUntil },
        },
        select: { id: true, clientId: true, createdAt: true },
      })
      bookings.push(...rows)
    }
  }

  return bookingsFromEmails({ copies: input.copies, clicks, offerUses, bookings })
}
