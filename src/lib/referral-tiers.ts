import { createHash } from "node:crypto"
import {
  describeReferralOffer,
  describeReferralReward,
  REFERRAL_PURCHASE_TYPES,
  REFERRAL_REWARD_TYPES,
  ReferralInputError,
  type ReferralProgramSettings,
  type ReferralPurchaseType,
  type ReferralRewardTypeValue,
} from "./referral-logic"

// Refer a friend, bigger rewards and the split test (Nov 2026). Pure rules, no database.
//
// Bigger rewards: the studio can give a different reward when the friend buys a class pack or a
// membership than when they only book or buy a single class or the intro offer. The reward is
// decided when it is given (the timer, every 10 minutes): the friend's best purchase so far picks
// the tier (membership, then pack, then everything else). A friend who books a drop-in and is
// rewarded before buying a membership does not top the reward up later. When one reward needs
// several friends, the best purchase among those friends counts.
//
// Split test: Version A is the studio's normal programme; Version B is a second reward set-up.
// Each member is put in A or B 50/50 from their id and the test's start time, so it never changes
// during a test, and it is written on their link the first time it is used. Only the reward
// differs between versions; who counts, how many friends, how long a reward lasts and the
// messages stay the same, so the results compare the reward alone.

export const REFERRAL_VERSIONS = ["A", "B"] as const
export type ReferralVersion = (typeof REFERRAL_VERSIONS)[number]
export const REFERRAL_MAX_FREE_CLASSES = 5
/** Below this many friends joined on either side the results box says "too early to tell". */
export const REFERRAL_SPLIT_TEST_MIN_FRIENDS = 20

/** One reward: free class(es) or a % off code, as the member's one-use code. */
export type ReferralRewardChoice = {
  rewardType: ReferralRewardTypeValue
  rewardPercentOff: number | null
  rewardAppliesTo: ReferralPurchaseType[]
  /** Free classes only: how many classes the code covers (1 = today's free class). */
  freeClasses: number
}

/** Bigger rewards: null for a tier means "the same as the normal reward". */
export type ReferralRewardTiers = { pack: ReferralRewardChoice | null; membership: ReferralRewardChoice | null }

/** A full reward set-up: the normal reward, and optional bigger rewards for packs/memberships. */
export type ReferralRewardSetup = { base: ReferralRewardChoice; tiers: ReferralRewardTiers | null }

export type ReferralSplitTest = {
  active: boolean
  startedAt: Date | null
  endedAt: Date | null
  winner: ReferralVersion | null
  versionB: ReferralRewardSetup | null
}

export type ReferralRewardOptions = {
  /** Version A's free classes for the normal reward (the programme row has no column for it). */
  baseFreeClasses: number
  /** Version A's bigger rewards; null = one reward for everything (how every studio starts). */
  tiers: ReferralRewardTiers | null
  splitTest: ReferralSplitTest
}

export const DEFAULT_REFERRAL_REWARD_OPTIONS: ReferralRewardOptions = {
  baseFreeClasses: 1,
  tiers: null,
  splitTest: { active: false, startedAt: null, endedAt: null, winner: null, versionB: null },
}

/** What the friend bought that decides the reward. */
export type ReferralFriendTier = "BASE" | "PACK" | "MEMBERSHIP"

// --- Reading what is stored ---------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function clampFreeClasses(value: unknown) {
  const number = Number(value)
  return Number.isInteger(number) && number >= 1 && number <= REFERRAL_MAX_FREE_CLASSES ? number : 1
}

/** A stored reward (JSON), or null when it can't be read. */
export function resolveRewardChoice(value: unknown): ReferralRewardChoice | null {
  if (!isRecord(value)) return null
  const rewardType = REFERRAL_REWARD_TYPES.find((type) => type === value.rewardType)
  if (!rewardType) return null
  if (rewardType === "FREE_CLASS") {
    return { rewardType, rewardPercentOff: null, rewardAppliesTo: ["SINGLE"], freeClasses: clampFreeClasses(value.freeClasses) }
  }
  const percent = Number(value.rewardPercentOff)
  if (!Number.isFinite(percent) || percent < 1 || percent > 99) return null
  const appliesTo = (Array.isArray(value.rewardAppliesTo) ? value.rewardAppliesTo : []).filter(
    (type, index, list): type is ReferralPurchaseType => (REFERRAL_PURCHASE_TYPES as readonly unknown[]).includes(type) && list.indexOf(type) === index
  )
  return { rewardType, rewardPercentOff: percent, rewardAppliesTo: appliesTo.length ? appliesTo : [...REFERRAL_PURCHASE_TYPES], freeClasses: 1 }
}

export function resolveRewardTiers(value: unknown): ReferralRewardTiers | null {
  if (!isRecord(value)) return null
  const pack = resolveRewardChoice(value.pack)
  const membership = resolveRewardChoice(value.membership)
  return pack || membership ? { pack, membership } : null
}

export function resolveRewardSetup(value: unknown): ReferralRewardSetup | null {
  if (!isRecord(value)) return null
  const base = resolveRewardChoice(value.base)
  return base ? { base, tiers: resolveRewardTiers(value.tiers) } : null
}

function version(value: unknown): ReferralVersion | null {
  return REFERRAL_VERSIONS.find((item) => item === value) ?? null
}

/** The stored options row (or none: the database update hasn't run, or the studio never set them). */
export function resolveReferralRewardOptions(
  stored:
    | {
        baseFreeClasses?: number | null
        tiers?: unknown
        versionB?: unknown
        splitTestActive?: boolean | null
        splitTestStartedAt?: Date | null
        splitTestEndedAt?: Date | null
        splitTestWinner?: string | null
      }
    | null
    | undefined
): ReferralRewardOptions {
  if (!stored) return { ...DEFAULT_REFERRAL_REWARD_OPTIONS, splitTest: { ...DEFAULT_REFERRAL_REWARD_OPTIONS.splitTest } }
  const versionB = resolveRewardSetup(stored.versionB)
  const startedAt = stored.splitTestStartedAt ?? null
  return {
    baseFreeClasses: clampFreeClasses(stored.baseFreeClasses),
    tiers: resolveRewardTiers(stored.tiers),
    splitTest: {
      // A test can only run with a start time and a Version B to compare against.
      active: stored.splitTestActive === true && Boolean(startedAt) && Boolean(versionB),
      startedAt,
      endedAt: stored.splitTestEndedAt ?? null,
      winner: version(stored.splitTestWinner),
      versionB,
    },
  }
}

// --- Who gets what ------------------------------------------------------------------------------

/** Version A: the studio's programme as it is today, plus any bigger rewards. */
export function versionASetup(program: Pick<ReferralProgramSettings, "rewardType" | "rewardPercentOff" | "rewardAppliesTo">, options: ReferralRewardOptions): ReferralRewardSetup {
  const free = program.rewardType === "FREE_CLASS"
  return {
    base: {
      rewardType: program.rewardType,
      rewardPercentOff: free ? null : program.rewardPercentOff,
      rewardAppliesTo: free ? ["SINGLE"] : [...program.rewardAppliesTo],
      freeClasses: free ? options.baseFreeClasses : 1,
    },
    tiers: options.tiers,
  }
}

/** A member's version in a test: half of members get A and half B, the same answer every time. */
export function referralVersionFor(clientId: string, testStartedAt: Date): ReferralVersion {
  const digest = createHash("sha256").update(`${testStartedAt.toISOString()}:${clientId}`).digest()
  return digest[0] % 2 === 0 ? "A" : "B"
}

/** The reward set-up a member is on now, and their version while a test runs (null otherwise). */
export function memberRewardSetup(
  program: Pick<ReferralProgramSettings, "rewardType" | "rewardPercentOff" | "rewardAppliesTo">,
  options: ReferralRewardOptions,
  clientId: string
): { version: ReferralVersion | null; setup: ReferralRewardSetup } {
  const a = versionASetup(program, options)
  const test = options.splitTest
  if (!test.active || !test.startedAt || !test.versionB) return { version: null, setup: a }
  const memberVersion = referralVersionFor(clientId, test.startedAt)
  return { version: memberVersion, setup: memberVersion === "B" ? test.versionB : a }
}

/**
 * What one of a friend's payments counts as for bigger rewards. A special offer (the "2 weeks
 * unlimited" a friend's link opens) is sold as a pack underneath, but to the studio it is an offer,
 * not one of its class packs: it earns the normal reward.
 */
export function friendPurchaseKind(kind: string | null | undefined, fromSpecialOffer: boolean) {
  if (!kind) return null
  return fromSpecialOffer ? "offer" : kind
}

/** The friend's best purchase so far: a membership beats a pack beats anything else. */
export function friendPurchaseTier(kinds: ReadonlyArray<string | null | undefined>): ReferralFriendTier {
  if (kinds.includes("membership")) return "MEMBERSHIP"
  if (kinds.includes("pack")) return "PACK"
  return "BASE"
}

/** The best tier among several friends (one reward for a group of friends). */
export function bestFriendTier(tiers: readonly ReferralFriendTier[]): ReferralFriendTier {
  if (tiers.includes("MEMBERSHIP")) return "MEMBERSHIP"
  if (tiers.includes("PACK")) return "PACK"
  return "BASE"
}

/** The reward to give for a friend's tier: the bigger reward when set, otherwise the normal one. */
export function rewardForTier(setup: ReferralRewardSetup, tier: ReferralFriendTier): ReferralRewardChoice {
  if (tier === "MEMBERSHIP" && setup.tiers?.membership) return setup.tiers.membership
  if (tier === "PACK" && setup.tiers?.pack) return setup.tiers.pack
  return setup.base
}

// --- Words ---------------------------------------------------------------------------------------

/** "a free class", "2 free classes", "20% off" or "25% off class packs and memberships". */
export function describeRewardChoice(choice: ReferralRewardChoice) {
  if (choice.rewardType === "FREE_CLASS" && choice.freeClasses > 1) return `${choice.freeClasses} free classes`
  return describeReferralReward(choice)
}

/** {{reward}} in the share message: the normal reward, and the bigger ones when there are any. */
export function describeRewardSetup(setup: ReferralRewardSetup) {
  const base = describeRewardChoice(setup.base)
  const extras: string[] = []
  // "Regular": a special offer link is not one of the studio's class packs and earns the normal reward.
  if (setup.tiers?.pack) extras.push(`${describeRewardChoice(setup.tiers.pack)} if they buy a regular class pack`)
  if (setup.tiers?.membership) extras.push(`${describeRewardChoice(setup.tiers.membership)} if they buy a membership`)
  return extras.length ? `${base} (${extras.join(", or ")})` : base
}

/** The sentence members read. With no bigger rewards it is exactly today's sentence. */
export function describeOfferForSetup(program: ReferralProgramSettings, setup: ReferralRewardSetup) {
  const base = setup.base
  const sentence = describeReferralOffer({ ...program, rewardType: base.rewardType, rewardPercentOff: base.rewardPercentOff, rewardAppliesTo: base.rewardAppliesTo })
  const withBase = base.rewardType === "FREE_CLASS" && base.freeClasses > 1 ? sentence.replace("you get a free class.", `you get ${base.freeClasses} free classes.`) : sentence
  const who = program.friendsPerReward === 1 ? "they buy" : "one of them buys"
  const extras: string[] = []
  if (setup.tiers?.pack) extras.push(`If ${who} a regular class pack, you get ${describeRewardChoice(setup.tiers.pack)} instead.`)
  if (setup.tiers?.membership) extras.push(`If ${who} a membership, you get ${describeRewardChoice(setup.tiers.membership)} instead.`)
  return [withBase, ...extras].join(" ")
}

// --- The studio's form ---------------------------------------------------------------------------

function wholeNumber(value: unknown, label: string, min: number, max: number) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new ReferralInputError(`${label} must be a whole number from ${min} to ${max}.`)
  }
  return number
}

/** One reward from the form ({ rewardType, rewardPercentOff, rewardAppliesTo, freeClasses }). */
export function parseRewardChoiceForm(value: unknown, label: string): ReferralRewardChoice {
  const body = isRecord(value) ? value : {}
  const rewardType = REFERRAL_REWARD_TYPES.find((type) => type === body.rewardType)
  if (!rewardType) throw new ReferralInputError(`Choose ${label}: free classes or a % off code.`)
  if (rewardType === "FREE_CLASS") {
    const freeClasses = body.freeClasses === undefined || body.freeClasses === null || body.freeClasses === "" ? 1 : wholeNumber(body.freeClasses, `Free classes for ${label}`, 1, REFERRAL_MAX_FREE_CLASSES)
    return { rewardType, rewardPercentOff: null, rewardAppliesTo: ["SINGLE"], freeClasses }
  }
  const rewardPercentOff = wholeNumber(body.rewardPercentOff, `The % off for ${label}`, 1, 99)
  const rewardAppliesTo = (Array.isArray(body.rewardAppliesTo) ? body.rewardAppliesTo : []).filter(
    (type, index, list): type is ReferralPurchaseType => (REFERRAL_PURCHASE_TYPES as readonly unknown[]).includes(type) && list.indexOf(type) === index
  )
  if (rewardAppliesTo.length === 0) throw new ReferralInputError(`Tick at least one thing the % off for ${label} can be used on.`)
  return { rewardType, rewardPercentOff, rewardAppliesTo, freeClasses: 1 }
}

/** Bigger rewards from the form: { on, pack: choice | null, membership: choice | null }. */
export function parseRewardTiersForm(value: unknown, label = "the bigger reward"): ReferralRewardTiers | null {
  if (!isRecord(value) || value.on !== true) return null
  const pack = value.pack ? parseRewardChoiceForm(value.pack, `${label} for a class pack`) : null
  const membership = value.membership ? parseRewardChoiceForm(value.membership, `${label} for a membership`) : null
  if (!pack && !membership) throw new ReferralInputError("Choose a bigger reward for a class pack or a membership, or turn bigger rewards off.")
  return { pack, membership }
}

/** Version B from the form: { base: choice, tiers: { on, pack, membership } }. */
export function parseRewardSetupForm(value: unknown): ReferralRewardSetup {
  const body = isRecord(value) ? value : {}
  return { base: parseRewardChoiceForm(body.base, "Version B's reward"), tiers: parseRewardTiersForm(body.tiers, "Version B's bigger reward") }
}

/** How a reward choice is kept in the database (JSON). */
export function rewardChoiceJson(choice: ReferralRewardChoice) {
  return { rewardType: choice.rewardType, rewardPercentOff: choice.rewardPercentOff, rewardAppliesTo: [...choice.rewardAppliesTo], freeClasses: choice.freeClasses }
}

export function rewardTiersJson(tiers: ReferralRewardTiers | null) {
  if (!tiers) return null
  return { pack: tiers.pack ? rewardChoiceJson(tiers.pack) : null, membership: tiers.membership ? rewardChoiceJson(tiers.membership) : null }
}

export function rewardSetupJson(setup: ReferralRewardSetup | null) {
  if (!setup) return null
  return { base: rewardChoiceJson(setup.base), tiers: rewardTiersJson(setup.tiers) }
}

// --- Split test results ----------------------------------------------------------------------

export type ReferralSplitSide = {
  /** Members whose link was opened at least once during the test. */
  membersShared: number
  friendsJoined: number
  friendsBought: number
  friendsBoughtPackOrMembership: number
  /** Money friends spent, after refunds, in minor units per currency. */
  money: Record<string, number>
  rewardsGiven: number
  rewardsUsed: number
}

export function emptySplitSide(): ReferralSplitSide {
  return { membersShared: 0, friendsJoined: 0, friendsBought: 0, friendsBoughtPackOrMembership: 0, money: {}, rewardsGiven: 0, rewardsUsed: 0 }
}

function percent(part: number, whole: number) {
  return whole > 0 ? Math.round((part / whole) * 100) : 0
}

function mainCurrency(a: Record<string, number>, b: Record<string, number>) {
  const totals = new Map<string, number>()
  for (const side of [a, b]) for (const [currency, amount] of Object.entries(side)) totals.set(currency, (totals.get(currency) || 0) + amount)
  return [...totals.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] || null
}

/**
 * A plain-words verdict. Under the minimum it is always "too early to tell". Otherwise the version
 * ahead on both "friends who bought a pack or membership" and "money per friend" is named; when
 * they disagree it says so.
 */
export function splitTestVerdict(a: ReferralSplitSide, b: ReferralSplitSide, minimum = REFERRAL_SPLIT_TEST_MIN_FRIENDS) {
  if (a.friendsJoined < minimum || b.friendsJoined < minimum) {
    return {
      ready: false as const,
      leader: null,
      text: `Too early to tell. Each version needs at least ${minimum} friends who joined (A has ${a.friendsJoined}, B has ${b.friendsJoined}).`,
    }
  }
  const rateA = percent(a.friendsBoughtPackOrMembership, a.friendsJoined)
  const rateB = percent(b.friendsBoughtPackOrMembership, b.friendsJoined)
  const currency = mainCurrency(a.money, b.money)
  const spendA = currency ? (a.money[currency] || 0) / a.friendsJoined : 0
  const spendB = currency ? (b.money[currency] || 0) / b.friendsJoined : 0
  const rateLeader = rateA === rateB ? null : rateA > rateB ? "A" : "B"
  const spendLeader = Math.round(spendA) === Math.round(spendB) ? null : spendA > spendB ? "A" : "B"
  const rateText = `${rateA}% of A's friends and ${rateB}% of B's bought a pack or membership`
  if (rateLeader && (spendLeader === rateLeader || spendLeader === null)) {
    return { ready: true as const, leader: rateLeader as ReferralVersion, text: `Version ${rateLeader} is ahead so far: ${rateText}, and its friends spent ${spendLeader ? "more" : "about the same"} each on average.` }
  }
  if (!rateLeader && spendLeader) {
    return { ready: true as const, leader: spendLeader as ReferralVersion, text: `Version ${spendLeader} is ahead so far: its friends spent more each on average (${rateText}).` }
  }
  if (!rateLeader && !spendLeader) return { ready: true as const, leader: null, text: `No clear winner yet: ${rateText}, and they spent about the same.` }
  return { ready: true as const, leader: null, text: `Mixed so far: ${rateText}, but Version ${spendLeader}'s friends spent more each on average.` }
}
