import { Prisma } from "@prisma/client"
import { db } from "./db"
import { paymentAmountMinor } from "./payment-receipts/receipt-format"
import type { ReferralProgramSettings } from "./referral-logic"
import {
  describeOfferForSetup,
  describeRewardChoice,
  emptySplitSide,
  extraRewardChoice,
  friendPurchaseKind,
  keepExtraRewardSince,
  memberExtraReward,
  memberRewardSetup,
  referralVersionFor,
  resolveReferralRewardOptions,
  rewardSetupJson,
  rewardTiersJson,
  splitTestVerdict,
  versionASetup,
  type ReferralRewardChoice,
  type ReferralRewardOptions,
  type ReferralRewardSetup,
  type ReferralRewardTiers,
  type ReferralSplitSide,
  type ReferralVersion,
} from "./referral-tiers"
import { classifyCustomerPurchase } from "./segment-purchases"

// Server side of Refer a friend's extra reward and split test. Everything here copes with the new
// tables not being there yet (prisma/sql/add_referral_tiers_split_test.sql and
// prisma/sql/add_referral_extra_reward.sql): the programme then works exactly as before, with no
// extra rewards. No studio login here (member routes load this file).

export const REFERRAL_EXTRAS_SCHEMA_PENDING_MESSAGE =
  "Extra rewards and split tests need a database update before they can be used. Please contact CURRENT."

/** Friend statuses that have counted (only these can earn the extra reward). */
const COUNTED_STATUSES = ["QUALIFIED", "REWARDED"] as const

const PAID_STATUSES = ["SUCCEEDED", "PARTIALLY_REFUNDED"] as const

// The same check as isMissingReferralTable in referrals.ts (kept here so the two files don't import each other).
function isMissingTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021") return true
  return error.code === "P2010" && (error.meta as { code?: string } | undefined)?.code === "42P01"
}

export class ReferralExtrasPendingError extends Error {
  constructor() {
    super(REFERRAL_EXTRAS_SCHEMA_PENDING_MESSAGE)
  }
}

export class ReferralExtrasInputError extends Error {}

/** The studio's bigger rewards and split test; `ready` is false until the database update has run. */
export async function loadReferralRewardOptions(studioId: string): Promise<{ ready: boolean; options: ReferralRewardOptions }> {
  try {
    const stored = await db.studioReferralRewardOptions.findUnique({ where: { studioId } })
    return { ready: true, options: resolveReferralRewardOptions(stored) }
  } catch (error) {
    if (!isMissingTable(error)) throw error
    return { ready: false, options: resolveReferralRewardOptions(null) }
  }
}

/**
 * The reward set-up a member is on (their version while a test runs). Never throws: if the extras
 * can't be read, the member's box shows the studio's normal reward rather than an error.
 */
export async function loadMemberRewardSetup(studioId: string, program: ReferralProgramSettings, clientId: string) {
  const options = await loadReferralRewardOptions(studioId)
    .then((loaded) => loaded.options)
    .catch((error) => {
      console.error("Failed to load referral reward options for a member:", error)
      return resolveReferralRewardOptions(null)
    })
  return { options, ...memberRewardSetup(program, options, clientId) }
}

/**
 * While a test runs, writes the member's version on their link (and counts an open). A row from an
 * earlier test is replaced. Never throws: links, sign-ups and the member's box must not fail.
 */
export async function recordReferralVersionUse(input: {
  studioId: string
  link: { id: string; clientId: string }
  options?: ReferralRewardOptions
  opened?: boolean
}) {
  try {
    const options = input.options || (await loadReferralRewardOptions(input.studioId)).options
    const test = options.splitTest
    if (!test.active || !test.startedAt) return null
    const version = referralVersionFor(input.link.clientId, test.startedAt)
    const existing = await db.clientReferralVersion.findUnique({ where: { linkId: input.link.id }, select: { testStartedAt: true } })
    if (existing && existing.testStartedAt.getTime() === test.startedAt.getTime()) {
      if (input.opened) await db.clientReferralVersion.update({ where: { linkId: input.link.id }, data: { opens: { increment: 1 } } })
      return version
    }
    const data = { version, testStartedAt: test.startedAt, opens: input.opened ? 1 : 0 }
    await db.clientReferralVersion.upsert({
      where: { linkId: input.link.id },
      create: { linkId: input.link.id, clientId: input.link.clientId, studioId: input.studioId, ...data },
      update: data,
    })
    return version
  } catch (error) {
    // Missing table: before the database update. P2002: the same link was written by another
    // request at the same moment (the version is the same either way).
    const raced = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
    if (!isMissingTable(error) && !raced) console.error("Failed to record referral split test version:", error)
    return null
  }
}

type FriendPaymentRow = {
  clientId: string
  createdAt: Date
  settledAt: Date | null
  status: string
  origin: string
  currency: string
  amount: number
  amountMinor: number | null
  bookingSettlementPlan: Prisma.JsonValue
  /** Paid for a special offer link (the friend's "2 weeks unlimited"), not one of the studio's packs. */
  fromSpecialOffer: boolean
  refunds: Array<{ amountMinor: number }>
}

function planText(plan: Prisma.JsonValue, key: string) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return null
  const value = (plan as Record<string, unknown>)[key]
  return typeof value === "string" ? value : null
}

/** What a paid Payment was for, the same way customer groups and email sales read it. */
function purchaseKind(payment: Pick<FriendPaymentRow, "status" | "origin" | "bookingSettlementPlan" | "fromSpecialOffer">) {
  return friendPurchaseKind(
    classifyCustomerPurchase({
      status: payment.status,
      origin: payment.origin,
      bookingType: planText(payment.bookingSettlementPlan, "bookingType"),
      kind: planText(payment.bookingSettlementPlan, "kind"),
      purchaseKind: planText(payment.bookingSettlementPlan, "purchaseKind"),
      action: planText(payment.bookingSettlementPlan, "action"),
    }),
    payment.fromSpecialOffer
  )
}

/** The friends' paid payments (fully refunded ones have another status). `paidSince`: only from then on. */
async function loadFriendPayments(studioId: string, friendIds: string[], paidSince?: Date): Promise<FriendPaymentRow[]> {
  if (friendIds.length === 0) return []
  const rows = await db.payment.findMany({
    where: {
      studioId,
      clientId: { in: friendIds },
      status: { in: [...PAID_STATUSES] },
      ...(paidSince ? { OR: [{ createdAt: { gte: paidSince } }, { settledAt: { gte: paidSince } }] } : {}),
    },
    select: {
      clientId: true,
      createdAt: true,
      settledAt: true,
      status: true,
      origin: true,
      currency: true,
      amount: true,
      amountMinor: true,
      bookingSettlementPlan: true,
      specialOfferRedemption: { select: { id: true } },
      refunds: { where: { status: "SUCCEEDED" }, select: { amountMinor: true } },
    },
  })
  return rows.map(({ specialOfferRedemption, ...row }) => ({
    ...row,
    status: String(row.status),
    origin: String(row.origin),
    fromSpecialOffer: Boolean(specialOfferRedemption),
  }))
}

function netMinor(payment: Pick<FriendPaymentRow, "amount" | "amountMinor" | "refunds">) {
  return paymentAmountMinor(payment) - payment.refunds.reduce((sum, refund) => sum + refund.amountMinor, 0)
}

/**
 * For the timer: which reward each member gets for a group of friends. It is always the normal
 * reward (the member's version's, while a split test runs); the extra reward is separate
 * (loadExtraRewardsDue). No purchases are looked up here.
 */
export async function loadReferralRewardPlan(studioId: string, program: ReferralProgramSettings) {
  const { options } = await loadReferralRewardOptions(studioId)
  return {
    options,
    rewardFor(memberId: string): { choice: ReferralRewardChoice; description: string; version: ReferralVersion | null } {
      const { version, setup } = memberRewardSetup(program, options, memberId)
      return { choice: setup.base, description: describeRewardChoice(setup.base), version }
    },
  }
}

/** Whether the extra reward table is there (prisma/sql/add_referral_extra_reward.sql has run). */
export async function extraRewardTableReady(studioId: string) {
  try {
    await db.clientReferralExtraReward.findFirst({ where: { studioId }, select: { id: true } })
    return true
  } catch (error) {
    if (isMissingTable(error)) return false
    throw error
  }
}

export type ReferralExtraRewardDue = {
  referralId: string
  memberId: string
  friendId: string
  choice: ReferralRewardChoice
  description: string
  version: ReferralVersion | null
}

/**
 * For the timer: friends who have counted and have now bought one of the studio's class packs or a
 * membership (special offers never count), paid at or after the moment the member's version's extra
 * reward was switched on, and have not earned an extra reward yet. One per friend, ever: the unique
 * referralId on ClientReferralExtraReward is what finally stops a second one when runs overlap.
 * Returns nothing (no lookups at all) when no extra reward is on, and nothing before
 * add_referral_extra_reward.sql has run. Groups (friendsPerReward) and the most-rewards-per-member
 * cap don't apply to it.
 */
export async function loadExtraRewardsDue(studioId: string, program: ReferralProgramSettings, limit = 200): Promise<ReferralExtraRewardDue[]> {
  const { ready, options } = await loadReferralRewardOptions(studioId)
  if (!ready) return []
  const anyOn = Boolean(options.tiers) || Boolean(options.splitTest.active && options.splitTest.versionB?.tiers)
  if (!anyOn) return []

  let given: Array<{ referralId: string }>
  try {
    given = await db.clientReferralExtraReward.findMany({ where: { studioId }, select: { referralId: true } })
  } catch (error) {
    // Before the database update: extra rewards are off.
    if (isMissingTable(error)) return []
    throw error
  }
  const done = new Set(given.map((row) => row.referralId))
  const counted = await db.clientReferral.findMany({
    where: { studioId, status: { in: [...COUNTED_STATUSES] } },
    orderBy: [{ qualifiedAt: "asc" }, { id: "asc" }],
    select: { id: true, referrerClientId: true, referredClientId: true },
  })
  const candidates = counted
    .filter((referral) => !done.has(referral.id))
    .map((referral) => ({ referral, extra: memberExtraReward(program, options, referral.referrerClientId) }))
    .filter((candidate) => candidate.extra.tiers && candidate.extra.since)
  if (candidates.length === 0) return []

  const earliest = new Date(Math.min(...candidates.map((candidate) => candidate.extra.since!.getTime())))
  const payments = await loadFriendPayments(studioId, [...new Set(candidates.map((candidate) => candidate.referral.referredClientId))], earliest)
  const purchasesByFriend = new Map<string, Array<{ kind: string | null; paidAt: Date; netMinor: number }>>()
  for (const payment of payments) {
    const list = purchasesByFriend.get(payment.clientId) || []
    // Gifts read as "gift" and special offers as "offer", so neither counts.
    list.push({ kind: purchaseKind(payment), paidAt: payment.settledAt ?? payment.createdAt, netMinor: netMinor(payment) })
    purchasesByFriend.set(payment.clientId, list)
  }

  const due: ReferralExtraRewardDue[] = []
  for (const { referral, extra } of candidates) {
    const earned = extraRewardChoice(extra.tiers, extra.since, purchasesByFriend.get(referral.referredClientId) || [])
    if (!earned) continue
    due.push({
      referralId: referral.id,
      memberId: referral.referrerClientId,
      friendId: referral.referredClientId,
      choice: earned.choice,
      description: describeRewardChoice(earned.choice),
      version: extra.version,
    })
    if (due.length >= limit) break
  }
  return due
}

// --- The owner's settings ------------------------------------------------------------------------

export type ReferralRewardOptionsForm = {
  baseFreeClasses: number
  tiers: ReferralRewardTiers | null
  versionB: ReferralRewardSetup | null
}

function isDefaultOptions(form: ReferralRewardOptionsForm) {
  return form.baseFreeClasses === 1 && !form.tiers && !form.versionB
}

/**
 * Saves the extra reward and Version B. When the database update hasn't run, settings that match how
 * things are today are quietly skipped, and anything else is refused (ReferralExtrasPendingError).
 * The moment an extra reward is switched on from off is kept with it, so only friends' payments from
 * then on count; changing which reward it is keeps that moment.
 */
export async function saveReferralRewardOptions(studioId: string, userId: string | null, form: ReferralRewardOptionsForm, now = new Date()) {
  try {
    const current = await db.studioReferralRewardOptions.findUnique({ where: { studioId } })
    // A running test needs its Version B.
    if (current?.splitTestActive && !form.versionB) throw new ReferralExtrasInputError("End the split test before removing Version B.")
    const before = resolveReferralRewardOptions(current)
    const tiers = keepExtraRewardSince(form.tiers, before.tiers, now)
    const versionB = form.versionB ? { base: form.versionB.base, tiers: keepExtraRewardSince(form.versionB.tiers, before.splitTest.versionB?.tiers ?? null, now) } : null
    // Switching an extra reward on needs its own table (add_referral_extra_reward.sql).
    const turningOn = (tiers && !before.tiers) || (versionB?.tiers && !before.splitTest.versionB?.tiers)
    if (turningOn && !(await extraRewardTableReady(studioId))) throw new ReferralExtrasPendingError()
    const data = {
      baseFreeClasses: form.baseFreeClasses,
      tiers: rewardTiersJson(tiers) ?? Prisma.DbNull,
      versionB: rewardSetupJson(versionB) ?? Prisma.DbNull,
      updatedById: userId,
    }
    await db.studioReferralRewardOptions.upsert({ where: { studioId }, create: { studioId, ...data }, update: data })
  } catch (error) {
    if (!isMissingTable(error)) throw error
    if (!isDefaultOptions(form)) throw new ReferralExtrasPendingError()
  }
}

export async function startReferralSplitTest(studioId: string, userId: string | null, now = new Date()) {
  const [program, stored] = await Promise.all([
    db.studioReferralProgram.findUnique({ where: { studioId }, select: { id: true } }),
    db.studioReferralRewardOptions.findUnique({ where: { studioId } }).catch((error) => {
      if (isMissingTable(error)) throw new ReferralExtrasPendingError()
      throw error
    }),
  ])
  if (!program) throw new ReferralExtrasInputError("Save your programme first.")
  const options = resolveReferralRewardOptions(stored)
  if (!options.splitTest.versionB) throw new ReferralExtrasInputError("Set up and save Version B first.")
  if (options.splitTest.active) return
  await db.studioReferralRewardOptions.update({
    where: { studioId },
    data: { splitTestActive: true, splitTestStartedAt: now, splitTestEndedAt: null, splitTestWinner: null, updatedById: userId },
  })
}

/** Ends the test: the winner becomes everyone's programme (Version B is copied into the programme). */
export async function endReferralSplitTest(studioId: string, userId: string | null, winner: ReferralVersion, now = new Date()) {
  const stored = await db.studioReferralRewardOptions.findUnique({ where: { studioId } }).catch((error) => {
    if (isMissingTable(error)) throw new ReferralExtrasPendingError()
    throw error
  })
  const options = resolveReferralRewardOptions(stored)
  if (!stored?.splitTestActive) throw new ReferralExtrasInputError("There is no split test running.")
  const versionB = options.splitTest.versionB
  // Version B's extra reward becomes everyone's: for members who were on A it starts now (never backdated).
  const winnerTiers = versionB ? keepExtraRewardSince(versionB.tiers, options.tiers, now) : null
  await db.$transaction(async (tx) => {
    if (winner === "B" && versionB) {
      await tx.studioReferralProgram.update({
        where: { studioId },
        data: {
          rewardType: versionB.base.rewardType,
          rewardPercentOff: versionB.base.rewardPercentOff,
          rewardAppliesTo: versionB.base.rewardType === "FREE_CLASS" ? ["SINGLE"] : versionB.base.rewardAppliesTo,
          updatedById: userId,
        },
        select: { id: true },
      })
    }
    await tx.studioReferralRewardOptions.update({
      where: { studioId },
      data: {
        ...(winner === "B" && versionB
          ? { baseFreeClasses: versionB.base.freeClasses, tiers: rewardTiersJson(winnerTiers) ?? Prisma.DbNull }
          : {}),
        splitTestActive: false,
        splitTestEndedAt: now,
        splitTestWinner: winner,
        updatedById: userId,
      },
    })
  })
}

// --- The owner's screen ----------------------------------------------------------------------

async function loadSplitTestResults(studioId: string, startedAt: Date, endedAt: Date | null) {
  const joined = endedAt ? { gte: startedAt, lte: endedAt } : { gte: startedAt }
  const [referrals, versionRows] = await Promise.all([
    db.clientReferral.findMany({
      where: { studioId, joinedAt: joined },
      select: { id: true, referrerClientId: true, referredClientId: true, rewardId: true },
    }),
    db.clientReferralVersion.findMany({ where: { studioId, testStartedAt: startedAt }, select: { version: true, opens: true } }),
  ])
  const sides: Record<ReferralVersion, ReferralSplitSide> = { A: emptySplitSide(), B: emptySplitSide() }
  for (const row of versionRows) {
    if ((row.version === "A" || row.version === "B") && row.opens > 0) sides[row.version].membersShared += 1
  }
  const friendVersion = new Map<string, ReferralVersion>()
  const rewardVersion = new Map<string, ReferralVersion>()
  const referralVersion = new Map<string, ReferralVersion>()
  for (const referral of referrals) {
    const version = referralVersionFor(referral.referrerClientId, startedAt)
    friendVersion.set(referral.referredClientId, version)
    referralVersion.set(referral.id, version)
    sides[version].friendsJoined += 1
    if (referral.rewardId) rewardVersion.set(referral.rewardId, version)
  }
  // "Rewards given" counts extra rewards too (none before add_referral_extra_reward.sql has run).
  const extraRows = referralVersion.size
    ? await db.clientReferralExtraReward
        .findMany({ where: { studioId, referralId: { in: [...referralVersion.keys()] } }, select: { referralId: true, rewardId: true } })
        .catch((error) => {
          if (isMissingTable(error)) return []
          throw error
        })
    : []
  for (const row of extraRows) {
    const version = referralVersion.get(row.referralId)
    if (version) rewardVersion.set(row.rewardId, version)
  }

  const payments = await loadFriendPayments(studioId, [...friendVersion.keys()])
  const spent = new Map<string, number>()
  const bigBuyers = new Set<string>()
  for (const payment of payments) {
    const version = friendVersion.get(payment.clientId)
    if (!version) continue
    const net = netMinor(payment)
    if (net > 0) {
      const currency = payment.currency.toLowerCase()
      sides[version].money[currency] = (sides[version].money[currency] || 0) + net
      spent.set(payment.clientId, (spent.get(payment.clientId) || 0) + net)
    }
    const kind = purchaseKind(payment)
    if (kind === "pack" || kind === "membership") bigBuyers.add(payment.clientId)
  }
  for (const [friendId, version] of friendVersion) {
    if ((spent.get(friendId) || 0) > 0) sides[version].friendsBought += 1
    if (bigBuyers.has(friendId)) sides[version].friendsBoughtPackOrMembership += 1
  }

  const rewardIds = [...rewardVersion.keys()]
  const rewards = rewardIds.length
    ? await db.clientReferralReward.findMany({
        where: { studioId, id: { in: rewardIds } },
        select: { id: true, promotion: { select: { redemptions: { where: { status: "REDEEMED" }, select: { id: true }, take: 1 } } } },
      })
    : []
  for (const reward of rewards) {
    const version = rewardVersion.get(reward.id)
    if (!version) continue
    sides[version].rewardsGiven += 1
    if (reward.promotion.redemptions.length > 0) sides[version].rewardsUsed += 1
  }
  return { A: sides.A, B: sides.B, verdict: splitTestVerdict(sides.A, sides.B) }
}

function choiceView(choice: ReferralRewardChoice | null) {
  return choice ? { ...choice, rewardAppliesTo: [...choice.rewardAppliesTo], label: describeRewardChoice(choice) } : null
}

function setupView(setup: ReferralRewardSetup | null) {
  return setup ? { base: choiceView(setup.base)!, tiers: setup.tiers ? { pack: choiceView(setup.tiers.pack), membership: choiceView(setup.tiers.membership) } : null } : null
}

/** The extra reward, Version B, what members read in each version and the test results. */
export async function loadReferralRewardOverview(studioId: string, program: ReferralProgramSettings) {
  // If the extras can't be read, the owner still sees the programme; the new controls stay hidden
  // (ready: false), so a save can't overwrite them.
  const { ready, options } = await loadReferralRewardOptions(studioId).catch((error) => {
    console.error("Failed to load referral reward options:", error)
    return { ready: false, options: resolveReferralRewardOptions(null) }
  })
  const a = versionASetup(program, options)
  const test = options.splitTest
  // The extra reward's own table: until it is there the owner can't switch the extra reward on.
  const extraRewardsReady = ready
    ? await extraRewardTableReady(studioId).catch((error) => {
        console.error("Failed to check the referral extra reward table:", error)
        return false
      })
    : false
  // The results box is extra: if it can't be worked out, the rest of the screen still loads.
  const results =
    ready && test.startedAt
      ? await loadSplitTestResults(studioId, test.startedAt, test.active ? null : test.endedAt).catch((error) => {
          console.error("Failed to load referral split test results:", error)
          return null
        })
      : null
  return {
    ready,
    extraRewardsReady,
    baseFreeClasses: options.baseFreeClasses,
    tiers: setupView(a)!.tiers,
    versionB: setupView(test.versionB),
    offerA: describeOfferForSetup(program, a),
    offerB: test.versionB ? describeOfferForSetup(program, test.versionB) : null,
    splitTest: {
      active: test.active,
      startedAt: test.startedAt?.toISOString() || null,
      endedAt: test.endedAt?.toISOString() || null,
      winner: test.winner,
    },
    results,
  }
}
