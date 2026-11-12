import { Prisma } from "@prisma/client"
import { db } from "./db"
import { paymentAmountMinor } from "./payment-receipts/receipt-format"
import type { ReferralProgramSettings } from "./referral-logic"
import {
  bestFriendTier,
  describeOfferForSetup,
  describeRewardChoice,
  emptySplitSide,
  friendPurchaseKind,
  friendPurchaseTier,
  memberRewardSetup,
  referralVersionFor,
  resolveReferralRewardOptions,
  rewardForTier,
  rewardSetupJson,
  rewardTiersJson,
  splitTestVerdict,
  versionASetup,
  type ReferralFriendTier,
  type ReferralRewardChoice,
  type ReferralRewardOptions,
  type ReferralRewardSetup,
  type ReferralRewardTiers,
  type ReferralSplitSide,
  type ReferralVersion,
} from "./referral-tiers"
import { classifyCustomerPurchase } from "./segment-purchases"

// Server side of Refer a friend's bigger rewards and split test. Everything here copes with the
// two new tables not being there yet (prisma/sql/add_referral_tiers_split_test.sql): the
// programme then works exactly as before. No studio login here (member routes load this file).

export const REFERRAL_EXTRAS_SCHEMA_PENDING_MESSAGE =
  "Bigger rewards and split tests need a database update before they can be used. Please contact CURRENT."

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

async function loadFriendPayments(studioId: string, friendIds: string[]): Promise<FriendPaymentRow[]> {
  if (friendIds.length === 0) return []
  const rows = await db.payment.findMany({
    where: { studioId, clientId: { in: friendIds }, status: { in: [...PAID_STATUSES] } },
    select: {
      clientId: true,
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

/** Each friend's best purchase so far (membership, then pack, then anything else). */
export async function loadFriendTiers(studioId: string, friendIds: string[]) {
  const kinds = new Map<string, string[]>()
  for (const payment of await loadFriendPayments(studioId, friendIds)) {
    const kind = purchaseKind(payment)
    if (kind) kinds.set(payment.clientId, [...(kinds.get(payment.clientId) || []), kind])
  }
  const tiers = new Map<string, ReferralFriendTier>()
  for (const friendId of friendIds) tiers.set(friendId, friendPurchaseTier(kinds.get(friendId) || []))
  return tiers
}

/**
 * For the timer: which reward each member gets for a group of friends. Without bigger rewards or a
 * test this is the studio's one reward, as before, and no purchases are looked up.
 */
export async function loadReferralRewardPlan(studioId: string, program: ReferralProgramSettings, friendIds: string[]) {
  const { options } = await loadReferralRewardOptions(studioId)
  const needsPurchases = Boolean(options.tiers) || Boolean(options.splitTest.active && options.splitTest.versionB?.tiers)
  const tiers = needsPurchases ? await loadFriendTiers(studioId, friendIds) : new Map<string, ReferralFriendTier>()
  return {
    options,
    rewardFor(memberId: string, friendIdsInGroup: string[]): { choice: ReferralRewardChoice; description: string; version: ReferralVersion | null } {
      const { version, setup } = memberRewardSetup(program, options, memberId)
      const tier = setup.tiers ? bestFriendTier(friendIdsInGroup.map((id) => tiers.get(id) || "BASE")) : "BASE"
      const choice = rewardForTier(setup, tier)
      return { choice, description: describeRewardChoice(choice), version }
    },
  }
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
 * Saves bigger rewards and Version B. When the database update hasn't run, settings that match how
 * things are today are quietly skipped, and anything else is refused (ReferralExtrasPendingError).
 */
export async function saveReferralRewardOptions(studioId: string, userId: string | null, form: ReferralRewardOptionsForm) {
  const data = {
    baseFreeClasses: form.baseFreeClasses,
    tiers: rewardTiersJson(form.tiers) ?? Prisma.DbNull,
    versionB: rewardSetupJson(form.versionB) ?? Prisma.DbNull,
    updatedById: userId,
  }
  try {
    const current = await db.studioReferralRewardOptions.findUnique({ where: { studioId }, select: { splitTestActive: true } })
    // A running test needs its Version B.
    if (current?.splitTestActive && !form.versionB) throw new ReferralExtrasInputError("End the split test before removing Version B.")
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
          ? { baseFreeClasses: versionB.base.freeClasses, tiers: rewardTiersJson(versionB.tiers) ?? Prisma.DbNull }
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
      select: { referrerClientId: true, referredClientId: true, rewardId: true },
    }),
    db.clientReferralVersion.findMany({ where: { studioId, testStartedAt: startedAt }, select: { version: true, opens: true } }),
  ])
  const sides: Record<ReferralVersion, ReferralSplitSide> = { A: emptySplitSide(), B: emptySplitSide() }
  for (const row of versionRows) {
    if ((row.version === "A" || row.version === "B") && row.opens > 0) sides[row.version].membersShared += 1
  }
  const friendVersion = new Map<string, ReferralVersion>()
  const rewardVersion = new Map<string, ReferralVersion>()
  for (const referral of referrals) {
    const version = referralVersionFor(referral.referrerClientId, startedAt)
    friendVersion.set(referral.referredClientId, version)
    sides[version].friendsJoined += 1
    if (referral.rewardId) rewardVersion.set(referral.rewardId, version)
  }

  const payments = await loadFriendPayments(studioId, [...friendVersion.keys()])
  const spent = new Map<string, number>()
  const bigBuyers = new Set<string>()
  for (const payment of payments) {
    const version = friendVersion.get(payment.clientId)
    if (!version) continue
    const net = paymentAmountMinor(payment) - payment.refunds.reduce((sum, refund) => sum + refund.amountMinor, 0)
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

/** Bigger rewards, Version B, what members read in each version and the test results. */
export async function loadReferralRewardOverview(studioId: string, program: ReferralProgramSettings) {
  // If the extras can't be read, the owner still sees the programme; the new controls stay hidden
  // (ready: false), so a save can't overwrite them.
  const { ready, options } = await loadReferralRewardOptions(studioId).catch((error) => {
    console.error("Failed to load referral reward options:", error)
    return { ready: false, options: resolveReferralRewardOptions(null) }
  })
  const a = versionASetup(program, options)
  const test = options.splitTest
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
