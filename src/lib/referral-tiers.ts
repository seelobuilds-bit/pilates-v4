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

// Refer a friend, the extra reward and the split test (Nov 2026). Pure rules, no database.
//
// Extra reward (`tiers`, agreed with the owner 12 Nov 2026): the member always gets the normal reward
// when a friend counts. On top of that, the first time ever that friend buys one of the studio's class
// packs or a membership, the member gets ONE more reward: the pack choice for a pack, the membership
// choice for a membership (a membership wins when both are there at that moment). Special offer links
// and gifts never count. Once per friend, ever. Never backdated: `since` is when the extra reward was
// switched on (off to on), and a friend who had already bought a pack or membership before then has
// had their first time and never earns one. Each kind also has its own moment (`packSince`,
// `membershipSince`): when it last went from "nothing extra" to a reward; only purchases of that kind
// from then on earn it. Changing only what an "on" kind gives keeps the moments. A null choice means
// "nothing extra" for that kind of purchase. (Before 12 Nov `tiers` replaced the normal reward; no
// live studio had it set.)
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

/**
 * The extra reward: what the member also gets the first time the friend buys a class pack or a
 * membership (null = nothing extra for that one). `since`: when it was switched on; only friends
 * whose first pack or membership is from then on earn it. `packSince` / `membershipSince`: when that
 * kind was last switched on (no value = `since`); only purchases of that kind from then on earn it.
 */
export type ReferralRewardTiers = {
  pack: ReferralRewardChoice | null
  membership: ReferralRewardChoice | null
  since?: Date | null
  packSince?: Date | null
  membershipSince?: Date | null
}

/** A full reward set-up: the normal reward, and the optional extra reward for packs/memberships. */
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
  /** Version A's extra reward; null = no extra reward (how every studio starts). */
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

function storedDate(value: unknown) {
  if (typeof value !== "string" && !(value instanceof Date)) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * The stored extra reward. `fallbackSince` is for rows saved before `since` was kept (the row's last
 * save): never earlier than the moment the studio last saved the setting.
 */
export function resolveRewardTiers(value: unknown, fallbackSince: Date | null = null): ReferralRewardTiers | null {
  if (!isRecord(value)) return null
  const pack = resolveRewardChoice(value.pack)
  const membership = resolveRewardChoice(value.membership)
  if (!pack && !membership) return null
  const since = storedDate(value.since) ?? fallbackSince
  return { pack, membership, since, packSince: storedDate(value.packSince) ?? since, membershipSince: storedDate(value.membershipSince) ?? since }
}

export function resolveRewardSetup(value: unknown, fallbackSince: Date | null = null): ReferralRewardSetup | null {
  if (!isRecord(value)) return null
  const base = resolveRewardChoice(value.base)
  return base ? { base, tiers: resolveRewardTiers(value.tiers, fallbackSince) } : null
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
        updatedAt?: Date | null
      }
    | null
    | undefined
): ReferralRewardOptions {
  if (!stored) return { ...DEFAULT_REFERRAL_REWARD_OPTIONS, splitTest: { ...DEFAULT_REFERRAL_REWARD_OPTIONS.splitTest } }
  const lastSaved = stored.updatedAt ?? null
  const versionB = resolveRewardSetup(stored.versionB, lastSaved)
  const startedAt = stored.splitTestStartedAt ?? null
  return {
    baseFreeClasses: clampFreeClasses(stored.baseFreeClasses),
    tiers: resolveRewardTiers(stored.tiers, lastSaved),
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

/** Version A: the studio's programme as it is today, plus any extra reward. */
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
 * What one of a friend's payments counts as for the extra reward. A special offer (the "2 weeks
 * unlimited" a friend's link opens) is sold as a pack underneath, but to the studio it is an offer,
 * not one of its class packs: it never earns the extra reward.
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

/** The extra reward a member is on: their version's choices, and from when friends' payments count. */
export function memberExtraReward(
  program: Pick<ReferralProgramSettings, "rewardType" | "rewardPercentOff" | "rewardAppliesTo">,
  options: ReferralRewardOptions,
  clientId: string
): { version: ReferralVersion | null; tiers: ReferralRewardTiers | null; since: Date | null } {
  const { version, setup } = memberRewardSetup(program, options, clientId)
  const tiers = setup.tiers
  if (!tiers || !tiers.since) return { version, tiers: null, since: null }
  // Version B's extra reward only applies from the start of the test.
  const testStart = version === "B" ? options.splitTest.startedAt : null
  const notBefore = (date: Date | null | undefined) => (date && testStart && testStart > date ? testStart : date ?? null)
  const since = notBefore(tiers.since)!
  return { version, tiers: { ...tiers, since, packSince: notBefore(tiers.packSince ?? since), membershipSince: notBefore(tiers.membershipSince ?? since) }, since }
}

/** One of the friend's paid payments, as the extra reward reads it. */
export type ReferralFriendPurchase = {
  /** friendPurchaseKind: "pack", "membership", "offer", "single", "intro", "gift" or null. */
  kind: string | null
  /** When it was paid (settled, else created). */
  paidAt: Date
  /** What is left after refunds, in minor units. */
  netMinor: number
}

/**
 * The extra reward a friend's purchases earn the member, or null. Pass all the friend's paid
 * purchases. Only class packs and memberships not refunded in full count (special offers and gifts
 * have other kinds). A friend who bought one before `since` has already had their first time:
 * nothing. Otherwise a membership paid from `membershipSince` earns the membership choice, else a
 * pack paid from `packSince` earns the pack choice. Whether the friend has counted, and whether they already earned one, is checked by the caller.
 */
export function extraRewardChoice(
  tiers: ReferralRewardTiers | null,
  since: Date | null,
  purchases: readonly ReferralFriendPurchase[]
): { tier: "PACK" | "MEMBERSHIP"; choice: ReferralRewardChoice } | null {
  if (!tiers || !since) return null
  const big = purchases.filter((purchase) => purchase.netMinor > 0 && (purchase.kind === "pack" || purchase.kind === "membership"))
  if (big.some((purchase) => purchase.paidAt.getTime() < since.getTime())) return null
  const boughtFrom = (kind: string, from: Date) => big.some((purchase) => purchase.kind === kind && purchase.paidAt.getTime() >= from.getTime())
  if (tiers.membership && boughtFrom("membership", tiers.membershipSince ?? since)) return { tier: "MEMBERSHIP", choice: tiers.membership }
  if (tiers.pack && boughtFrom("pack", tiers.packSince ?? since)) return { tier: "PACK", choice: tiers.pack }
  return null
}

/**
 * The extra reward to save. Never backdated, never cut short: the moments move to now only when
 * something is newly switched on (the extra reward from off to on, or a kind from "nothing extra" to
 * a reward). Changing only what an "on" kind gives, or saving unchanged, keeps them. Off = null.
 */
export function keepExtraRewardSince(next: ReferralRewardTiers | null, previous: ReferralRewardTiers | null, now: Date): ReferralRewardTiers | null {
  if (!next) return null
  const since = previous?.since ?? now
  const kindSince = (on: boolean, wasOn: boolean, was: Date | null | undefined) => (on ? (wasOn && previous?.since ? was ?? since : now) : null)
  return {
    pack: next.pack,
    membership: next.membership,
    since,
    packSince: kindSince(Boolean(next.pack), Boolean(previous?.pack), previous?.packSince),
    membershipSince: kindSince(Boolean(next.membership), Boolean(previous?.membership), previous?.membershipSince),
  }
}

/** The extra reward everyone moves to when a test ends: it starts now (never backdated for anyone). */
export function restartExtraRewardSince(tiers: ReferralRewardTiers | null, now: Date): ReferralRewardTiers | null {
  return tiers ? { pack: tiers.pack, membership: tiers.membership, since: now, packSince: tiers.pack ? now : null, membershipSince: tiers.membership ? now : null } : null
}

// --- The extra reward's email and label ----------------------------------------------------------

const EXTRA_REWARD_PREFIX = "Extra reward: "

/** How an extra reward is described in the member's list of rewards: "Extra reward: 2 free classes". */
export function extraRewardDescription(choice: ReferralRewardChoice) {
  return `${EXTRA_REWARD_PREFIX}${describeRewardChoice(choice)}`
}

/** The reward words for an email's {{reward}} ("2 free classes"), without the list label. */
export function rewardWordsFromDescription(description: string) {
  return description.startsWith(EXTRA_REWARD_PREFIX) ? description.slice(EXTRA_REWARD_PREFIX.length) : description
}

/** The extra reward's email: built-in wording, so it never reads like a copy of the first reward's. */
export const REFERRAL_EXTRA_EMAIL = {
  emailSubject: "An extra thank you from {{studioName}}",
  emailBody: [
    "Hi {{firstName}},",
    "{{friendName}} went on to buy a class pack or membership, so here's {{reward}} as an extra thank you.",
    "Use your code {{code}} when you book. It's yours until {{expiryDate}}.",
  ].join("\n\n"),
}

// --- Words ---------------------------------------------------------------------------------------

/** "a free class", "2 free classes", "20% off" or "25% off class packs and memberships". */
export function describeRewardChoice(choice: ReferralRewardChoice) {
  if (choice.rewardType === "FREE_CLASS" && choice.freeClasses > 1) return `${choice.freeClasses} free classes`
  return describeReferralReward(choice)
}

/** The extra reward in a few words, e.g. "2 free classes if they buy a class pack or membership". */
function describeExtraRewards(tiers: ReferralRewardTiers | null) {
  const pack = tiers?.pack ? describeRewardChoice(tiers.pack) : null
  const membership = tiers?.membership ? describeRewardChoice(tiers.membership) : null
  if (pack && pack === membership) return [{ reward: pack, what: "a class pack or membership" }]
  return [
    ...(pack ? [{ reward: pack, what: "a class pack" }] : []),
    ...(membership ? [{ reward: membership, what: "a membership" }] : []),
  ]
}

/** {{reward}} in the share message: the normal reward, plus the extra reward when it is on. */
export function describeRewardSetup(setup: ReferralRewardSetup) {
  const base = describeRewardChoice(setup.base)
  const extras = describeExtraRewards(setup.tiers).map((extra) => `${extra.reward} if they buy ${extra.what}`)
  return extras.length ? `${base}, plus ${extras.join(" or ")}` : base
}

/** The sentence members read. With no extra reward it is exactly today's sentence. */
export function describeOfferForSetup(program: ReferralProgramSettings, setup: ReferralRewardSetup) {
  const base = setup.base
  const sentence = describeReferralOffer({ ...program, rewardType: base.rewardType, rewardPercentOff: base.rewardPercentOff, rewardAppliesTo: base.rewardAppliesTo })
  const withBase = base.rewardType === "FREE_CLASS" && base.freeClasses > 1 ? sentence.replace("you get a free class.", `you get ${base.freeClasses} free classes.`) : sentence
  // The extra reward is per friend, even when one normal reward needs several friends.
  const who = program.friendsPerReward === 1 ? "If they go on" : "For each of them who goes on"
  const extras = describeExtraRewards(setup.tiers).map((extra) => `${who} to buy ${extra.what}, you get ${extra.reward} as well.`)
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

/** The extra reward from the form: { on, pack: choice | null, membership: choice | null }. */
export function parseRewardTiersForm(value: unknown, label = "the extra reward"): ReferralRewardTiers | null {
  if (!isRecord(value) || value.on !== true) return null
  const pack = value.pack ? parseRewardChoiceForm(value.pack, `${label} for a class pack`) : null
  const membership = value.membership ? parseRewardChoiceForm(value.membership, `${label} for a membership`) : null
  if (!pack && !membership) throw new ReferralInputError("Choose an extra reward for a class pack or a membership, or choose nothing extra.")
  return { pack, membership }
}

/** Version B from the form: { base: choice, tiers: { on, pack, membership } }. */
export function parseRewardSetupForm(value: unknown): ReferralRewardSetup {
  const body = isRecord(value) ? value : {}
  return { base: parseRewardChoiceForm(body.base, "Version B's reward"), tiers: parseRewardTiersForm(body.tiers, "Version B's extra reward") }
}

/** How a reward choice is kept in the database (JSON). */
export function rewardChoiceJson(choice: ReferralRewardChoice) {
  return { rewardType: choice.rewardType, rewardPercentOff: choice.rewardPercentOff, rewardAppliesTo: [...choice.rewardAppliesTo], freeClasses: choice.freeClasses }
}

export function rewardTiersJson(tiers: ReferralRewardTiers | null) {
  if (!tiers) return null
  return {
    pack: tiers.pack ? rewardChoiceJson(tiers.pack) : null,
    membership: tiers.membership ? rewardChoiceJson(tiers.membership) : null,
    since: tiers.since ? tiers.since.toISOString() : null,
    packSince: tiers.packSince ? tiers.packSince.toISOString() : null,
    membershipSince: tiers.membershipSince ? tiers.membershipSince.toISOString() : null,
  }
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
