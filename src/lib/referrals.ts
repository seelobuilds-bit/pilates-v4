import { Prisma } from "@prisma/client"
import { db } from "./db"
import { resolveEmailTheme } from "./email-layout"
import { sendStudioEmail } from "./email"
import { paymentAmountMinor } from "./payment-receipts/receipt-format"
import {
  buildReferralFriendCodeEmail,
  buildReferralRewardEmail,
  createReferralLinkCode,
  createReferralRewardCode,
  describePromotionValue,
  describeReferralOffer,
  ensureReferralLinkCodes,
  formatReferralDate,
  friendQualifies,
  hasNeverBeenACustomer,
  parseReferralCookie,
  REFERRAL_EMAIL_MAX_ATTEMPTS,
  referralRewardPromotionData,
  referralRewardsDue,
  resolveReferralProgram,
  type ReferralCustomerHistoryStore,
  type ReferralProgramSettings,
} from "./referral-logic"
import {
  describeOfferForSetup,
  describeRewardSetup,
  REFERRAL_EXTRA_EMAIL,
  rewardWordsFromDescription,
  type ReferralRewardChoice,
} from "./referral-tiers"
import { loadExtraRewardsDue, loadMemberRewardSetup, loadReferralRewardPlan, recordReferralVersionUse } from "./referral-split-test"
import { loadStudioEmailBranding } from "./studio-email-branding"
import { isStudioFeatureOn } from "./studio-features/store"
import { getAppBaseUrl } from "./studio-links"
import { buildSpecialOfferBookingPath, describeSpecialOfferTerms } from "./special-offer-flow"

// Server side of Refer a friend: the studio's programme, members' links, friends who join, and the
// timer that gives rewards. Rewards are new one-use discount codes; nothing here runs inside a
// checkout or changes how codes are checked. No studio login here (member routes load this file).

export const REFERRALS_SCHEMA_PENDING_MESSAGE = "Refer a friend needs a database update before it can be used. Please contact CURRENT."

const LIVE_BOOKING_STATUSES = ["CONFIRMED", "COMPLETED", "NO_SHOW"] as const
const PAID_STATUSES = ["SUCCEEDED", "PARTIALLY_REFUNDED"] as const

export function isMissingReferralTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021") return true
  return error.code === "P2010" && (error.meta as { code?: string } | undefined)?.code === "42P01"
}

export function referralShareUrl(code: string) {
  return `${getAppBaseUrl()}/r/${code}`
}

export async function loadReferralProgram(studioId: string): Promise<ReferralProgramSettings> {
  const stored = await db.studioReferralProgram.findUnique({ where: { studioId } })
  return resolveReferralProgram(stored)
}

/** On for members: CURRENT's switch is on and the studio has turned its programme on. */
export async function loadLiveReferralProgram(studioId: string) {
  if (!(await isStudioFeatureOn(studioId, "offers.referFriend"))) return null
  const program = await loadReferralProgram(studioId)
  return program.isActive ? program : null
}

function usablePromotion(promotion: { active: boolean; startsAt: Date | null; endsAt: Date | null } | null | undefined, now: Date) {
  if (!promotion?.active) return false
  if (promotion.startsAt && promotion.startsAt > now) return false
  if (promotion.endsAt && promotion.endsAt <= now) return false
  return true
}

/** The studio's own codes a friend could get (never another member's reward code). */
export async function loadFriendPromotionChoices(studioId: string, now = new Date()) {
  const promotions = await db.promotion.findMany({
    where: { studioId, active: true, referralReward: null },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      code: true,
      name: true,
      active: true,
      startsAt: true,
      endsAt: true,
      discountType: true,
      percentOff: true,
      amountOffMinor: true,
      currency: true,
      newClientsOnly: true,
    },
  })
  return promotions
    .filter((promotion) => usablePromotion(promotion, now))
    .map((promotion) => ({
      id: promotion.id,
      code: promotion.code,
      name: promotion.name,
      value: describePromotionValue(promotion),
      newClientsOnly: promotion.newClientsOnly,
    }))
}

async function friendPromotionCode(studioId: string, promotionId: string | null, now = new Date()) {
  if (!promotionId) return null
  const promotion = await db.promotion.findFirst({
    where: { id: promotionId, studioId },
    select: { code: true, active: true, startsAt: true, endsAt: true, discountType: true, percentOff: true, amountOffMinor: true, currency: true },
  })
  return usablePromotion(promotion, now) ? { code: promotion!.code, value: describePromotionValue(promotion!) } : null
}

/** Offers a friend's link can open: live, open to anyone (not "only the people it was sent to"). */
function friendOfferWhere(studioId: string, now: Date): Prisma.SpecialOfferWhereInput {
  return {
    studioId,
    audience: "ANYONE",
    endedAt: null,
    AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
  }
}

/** The studio's live offers a friend could get (e.g. "2 weeks unlimited"). */
export async function loadFriendOfferChoices(studioId: string, now = new Date()) {
  const offers = await db.specialOffer
    .findMany({
      where: friendOfferWhere(studioId, now),
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, credits: true, validityDays: true, unlimited: true },
    })
    .catch((error) => {
      console.error("Failed to load offers for refer a friend:", error)
      return []
    })
  return offers.map((offer) => ({ id: offer.id, name: offer.name, terms: describeSpecialOfferTerms(offer) }))
}

/**
 * Where a friend lands from a member's link (the studio's offer, or its friend code filled in, when
 * set). While the programme is on, the member's code stays in the address ("ref="), so the page
 * still counts for the member when it is forwarded or opened later in another browser.
 */
export async function resolveReferralTarget(
  studio: { id: string; subdomain: string },
  program: ReferralProgramSettings | null,
  linkCode?: string | null
) {
  const ref = program && linkCode ? { ref: linkCode } : {}
  const tracking = { ...ref, utm_source: "referral", utm_medium: "member", utm_campaign: "refer-a-friend" }
  if (program?.friendOfferId) {
    const offer = await db.specialOffer.findFirst({
      where: { id: program.friendOfferId, ...friendOfferWhere(studio.id, new Date()) },
      select: { linkToken: true },
    })
    // An offer that has ended or been made private falls back to the normal booking page.
    if (offer) return buildSpecialOfferBookingPath(studio.subdomain, offer.linkToken, tracking)
  }
  const target = new URLSearchParams()
  const friendCode = program ? await friendPromotionCode(studio.id, program.friendPromotionId) : null
  if (friendCode) target.set("promo", friendCode.code)
  if (ref.ref) target.set("ref", ref.ref)
  target.set("utm_source", "referral")
  target.set("utm_medium", "member")
  target.set("utm_campaign", "refer-a-friend")
  return `/${encodeURIComponent(studio.subdomain)}/book?${target.toString()}`
}

/** The member's link, made the first time they ask for it. */
export async function getOrCreateReferralLink(studioId: string, client: { id: string; firstName: string }) {
  const existing = await db.clientReferralLink.findUnique({ where: { clientId: client.id } })
  if (existing) return existing
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      return await db.clientReferralLink.create({ data: { studioId, clientId: client.id, code: createReferralLinkCode(client.firstName) } })
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error
      const raced = await db.clientReferralLink.findUnique({ where: { clientId: client.id } })
      if (raced) return raced
    }
  }
  throw new Error("Could not make a referral link")
}

/**
 * Many members' links at once (a campaign to everyone): one read for the links that exist, then the
 * missing ones made in chunks. Returns each member's full share URL by client id.
 */
export async function getOrCreateReferralLinks(studioId: string, clients: ReadonlyArray<{ id: string; firstName: string }>) {
  const codes = await ensureReferralLinkCodes(clients, {
    findCodes: (clientIds) =>
      db.clientReferralLink.findMany({ where: { clientId: { in: clientIds } }, select: { clientId: true, code: true } }),
    createLinks: async (rows) => {
      await db.clientReferralLink.createMany({ data: rows.map((row) => ({ studioId, ...row })), skipDuplicates: true })
    },
  })
  return new Map([...codes].map(([clientId, code]) => [clientId, referralShareUrl(code)]))
}

/** What a member sees in their account: their link, how the reward works and their rewards. */
export async function loadMemberReferralSummary(studio: { id: string; timezone: string | null }, clientId: string, now = new Date()) {
  const program = await loadLiveReferralProgram(studio.id)
  if (!program) return { enabled: false as const }
  const [link, referrals, rewards, rewardSetup] = await Promise.all([
    db.clientReferralLink.findUnique({ where: { clientId } }),
    db.clientReferral.findMany({ where: { studioId: studio.id, referrerClientId: clientId }, select: { status: true } }),
    db.clientReferralReward.findMany({
      where: { studioId: studio.id, clientId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        code: true,
        description: true,
        expiresAt: true,
        promotion: { select: { redemptions: { where: { status: "REDEEMED" }, select: { id: true } } } },
      },
    }),
    // The member's reward set-up: the extra reward and their split test version, when the studio uses them.
    loadMemberRewardSetup(studio.id, program, clientId),
  ])
  const rewardWords = describeRewardSetup(rewardSetup.setup)
  return {
    enabled: true as const,
    offer: describeOfferForSetup(program, rewardSetup.setup),
    reward: rewardWords,
    shareMessage: program.shareMessage.replace(/\{\{\s*reward\s*\}\}/g, rewardWords),
    link: link ? { code: link.code, url: referralShareUrl(link.code) } : null,
    friendsJoined: referrals.length,
    friendsCounted: referrals.filter((referral) => referral.status !== "JOINED").length,
    rewards: rewards.map((reward) => ({
      id: reward.id,
      code: reward.code,
      description: reward.description,
      expiresAt: reward.expiresAt?.toISOString() || null,
      expiryLabel: formatReferralDate(reward.expiresAt, studio.timezone),
      used: reward.promotion.redemptions.length > 0,
      expired: Boolean(reward.expiresAt && reward.expiresAt <= now),
    })),
  }
}

/**
 * Called when a new customer creates an account on the booking page. If they opened a member's
 * link in the last 30 days, the friend is recorded for that member and, when the studio gives
 * friends a code, it is emailed to them. Never throws: sign-up must not fail.
 */
/** The account's past at this studio, for the never-been-a-customer rule (see referral-logic.ts). */
function customerHistory(studioId: string, clientId: string): ReferralCustomerHistoryStore {
  return {
    hasBooking: async () => Boolean(await db.booking.findFirst({ where: { studioId, clientId, status: { not: "CANCELLED" } }, select: { id: true } })),
    hasPlan: async () => Boolean(await db.clientBookingPlan.findFirst({ where: { studioId, clientId }, select: { id: true } })),
    hasCredits: async () => {
      const [grant, balance, client] = await Promise.all([
        db.clientCreditGrant.findFirst({ where: { studioId, clientId }, select: { id: true } }),
        db.clientLocationCreditBalance.findFirst({ where: { studioId, clientId, credits: { gt: 0 } }, select: { id: true } }),
        db.client.findFirst({ where: { id: clientId, studioId, credits: { gt: 0 } }, select: { id: true } }),
      ])
      return Boolean(grant || balance || client)
    },
    hasPayment: async () =>
      Boolean(await db.payment.findFirst({ where: { studioId, clientId, status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"] } }, select: { id: true } })),
  }
}

/**
 * Counts a friend for the member whose link they opened. A new sign-up always counts. With
 * `existingAccount`, the friend signed in to an account they already had: that only counts when
 * they have never booked, paid, held a pass or membership, or been given credits here. It never
 * fails the caller.
 */
export async function recordReferralSignup(input: {
  studio: { id: string; name: string; subdomain: string }
  client: { id: string; email: string; firstName: string }
  cookieValue: string | null | undefined
  existingAccount?: boolean
}) {
  try {
    const parsed = parseReferralCookie(input.cookieValue)
    if (!parsed) return null
    const program = await loadLiveReferralProgram(input.studio.id)
    if (!program) return null
    if (input.existingAccount && !(await hasNeverBeenACustomer(customerHistory(input.studio.id, input.client.id)))) return null
    const link = await db.clientReferralLink.findUnique({
      where: { code: parsed.code },
      select: { id: true, code: true, studioId: true, clientId: true, client: { select: { isActive: true, firstName: true } } },
    })
    if (!link || link.studioId !== input.studio.id || link.clientId === input.client.id || !link.client.isActive) return null
    // While a split test runs, the member's version is written on their link (never throws).
    await recordReferralVersionUse({ studioId: input.studio.id, link })
    const referral = await db.clientReferral
      .create({
        data: { studioId: input.studio.id, referrerClientId: link.clientId, referredClientId: input.client.id, linkCode: link.code },
      })
      .catch((error) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null
        throw error
      })
    if (!referral || !program.emailFriendCode) return referral

    const friendCode = await friendPromotionCode(input.studio.id, program.friendPromotionId)
    if (!friendCode) return referral
    const bookingUrl = new URL(`/${encodeURIComponent(input.studio.subdomain)}/book`, getAppBaseUrl())
    bookingUrl.searchParams.set("promo", friendCode.code)
    const email = buildReferralFriendCodeEmail({
      studioName: input.studio.name,
      firstName: input.client.firstName,
      memberFirstName: link.client.firstName || "A friend",
      code: friendCode.code,
      value: friendCode.value,
      bookingUrl: bookingUrl.toString(),
      theme: resolveEmailTheme(await loadStudioEmailBranding(input.studio.id)),
    })
    const result = await sendStudioEmail(input.studio.id, {
      to: input.client.email,
      subject: email.subject,
      html: email.html,
      text: email.text,
      idempotencyKey: `referral-friend-code-${referral.id}`,
    })
    if (!result.success) console.error("Failed to email referral friend code:", result.error)
    return referral
  } catch (error) {
    if (!isMissingReferralTable(error)) console.error("Failed to record referral sign-up:", error)
    return null
  }
}

class ReferralRewardRaceError extends Error {}

function personName(client: { firstName: string; lastName: string; email: string }) {
  return [client.firstName, client.lastName].filter(Boolean).join(" ").trim() || client.email
}

function friendNames(names: string[]) {
  const first = names.map((name) => name.trim()).filter(Boolean)
  if (first.length === 0) return "Your friend"
  if (first.length === 1) return first[0]
  return `${first.slice(0, -1).join(", ")} and ${first[first.length - 1]}`
}

async function grantReward(input: {
  studioId: string
  program: ReferralProgramSettings
  /** The reward: the normal one for this group of friends (the member's version's in a test), or the extra one. */
  reward: { choice: ReferralRewardChoice; description: string }
  member: { id: string; firstName: string; lastName: string; email: string }
  referralIds: string[]
  /** Set for an extra reward: the one friend whose class pack or membership earned it. */
  extraForReferralId?: string
  now: Date
}) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const code = createReferralRewardCode()
    try {
      return await db.$transaction(async (tx) => {
        const promotion = await tx.promotion.create({
          data: {
            studioId: input.studioId,
            ...referralRewardPromotionData({
              program: { ...input.reward.choice, rewardValidDays: input.program.rewardValidDays },
              code,
              memberName: personName(input.member),
              now: input.now,
            }),
          },
        })
        const reward = await tx.clientReferralReward.create({
          data: {
            studioId: input.studioId,
            clientId: input.member.id,
            promotionId: promotion.id,
            code,
            description: input.reward.description,
            expiresAt: promotion.endsAt,
          },
        })
        if (input.extraForReferralId) {
          // One extra reward per friend, ever (unique referralId): if another run already recorded
          // one, this insert does nothing and the whole reward is thrown away.
          const extra = await tx.clientReferralExtraReward.createMany({
            data: [{ studioId: input.studioId, referralId: input.extraForReferralId, rewardId: reward.id }],
            skipDuplicates: true,
          })
          if (extra.count !== 1) throw new ReferralRewardRaceError()
          return reward
        }
        // Only friends still waiting for a reward; if another run got here first, nothing is kept.
        const claimed = await tx.clientReferral.updateMany({
          where: { id: { in: input.referralIds }, studioId: input.studioId, status: "QUALIFIED", rewardId: null },
          data: { status: "REWARDED", rewardId: reward.id },
        })
        if (claimed.count !== input.referralIds.length) throw new ReferralRewardRaceError()
        return reward
      })
    } catch (error) {
      if (error instanceof ReferralRewardRaceError) return null
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") continue
      throw error
    }
  }
  return null
}

async function sendRewardEmail(reward: { id: string; code: string; description: string; expiresAt: Date | null; clientId: string; studioId: string }, program: ReferralProgramSettings) {
  const [studio, member, referrals] = await Promise.all([
    db.studio.findUnique({ where: { id: reward.studioId }, select: { name: true, subdomain: true, timezone: true } }),
    db.client.findUnique({ where: { id: reward.clientId }, select: { email: true, firstName: true } }),
    db.clientReferral.findMany({ where: { rewardId: reward.id }, select: { referred: { select: { firstName: true } } } }),
  ])
  if (!studio || !member) return false
  const names = referrals.map((referral) => referral.referred.firstName)
  // An extra reward is for one friend's class pack or membership; its friend is on the extra row.
  let isExtra = false
  if (names.length === 0) {
    const extra = await db.clientReferralExtraReward
      .findUnique({ where: { rewardId: reward.id }, select: { referral: { select: { referred: { select: { firstName: true } } } } } })
      .catch((error) => {
        if (isMissingReferralTable(error)) return null
        throw error
      })
    if (extra) {
      names.push(extra.referral.referred.firstName)
      isExtra = true
    }
  }
  const bookingUrl = new URL(`/${encodeURIComponent(studio.subdomain)}/book`, getAppBaseUrl())
  bookingUrl.searchParams.set("promo", reward.code)
  const email = buildReferralRewardEmail({
    // The extra reward has its own built-in wording, so it doesn't read like a copy of the first one.
    program: isExtra ? REFERRAL_EXTRA_EMAIL : program,
    studioName: studio.name,
    firstName: member.firstName,
    friendName: friendNames(names),
    reward: rewardWordsFromDescription(reward.description),
    code: reward.code,
    expiryDate: formatReferralDate(reward.expiresAt, studio.timezone),
    bookingUrl: bookingUrl.toString(),
    theme: resolveEmailTheme(await loadStudioEmailBranding(reward.studioId)),
  })
  const result = await sendStudioEmail(reward.studioId, {
    to: member.email,
    subject: email.subject,
    html: email.html,
    text: email.text,
    idempotencyKey: `referral-reward-${reward.id}`,
  })
  if (!result.success) console.error("Failed to email referral reward:", result.error)
  return result.success
}

/** A member's extra rewards (they don't count toward the most-rewards-per-member cap). */
async function countExtraRewards(studioId: string, memberId: string) {
  return db.clientReferralExtraReward.count({ where: { studioId, reward: { clientId: memberId } } }).catch((error) => {
    if (isMissingReferralTable(error)) return 0
    throw error
  })
}

/**
 * The timer (every 10 minutes): friends who have now booked or bought count, members owed a reward
 * get a new code, members whose counted friend has now bought a class pack or membership get their
 * extra reward (when the studio has switched it on), and reward emails that haven't gone yet are
 * sent. Only studios with the switch on and their programme on are looked at.
 */
export async function processReferrals(now = new Date()) {
  const summary = { studios: 0, friendsCounted: 0, rewardsGiven: 0, extraRewardsGiven: 0, emailsSent: 0, errors: 0 }
  const switches = await db.studioFeatureSetting.findMany({ where: { key: "offers.referFriend" }, select: { studioId: true, value: true } })
  const studioIds = switches.filter((row) => row.value === true).map((row) => row.studioId)
  if (studioIds.length === 0) return summary
  const programs = await db.studioReferralProgram.findMany({ where: { studioId: { in: studioIds }, isActive: true } })

  for (const stored of programs) {
    const studioId = stored.studioId
    const program = resolveReferralProgram(stored)
    summary.studios += 1
    try {
      // 1. Friends who have done what the studio asked.
      const waiting = await db.clientReferral.findMany({
        where: { studioId, status: "JOINED" },
        select: { id: true, referredClientId: true },
        orderBy: { joinedAt: "asc" },
        take: 500,
      })
      if (waiting.length) {
        const friendIds = waiting.map((referral) => referral.referredClientId)
        const [bookings, payments] = await Promise.all([
          db.booking.findMany({
            where: { studioId, clientId: { in: friendIds }, isPrimarySeat: true, status: { in: [...LIVE_BOOKING_STATUSES] } },
            select: { clientId: true, status: true, classSession: { select: { startTime: true } } },
          }),
          db.payment.findMany({
            where: { studioId, clientId: { in: friendIds }, status: { in: [...PAID_STATUSES] } },
            select: { clientId: true, amount: true, amountMinor: true },
          }),
        ])
        const qualifiedIds = waiting
          .filter((referral) =>
            friendQualifies(
              program.qualifyOn,
              {
                bookings: bookings
                  .filter((booking) => booking.clientId === referral.referredClientId)
                  .map((booking) => ({ status: booking.status, classStartTime: booking.classSession.startTime })),
                paymentsMinor: payments.filter((payment) => payment.clientId === referral.referredClientId).map((payment) => paymentAmountMinor(payment)),
              },
              now
            )
          )
          .map((referral) => referral.id)
        if (qualifiedIds.length) {
          const updated = await db.clientReferral.updateMany({
            where: { id: { in: qualifiedIds }, status: "JOINED" },
            data: { status: "QUALIFIED", qualifiedAt: now },
          })
          summary.friendsCounted += updated.count
        }
      }

      // 2. Rewards owed, oldest friends first.
      const counted = await db.clientReferral.findMany({
        where: { studioId, status: "QUALIFIED", rewardId: null },
        orderBy: [{ qualifiedAt: "asc" }, { id: "asc" }],
        select: { id: true, referrerClientId: true },
      })
      const byMember = new Map<string, string[]>()
      for (const referral of counted) byMember.set(referral.referrerClientId, [...(byMember.get(referral.referrerClientId) || []), referral.id])
      // First the groups of friends that earn a reward now (the same rules as always)...
      const dueGroups: Array<{ member: { id: string; firstName: string; lastName: string; email: string }; batch: string[] }> = []
      for (const [memberId, referralIds] of byMember) {
        const member = await db.client.findFirst({
          where: { id: memberId, studioId, isActive: true },
          select: { id: true, firstName: true, lastName: true, email: true },
        })
        if (!member) continue
        // Extra rewards don't count toward the studio's most-rewards-per-member cap (and the cap
        // doesn't stop them either): only normal rewards are counted here.
        const rewardsGiven =
          (await db.clientReferralReward.count({ where: { studioId, clientId: memberId } })) -
          (program.maxRewardsPerMember === null ? 0 : await countExtraRewards(studioId, memberId))
        const due = referralRewardsDue({
          unrewardedQualified: referralIds.length,
          friendsPerReward: program.friendsPerReward,
          rewardsGiven,
          maxRewardsPerMember: program.maxRewardsPerMember,
        })
        for (let index = 0; index < due; index += 1) {
          dueGroups.push({ member, batch: referralIds.slice(index * program.friendsPerReward, (index + 1) * program.friendsPerReward) })
        }
      }
      // ...then which reward each group earns: always the normal reward (the member's version's while
      // a split test runs). If that can't be worked out, nobody is rewarded this run (never a wrong
      // reward): they are tried again next run, and the reward emails below still go.
      const rewardPlan = dueGroups.length
        ? await loadReferralRewardPlan(studioId, program).catch((error) => {
            summary.errors += 1
            console.error(`Referral rewards held back this run for studio ${studioId}:`, error)
            return null
          })
        : null
      if (rewardPlan) {
        for (const { member, batch } of dueGroups) {
          const choice = rewardPlan.rewardFor(member.id)
          const reward = await grantReward({ studioId, program, reward: choice, member, referralIds: batch, now })
          if (reward) summary.rewardsGiven += 1
        }
      }

      // 3. Extra rewards: once per friend who has counted and then bought one of the studio's class
      // packs or a membership (never a special offer), paid since the studio switched it on. Per
      // friend: groups don't apply, and the most-rewards-per-member cap neither counts nor blocks
      // it. Off (or before add_referral_extra_reward.sql): nothing is looked up or given. If it
      // can't be worked out this run, nobody gets one (never a wrong or second one): it is tried
      // again next run, and the reward emails below still go.
      const extrasDue = await loadExtraRewardsDue(studioId, program).catch((error) => {
        summary.errors += 1
        console.error(`Referral extra rewards held back this run for studio ${studioId}:`, error)
        return []
      })
      if (extrasDue.length) {
        const extraMembers = await db.client.findMany({
          where: { id: { in: [...new Set(extrasDue.map((extra) => extra.memberId))] }, studioId, isActive: true },
          select: { id: true, firstName: true, lastName: true, email: true },
        })
        const memberById = new Map(extraMembers.map((member) => [member.id, member]))
        for (const extra of extrasDue) {
          const member = memberById.get(extra.memberId)
          if (!member) continue
          const reward = await grantReward({ studioId, program, reward: extra, member, referralIds: [extra.referralId], extraForReferralId: extra.referralId, now })
          if (reward) summary.extraRewardsGiven += 1
        }
      }

      // 4. Reward emails not sent yet (a failed send is tried again on the next runs).
      const unsent = await db.clientReferralReward.findMany({
        where: { studioId, emailedAt: null, emailAttempts: { lt: REFERRAL_EMAIL_MAX_ATTEMPTS } },
        orderBy: { createdAt: "asc" },
        take: 50,
      })
      for (const reward of unsent) {
        // Claim this attempt first, so two runs at the same time never both send it.
        const claimed = await db.clientReferralReward.updateMany({
          where: { id: reward.id, emailedAt: null, emailAttempts: reward.emailAttempts },
          data: { emailAttempts: { increment: 1 } },
        })
        if (claimed.count !== 1) continue
        const sent = await sendRewardEmail(reward, program).catch((error) => {
          console.error("Referral reward email failed:", error)
          return false
        })
        if (!sent) continue
        await db.clientReferralReward.update({ where: { id: reward.id }, data: { emailedAt: new Date() } })
        summary.emailsSent += 1
      }
    } catch (error) {
      summary.errors += 1
      console.error(`Referral run failed for studio ${studioId}:`, error)
    }
  }
  return summary
}

function referralStatusLabel(
  referral: { status: string; reward: { code: string; used: boolean } | null; extraReward?: { code: string; used: boolean } | null },
  program: ReferralProgramSettings
) {
  if (referral.status === "JOINED") {
    return program.qualifyOn === "FIRST_PAYMENT" ? "Joined, not bought yet" : program.qualifyOn === "FIRST_CLASS" ? "Joined, no class yet" : "Joined, not booked yet"
  }
  const extra = referral.extraReward ? `, plus an extra reward ${referral.extraReward.used ? "used" : "sent"} (${referral.extraReward.code})` : ""
  if (referral.status === "QUALIFIED") return (program.friendsPerReward > 1 ? "Counted, waiting for more friends" : "Counted, reward on its way") + extra
  return (referral.reward?.used ? `Reward used (${referral.reward.code})` : `Reward sent (${referral.reward?.code || ""})`) + extra
}

/** The owner's view: the programme, totals, a row per member and the latest friends. */
export async function loadOwnerReferralOverview(studioId: string) {
  const [program, stored, friendChoices, friendOffers, links, referrals, rewards] = await Promise.all([
    loadReferralProgram(studioId),
    db.studioReferralProgram.findUnique({ where: { studioId }, select: { id: true } }),
    loadFriendPromotionChoices(studioId),
    loadFriendOfferChoices(studioId),
    db.clientReferralLink.findMany({ where: { studioId }, select: { clientId: true, opens: true } }),
    db.clientReferral.findMany({
      where: { studioId },
      orderBy: { joinedAt: "desc" },
      select: {
        id: true,
        status: true,
        joinedAt: true,
        rewardId: true,
        referrerClientId: true,
        referredClientId: true,
        referrer: { select: { id: true, firstName: true, lastName: true, email: true } },
        referred: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    }),
    db.clientReferralReward.findMany({
      where: { studioId },
      select: { id: true, clientId: true, code: true, promotion: { select: { redemptions: { where: { status: "REDEEMED" }, select: { id: true } } } } },
    }),
  ])
  const rewardById = new Map(rewards.map((reward) => [reward.id, { code: reward.code, used: reward.promotion.redemptions.length > 0, clientId: reward.clientId }]))
  // Extra rewards (a friend's first class pack or membership); none before their database update.
  // They are in "Rewards sent" and each member's rewards like any other reward.
  const extraRows = await db.clientReferralExtraReward.findMany({ where: { studioId }, select: { referralId: true, rewardId: true } }).catch((error) => {
    if (isMissingReferralTable(error)) return []
    throw error
  })
  const extraRewardByReferral = new Map(extraRows.map((row) => [row.referralId, row.rewardId]))

  const friendIds = referrals.map((referral) => referral.referredClientId)
  const payments = friendIds.length
    ? await db.payment.findMany({
        where: { studioId, clientId: { in: friendIds }, status: { in: [...PAID_STATUSES] } },
        select: { currency: true, amount: true, amountMinor: true, refunds: { where: { status: "SUCCEEDED" }, select: { amountMinor: true } } },
      })
    : []
  const money: Record<string, number> = {}
  for (const payment of payments) {
    const net = paymentAmountMinor(payment) - payment.refunds.reduce((sum, refund) => sum + refund.amountMinor, 0)
    if (net > 0) money[payment.currency.toLowerCase()] = (money[payment.currency.toLowerCase()] || 0) + net
  }

  const opensByMember = new Map(links.map((link) => [link.clientId, link.opens]))
  const members = new Map<string, { id: string; name: string; email: string; opens: number; joined: number; counted: number; rewards: number; used: number }>()
  for (const referral of referrals) {
    const entry = members.get(referral.referrerClientId) || {
      id: referral.referrer.id,
      name: personName(referral.referrer),
      email: referral.referrer.email,
      opens: opensByMember.get(referral.referrerClientId) || 0,
      joined: 0,
      counted: 0,
      rewards: 0,
      used: 0,
    }
    entry.joined += 1
    if (referral.status !== "JOINED") entry.counted += 1
    members.set(referral.referrerClientId, entry)
  }
  for (const reward of rewardById.values()) {
    const entry = members.get(reward.clientId)
    if (!entry) continue
    entry.rewards += 1
    if (reward.used) entry.used += 1
  }

  return {
    program,
    saved: Boolean(stored),
    offer: describeReferralOffer(program),
    friendPromotions: friendChoices,
    friendOffers,
    totals: {
      links: links.length,
      opens: links.reduce((sum, link) => sum + link.opens, 0),
      joined: referrals.length,
      counted: referrals.filter((referral) => referral.status !== "JOINED").length,
      rewards: rewards.length,
      used: [...rewardById.values()].filter((reward) => reward.used).length,
      money,
    },
    members: [...members.values()].sort((a, b) => b.counted - a.counted || b.joined - a.joined || a.name.localeCompare(b.name)),
    referrals: referrals.slice(0, 200).map((referral) => {
      const reward = referral.rewardId ? rewardById.get(referral.rewardId) || null : null
      const extraRewardId = extraRewardByReferral.get(referral.id)
      const extraReward = extraRewardId ? rewardById.get(extraRewardId) || null : null
      return {
        id: referral.id,
        joinedAt: referral.joinedAt.toISOString(),
        referrer: { id: referral.referrer.id, name: personName(referral.referrer) },
        friend: { id: referral.referred.id, name: personName(referral.referred) },
        status: referral.status,
        statusLabel: referralStatusLabel({ status: referral.status, reward, extraReward }, program),
      }
    }),
  }
}
