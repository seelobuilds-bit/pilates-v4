import { randomBytes } from "node:crypto"
import { toMajorCurrencyAmount } from "./currency-minor-units"
import { emailButton, emailHeading, emailNotice, emailParagraph, type ResolvedEmailTheme } from "./email-layout"

// Refer a friend (Tommy call, 15 Oct 2026): each member shares their own link; a friend who joins
// through it and then books or buys earns the member the studio's chosen reward, a one-use discount
// code made just for them. Every part of the programme is the studio's choice. No database access
// here, so the rules can be tested on their own.

export const REFERRAL_REWARD_TYPES = ["FREE_CLASS", "PERCENT_OFF"] as const
export type ReferralRewardTypeValue = (typeof REFERRAL_REWARD_TYPES)[number]
export const REFERRAL_QUALIFY_ON = ["FIRST_BOOKING_OR_PURCHASE", "FIRST_PAYMENT", "FIRST_CLASS"] as const
export type ReferralQualifyOnValue = (typeof REFERRAL_QUALIFY_ON)[number]
export const REFERRAL_PURCHASE_TYPES = ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"] as const
export type ReferralPurchaseType = (typeof REFERRAL_PURCHASE_TYPES)[number]

/** A friend counts for a member if they make their account within this many days of opening the link. */
export const REFERRAL_ATTRIBUTION_DAYS = 30
export const REFERRAL_EMAIL_MAX_ATTEMPTS = 5

// Letters and digits that can't be mistaken for each other when read aloud or typed.
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
const LINK_CODE_PATTERN = /^[A-Z]{0,10}[2-9A-HJKMNP-Z]{4}$/

function randomCode(length: number, bytes: (size: number) => Buffer = randomBytes) {
  const raw = bytes(length)
  let code = ""
  for (let index = 0; index < length; index += 1) code += CODE_ALPHABET[raw[index] % CODE_ALPHABET.length]
  return code
}

/** A member's link code: their first name (letters only, up to 10) and four random characters, e.g. MARY7K2Q. */
export function createReferralLinkCode(firstName: string | null | undefined, bytes?: (size: number) => Buffer) {
  const name = (firstName || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 10)
  return `${name}${randomCode(4, bytes)}`
}

/** How many missing links are written in one insert when a whole campaign needs them. */
export const REFERRAL_LINK_BATCH_SIZE = 500
const REFERRAL_LINK_MAX_ATTEMPTS = 6

/** Reads and writes of members' links, so the batching below can be tested without a database. */
export type ReferralLinkStore = {
  /** The links these members already have (one query). */
  findCodes(clientIds: string[]): Promise<Array<{ clientId: string; code: string }>>
  /** Insert links, silently skipping any whose member or code already has one (ON CONFLICT DO NOTHING). */
  createLinks(rows: Array<{ clientId: string; code: string }>): Promise<void>
}

/**
 * Every given member's link code, making the missing ones in chunks. Like getOrCreateReferralLink:
 * a member who got a link meanwhile (another send, their own account page) keeps that link, and a
 * code that clashes with someone else's is tried again with a new code. Only these members get links.
 */
export async function ensureReferralLinkCodes(
  clients: ReadonlyArray<{ id: string; firstName: string | null | undefined }>,
  store: ReferralLinkStore,
  options: { chunkSize?: number; makeCode?: (firstName: string | null | undefined) => string } = {}
) {
  const chunkSize = Math.max(1, options.chunkSize ?? REFERRAL_LINK_BATCH_SIZE)
  const makeCode = options.makeCode ?? ((firstName: string | null | undefined) => createReferralLinkCode(firstName))
  const unique = [...new Map(clients.map((client) => [client.id, client])).values()]
  const codes = new Map<string, string>()
  if (unique.length === 0) return codes

  for (const link of await store.findCodes(unique.map((client) => client.id))) codes.set(link.clientId, link.code)
  const missing = unique.filter((client) => !codes.has(client.id))

  for (let start = 0; start < missing.length; start += chunkSize) {
    let pending = missing.slice(start, start + chunkSize)
    for (let attempt = 0; attempt < REFERRAL_LINK_MAX_ATTEMPTS && pending.length > 0; attempt += 1) {
      await store.createLinks(pending.map((client) => ({ clientId: client.id, code: makeCode(client.firstName) })))
      // Read back what is stored: a link made elsewhere in the meantime wins over ours.
      for (const link of await store.findCodes(pending.map((client) => client.id))) codes.set(link.clientId, link.code)
      pending = pending.filter((client) => !codes.has(client.id))
    }
    if (pending.length > 0) throw new Error("Could not make a referral link")
  }
  return codes
}

export function normalizeReferralLinkCode(value: unknown) {
  if (typeof value !== "string") return null
  const code = value.trim().toUpperCase()
  return code.length >= 4 && LINK_CODE_PATTERN.test(code) ? code : null
}

/**
 * The code at the end of a shared link as it arrives, forgiving what sharing adds: a full stop,
 * bracket or other punctuation pasted at the end of a sentence ("…/r/EMMA7K2Q.").
 */
export function referralLinkCodeFromPath(value: unknown) {
  if (typeof value !== "string") return null
  return normalizeReferralLinkCode(value.trim().replace(/[^A-Za-z0-9]+$/, ""))
}

/**
 * A share link typed with its slash missing ("thecurrent.app/rEMMA7K2Q" instead of "/r/EMMA7K2Q",
 * seen live 6 Dec 2026) lands on the studio-address page. This is the code it would be, or null.
 * The caller must still check the code exists: studio addresses can look like codes too.
 */
export function referralCodeFromMissingSlash(value: unknown) {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (trimmed.length < 5 || !/^r/i.test(trimmed)) return null
  return referralLinkCodeFromPath(trimmed.slice(1))
}

/** The member's reward code: THANKS- and six random characters (a valid discount code). */
export function createReferralRewardCode(bytes?: (size: number) => Buffer) {
  return `THANKS-${randomCode(6, bytes)}`
}

/** What is known about an account's past at the studio, so the rule below can be tested without a database. */
export type ReferralCustomerHistoryStore = {
  /** A booking of their own that wasn't cancelled. */
  hasBooking(): Promise<boolean>
  /** A pass, pack or membership, now or in the past (imported ones included). */
  hasPlan(): Promise<boolean>
  /** Credits they were ever given: bought, imported, granted by staff or received as a gift. */
  hasCredits(): Promise<boolean>
  /** A payment that went through (refunded ones included). */
  hasPayment(): Promise<boolean>
}

/**
 * True only for an account that has never been a customer: no booking, no pass or membership, no
 * credits and no payment. The cheapest questions are asked first and it stops at the first yes.
 */
export async function hasNeverBeenACustomer(history: ReferralCustomerHistoryStore) {
  if (await history.hasBooking()) return false
  if (await history.hasPlan()) return false
  if (await history.hasCredits()) return false
  if (await history.hasPayment()) return false
  return true
}

export function referralCookieName(studioId: string) {
  return `cref_${studioId.replace(/[^A-Za-z0-9_]/g, "")}`
}

export function referralCookieValue(code: string, openedAt = new Date()) {
  return `${code}.${Math.floor(openedAt.getTime() / 1000)}`
}

export function parseReferralCookie(value: string | null | undefined, now = new Date()) {
  if (!value) return null
  const [rawCode, rawSeconds] = value.split(".")
  const code = normalizeReferralLinkCode(rawCode)
  const seconds = Number(rawSeconds)
  if (!code || !Number.isSafeInteger(seconds)) return null
  const openedAt = new Date(seconds * 1000)
  const ageMs = now.getTime() - openedAt.getTime()
  if (ageMs < -5 * 60 * 1000 || ageMs > REFERRAL_ATTRIBUTION_DAYS * 24 * 60 * 60 * 1000) return null
  return { code, openedAt }
}

export type ReferralProgramSettings = {
  isActive: boolean
  rewardType: ReferralRewardTypeValue
  rewardPercentOff: number | null
  rewardAppliesTo: ReferralPurchaseType[]
  rewardValidDays: number
  friendsPerReward: number
  maxRewardsPerMember: number | null
  qualifyOn: ReferralQualifyOnValue
  friendPromotionId: string | null
  /** A special offer the friend's link opens (instead of a friend code). */
  friendOfferId: string | null
  emailFriendCode: boolean
  shareMessage: string
  emailSubject: string
  emailBody: string
}

export const DEFAULT_REFERRAL_SHARE_MESSAGE = "I love my classes at {{studioName}}. Join with my link:"
export const DEFAULT_REFERRAL_EMAIL_SUBJECT = "{{friendName}} joined {{studioName}}: here's {{reward}}"
export const DEFAULT_REFERRAL_EMAIL_BODY = [
  "Hi {{firstName}},",
  "Thanks for sharing {{studioName}} with {{friendName}}. They've joined, so here's {{reward}} as a thank you.",
  "Use your code {{code}} when you book. It's yours until {{expiryDate}}.",
].join("\n\n")

/** The pre-filled programme: a free class for each friend who joins and books or buys. Off until the studio turns it on. */
export const DEFAULT_REFERRAL_PROGRAM: ReferralProgramSettings = {
  isActive: false,
  rewardType: "FREE_CLASS",
  rewardPercentOff: null,
  rewardAppliesTo: [...REFERRAL_PURCHASE_TYPES],
  rewardValidDays: 90,
  friendsPerReward: 1,
  maxRewardsPerMember: null,
  qualifyOn: "FIRST_BOOKING_OR_PURCHASE",
  friendPromotionId: null,
  friendOfferId: null,
  emailFriendCode: true,
  shareMessage: DEFAULT_REFERRAL_SHARE_MESSAGE,
  emailSubject: DEFAULT_REFERRAL_EMAIL_SUBJECT,
  emailBody: DEFAULT_REFERRAL_EMAIL_BODY,
}

type StoredProgram = Partial<{
  isActive: boolean
  rewardType: string
  rewardPercentOff: number | null
  rewardAppliesTo: string[]
  rewardValidDays: number
  friendsPerReward: number
  maxRewardsPerMember: number | null
  qualifyOn: string
  friendPromotionId: string | null
  friendOfferId: string | null
  emailFriendCode: boolean
  shareMessage: string | null
  emailSubject: string | null
  emailBody: string | null
}>

/** The stored row (or none) with defaults filled in. */
export function resolveReferralProgram(stored: StoredProgram | null | undefined): ReferralProgramSettings {
  if (!stored) return { ...DEFAULT_REFERRAL_PROGRAM, rewardAppliesTo: [...DEFAULT_REFERRAL_PROGRAM.rewardAppliesTo] }
  const rewardType = REFERRAL_REWARD_TYPES.find((type) => type === stored.rewardType) ?? "FREE_CLASS"
  const appliesTo = (stored.rewardAppliesTo || []).filter((type): type is ReferralPurchaseType =>
    (REFERRAL_PURCHASE_TYPES as readonly string[]).includes(type)
  )
  return {
    isActive: stored.isActive === true,
    rewardType,
    rewardPercentOff: rewardType === "PERCENT_OFF" ? stored.rewardPercentOff ?? null : null,
    rewardAppliesTo: appliesTo.length ? appliesTo : [...REFERRAL_PURCHASE_TYPES],
    rewardValidDays: stored.rewardValidDays || DEFAULT_REFERRAL_PROGRAM.rewardValidDays,
    friendsPerReward: stored.friendsPerReward || 1,
    maxRewardsPerMember: stored.maxRewardsPerMember ?? null,
    qualifyOn: REFERRAL_QUALIFY_ON.find((value) => value === stored.qualifyOn) ?? "FIRST_BOOKING_OR_PURCHASE",
    friendPromotionId: stored.friendOfferId ? null : stored.friendPromotionId ?? null,
    friendOfferId: stored.friendOfferId ?? null,
    emailFriendCode: stored.friendOfferId ? false : stored.emailFriendCode !== false,
    shareMessage: stored.shareMessage?.trim() || DEFAULT_REFERRAL_SHARE_MESSAGE,
    emailSubject: stored.emailSubject?.trim() || DEFAULT_REFERRAL_EMAIL_SUBJECT,
    emailBody: stored.emailBody?.trim() || DEFAULT_REFERRAL_EMAIL_BODY,
  }
}

export class ReferralInputError extends Error {
  constructor(message: string) {
    super(message)
  }
}

function wholeNumber(value: unknown, label: string, min: number, max: number) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new ReferralInputError(`${label} must be a whole number from ${min} to ${max}.`)
  }
  return number
}

function text(value: unknown, label: string, maxLength: number) {
  const trimmed = typeof value === "string" ? value.trim() : ""
  if (trimmed.length > maxLength) throw new ReferralInputError(`Keep ${label} to ${maxLength} characters.`)
  return trimmed
}

/** The studio's settings form, checked. friendPromotionIds are the studio's usable discount codes. */
export function parseReferralProgramForm(
  body: Record<string, unknown>,
  scope: { friendPromotionIds: readonly string[]; friendOfferIds?: readonly string[] }
): ReferralProgramSettings {
  const rewardType = REFERRAL_REWARD_TYPES.find((type) => type === body.rewardType)
  if (!rewardType) throw new ReferralInputError("Choose the reward: a free class or a % off code.")
  let rewardPercentOff: number | null = null
  let rewardAppliesTo: ReferralPurchaseType[] = ["SINGLE"]
  if (rewardType === "PERCENT_OFF") {
    rewardPercentOff = wholeNumber(body.rewardPercentOff, "The % off", 1, 99)
    rewardAppliesTo = (Array.isArray(body.rewardAppliesTo) ? body.rewardAppliesTo : []).filter(
      (type, index, list): type is ReferralPurchaseType =>
        (REFERRAL_PURCHASE_TYPES as readonly unknown[]).includes(type) && list.indexOf(type) === index
    )
    if (rewardAppliesTo.length === 0) throw new ReferralInputError("Tick at least one thing the % off can be used on.")
  }
  const qualifyOn = REFERRAL_QUALIFY_ON.find((value) => value === body.qualifyOn)
  if (!qualifyOn) throw new ReferralInputError("Choose when a friend counts.")
  const maxRaw = body.maxRewardsPerMember
  const maxRewardsPerMember = maxRaw === null || maxRaw === undefined || maxRaw === "" ? null : wholeNumber(maxRaw, "The most rewards per member", 1, 100)
  // The friend gets a discount code OR a special offer, never both (an offer can't take a code).
  const friendOfferId = typeof body.friendOfferId === "string" && body.friendOfferId.trim() ? body.friendOfferId.trim() : null
  if (friendOfferId && !(scope.friendOfferIds ?? []).includes(friendOfferId)) {
    throw new ReferralInputError("Choose one of your live offers that anyone can use for the friend.")
  }
  const friendPromotionId =
    !friendOfferId && typeof body.friendPromotionId === "string" && body.friendPromotionId.trim() ? body.friendPromotionId.trim() : null
  if (friendPromotionId && !scope.friendPromotionIds.includes(friendPromotionId)) {
    throw new ReferralInputError("Choose one of your active discount codes for the friend.")
  }
  const shareMessage = text(body.shareMessage, "the share message", 300)
  const emailSubject = text(body.emailSubject, "the email subject", 150)
  const emailBody = text(body.emailBody, "the email message", 2000)

  return {
    isActive: body.isActive === true,
    rewardType,
    rewardPercentOff,
    rewardAppliesTo,
    rewardValidDays: wholeNumber(body.rewardValidDays, "How long the reward lasts", 7, 365),
    friendsPerReward: wholeNumber(body.friendsPerReward, "Friends needed for a reward", 1, 10),
    maxRewardsPerMember,
    qualifyOn,
    friendPromotionId,
    friendOfferId,
    emailFriendCode: friendPromotionId ? body.emailFriendCode !== false : false,
    shareMessage: shareMessage || DEFAULT_REFERRAL_SHARE_MESSAGE,
    emailSubject: emailSubject || DEFAULT_REFERRAL_EMAIL_SUBJECT,
    emailBody: emailBody || DEFAULT_REFERRAL_EMAIL_BODY,
  }
}

const PURCHASE_WORDS: Record<ReferralPurchaseType, string> = {
  SINGLE: "drop-in classes",
  INTRO: "the intro offer",
  PACK: "class packs",
  MEMBERSHIP: "memberships",
}

/** What a member gets: "a free class", "20% off" (any purchase) or "20% off class packs and memberships". */
export function describeReferralReward(program: Pick<ReferralProgramSettings, "rewardType" | "rewardPercentOff" | "rewardAppliesTo">) {
  if (program.rewardType === "FREE_CLASS") return "a free class"
  const types = REFERRAL_PURCHASE_TYPES.filter((type) => program.rewardAppliesTo.includes(type))
  const on = types.length && types.length < REFERRAL_PURCHASE_TYPES.length
    ? ` ${types.map((type) => PURCHASE_WORDS[type]).join(", ").replace(/, ([^,]*)$/, " and $1")}`
    : ""
  return `${program.rewardPercentOff ?? 0}% off${on}`
}

/** One plain sentence for members, e.g. "When 2 friends join and book or buy, you get 20% off class packs." */
export function describeReferralOffer(program: ReferralProgramSettings) {
  const friends = program.friendsPerReward === 1 ? "a friend joins" : `${program.friendsPerReward} friends join`
  const action =
    program.qualifyOn === "FIRST_PAYMENT" ? "buys something" : program.qualifyOn === "FIRST_CLASS" ? "comes to their first class" : "books or buys"
  const actionPlural =
    program.qualifyOn === "FIRST_PAYMENT" ? "buy something" : program.qualifyOn === "FIRST_CLASS" ? "come to their first class" : "book or buy"
  const reward = describeReferralReward(program)
  const anyPurchase = program.rewardType === "PERCENT_OFF" && reward.endsWith("% off") ? " your next purchase" : ""
  return `When ${friends} and ${program.friendsPerReward === 1 ? action : actionPlural}, you get ${reward}${anyPurchase}.`
}

/**
 * The discount code row made for one reward. Free classes cover one drop-in place each (the
 * free-voucher path); a reward of several free classes is one code that works that many times.
 */
export function referralRewardPromotionData(input: {
  program: Pick<ReferralProgramSettings, "rewardType" | "rewardPercentOff" | "rewardAppliesTo" | "rewardValidDays"> & { freeClasses?: number }
  code: string
  memberName: string
  now: Date
}) {
  const free = input.program.rewardType === "FREE_CLASS"
  const uses = free && input.program.freeClasses && input.program.freeClasses > 1 ? Math.floor(input.program.freeClasses) : 1
  return {
    name: `Refer a friend reward: ${input.memberName}`.slice(0, 120),
    code: input.code,
    normalizedCode: input.code,
    description: uses > 1 ? `Made automatically by Refer a friend. ${uses} free classes, for this member.` : "Made automatically by Refer a friend. One use, for this member.",
    discountType: "PERCENT_OFF" as const,
    percentOff: free ? 100 : input.program.rewardPercentOff,
    amountOffMinor: null,
    currency: null,
    active: true,
    startsAt: input.now,
    endsAt: new Date(input.now.getTime() + input.program.rewardValidDays * 24 * 60 * 60 * 1000),
    maxRedemptions: uses,
    maxRedemptionsPerClient: uses,
    newClientsOnly: false,
    releaseOnFreeCancel: true,
    appliesTo: free ? (["SINGLE"] as ReferralPurchaseType[]) : [...input.program.rewardAppliesTo],
  }
}

/**
 * How many new rewards a member is owed: one per full group of friends who counted and are not
 * yet rewarded, up to the studio's limit.
 */
export function referralRewardsDue(input: { unrewardedQualified: number; friendsPerReward: number; rewardsGiven: number; maxRewardsPerMember: number | null }) {
  const perReward = Math.max(1, input.friendsPerReward)
  let due = Math.floor(input.unrewardedQualified / perReward)
  if (input.maxRewardsPerMember !== null) due = Math.min(due, Math.max(0, input.maxRewardsPerMember - input.rewardsGiven))
  return Math.max(0, due)
}

export type ReferralFriendActivity = {
  /** Bookings made after joining that weren't cancelled: when the class starts and whether it is live. */
  bookings: ReadonlyArray<{ status: string; classStartTime: Date }>
  /** Successful payments made after joining, in minor units. */
  paymentsMinor: readonly number[]
}

/** Whether a friend has done what the studio asked of them. */
export function friendQualifies(qualifyOn: ReferralQualifyOnValue, activity: ReferralFriendActivity, now = new Date()) {
  const liveBookings = activity.bookings.filter((booking) => ["CONFIRMED", "COMPLETED", "NO_SHOW"].includes(booking.status))
  const paid = activity.paymentsMinor.some((amount) => amount > 0)
  if (qualifyOn === "FIRST_PAYMENT") return paid
  if (qualifyOn === "FIRST_CLASS") {
    return liveBookings.some((booking) => booking.status !== "NO_SHOW" && booking.classStartTime.getTime() <= now.getTime())
  }
  return paid || liveBookings.length > 0
}

/** Fills {{placeholders}}; anything unknown is left as typed. */
export function fillReferralTemplate(template: string, values: Record<string, string>) {
  return template.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (match, key: string) => (key in values ? values[key] : match))
}

export function formatReferralDate(date: Date | null, timeZone: string | null | undefined) {
  if (!date) return "it's used"
  try {
    return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: timeZone || "Europe/London" }).format(date)
  } catch {
    return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(date)
  }
}

export function buildReferralRewardEmail(input: {
  program: Pick<ReferralProgramSettings, "emailSubject" | "emailBody">
  studioName: string
  firstName: string
  friendName: string
  reward: string
  code: string
  expiryDate: string
  bookingUrl: string
  theme: ResolvedEmailTheme
}) {
  const values = {
    firstName: input.firstName,
    friendName: input.friendName,
    studioName: input.studioName,
    reward: input.reward,
    code: input.code,
    expiryDate: input.expiryDate,
    bookingUrl: input.bookingUrl,
  }
  const subject = fillReferralTemplate(input.program.emailSubject, values).replace(/\s+/g, " ").trim().slice(0, 200)
  const body = fillReferralTemplate(input.program.emailBody, values)
  const paragraphs = body.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean)
  const html = [
    emailHeading(`Here's ${input.reward}`, input.theme),
    ...paragraphs.map((paragraph) => emailParagraph(paragraph, input.theme)),
    emailNotice(input.code, input.theme, "success"),
    emailButton("Book a class", input.bookingUrl, input.theme),
  ].join("")
  const textBody = `${body}\n\nYour code: ${input.code}\nBook a class: ${input.bookingUrl}`
  return { subject, html, text: textBody }
}

export function buildReferralFriendCodeEmail(input: {
  studioName: string
  firstName: string
  memberFirstName: string
  code: string
  value: string
  bookingUrl: string
  theme: ResolvedEmailTheme
}) {
  const subject = `${input.memberFirstName} invited you: ${input.value} at ${input.studioName}`
  const html = [
    emailHeading(`Welcome to ${input.studioName}`, input.theme),
    emailParagraph(`Hi ${input.firstName},`, input.theme),
    emailParagraph(`${input.memberFirstName} invited you, so here's ${input.value} on your first booking. Use this code when you book:`, input.theme),
    emailNotice(input.code, input.theme, "success"),
    emailButton("Book a class", input.bookingUrl, input.theme),
  ].join("")
  const textBody = `Hi ${input.firstName},\n\n${input.memberFirstName} invited you, so here's ${input.value} on your first booking. Use this code when you book: ${input.code}\n\nBook a class: ${input.bookingUrl}`
  return { subject, html, text: textBody }
}

/** "10% off", "€5.00 off" or "a free class" for one of the studio's discount codes. */
export function describePromotionValue(promotion: { discountType: string; percentOff: number | null; amountOffMinor: number | null; currency: string | null }) {
  if (promotion.discountType === "PERCENT_OFF") {
    const percent = Number(promotion.percentOff || 0)
    return percent >= 100 ? "a free class" : `${Number.isInteger(percent) ? percent : percent.toFixed(1)}% off`
  }
  const currency = (promotion.currency || "eur").toUpperCase()
  const amount = toMajorCurrencyAmount(Number(promotion.amountOffMinor || 0), currency)
  return `${new Intl.NumberFormat("en-IE", { style: "currency", currency }).format(amount)} off`
}
