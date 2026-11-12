import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Refer a friend, the extra reward for a friend's first class pack or membership and the A/B split
// test (Nov 2026): studios that don't use them get exactly today's reward; with the extra reward on,
// the member gets the normal reward and then ONE more the first time the friend buys a class pack or
// membership (never backdated, never twice); members split 50/50 and stay put; the results box
// words; and the wiring that keeps the live site safe before prisma/sql/add_referral_tiers_split_test.sql
// and prisma/sql/add_referral_extra_reward.sql have run.

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(request: string, parent: unknown, isMain: boolean, options?: unknown) {
  return originalResolveFilename.call(this, request.startsWith("@/") ? join(root, "src", request.slice(2)) : request, parent, isMain, options)
}
/* eslint-disable @typescript-eslint/no-require-imports */
const referral = require("../../src/lib/referral-logic") as typeof import("../../src/lib/referral-logic")
const tiers = require("../../src/lib/referral-tiers") as typeof import("../../src/lib/referral-tiers")
const purchases = require("../../src/lib/segment-purchases") as typeof import("../../src/lib/segment-purchases")
/* eslint-enable @typescript-eslint/no-require-imports */

const now = new Date("2026-11-04T12:00:00Z")
const scope = { friendPromotionIds: [] as string[] }
const baseForm = {
  isActive: true,
  rewardType: "FREE_CLASS",
  rewardPercentOff: null,
  rewardAppliesTo: [],
  rewardValidDays: "90",
  friendsPerReward: "1",
  maxRewardsPerMember: "",
  qualifyOn: "FIRST_BOOKING_OR_PURCHASE",
  friendPromotionId: "",
  shareMessage: "",
  emailSubject: "",
  emailBody: "",
}
const freeProgram = referral.parseReferralProgramForm(baseForm, scope)
const percentProgram = referral.parseReferralProgramForm({ ...baseForm, rewardType: "PERCENT_OFF", rewardPercentOff: "20", rewardAppliesTo: ["PACK", "MEMBERSHIP"], friendsPerReward: "2" }, scope)
const defaults = tiers.resolveReferralRewardOptions(null)

// 1. Studios that don't use the new parts get exactly today's reward, words and code.
assert.deepEqual(defaults, tiers.DEFAULT_REFERRAL_REWARD_OPTIONS)
assert.equal(defaults.tiers, null)
assert.equal(defaults.splitTest.active, false)
for (const program of [freeProgram, percentProgram, referral.resolveReferralProgram(null)]) {
  const { version, setup } = tiers.memberRewardSetup(program, defaults, "client_1")
  assert.equal(version, null, "no test, no version")
  assert.equal(setup.tiers, null)
  assert.deepEqual(tiers.memberExtraReward(program, defaults, "client_1"), { version: null, tiers: null, since: null }, "no extra reward")
  const choice = setup.base
  assert.equal(tiers.describeRewardChoice(choice), referral.describeReferralReward(program), "the reward reads as before")
  assert.deepEqual(
    referral.referralRewardPromotionData({ program: { ...choice, rewardValidDays: program.rewardValidDays }, code: "THANKS-AAAAAA", memberName: "Mary Kelly", now }),
    referral.referralRewardPromotionData({ program, code: "THANKS-AAAAAA", memberName: "Mary Kelly", now }),
    "the reward code is exactly the one made today"
  )
  assert.equal(tiers.describeOfferForSetup(program, setup), referral.describeReferralOffer(program), "members read the same sentence")
  assert.equal(tiers.describeRewardSetup(setup), referral.describeReferralReward(program))
}
// An options row saved with nothing on is the same as none.
assert.deepEqual(
  tiers.resolveReferralRewardOptions({ baseFreeClasses: 1, tiers: null, versionB: null, splitTestActive: false, splitTestStartedAt: null, splitTestEndedAt: null, splitTestWinner: null }),
  defaults
)
// Junk or half-made rows fall back safely; a test can't run without a start time and a Version B.
const junk = tiers.resolveReferralRewardOptions({ baseFreeClasses: 99, tiers: { pack: { rewardType: "CASH" } }, versionB: "x", splitTestActive: true, splitTestStartedAt: now, splitTestWinner: "C" })
assert.equal(junk.baseFreeClasses, 1)
assert.equal(junk.tiers, null)
assert.equal(junk.splitTest.active, false)
assert.equal(junk.splitTest.winner, null)

// 2. What the friend bought: membership, then pack, then anything else.
assert.equal(tiers.friendPurchaseTier([]), "BASE")
assert.equal(tiers.friendPurchaseTier(["single", "intro", "gift"]), "BASE")
assert.equal(tiers.friendPurchaseTier(["single", "pack"]), "PACK")
assert.equal(tiers.friendPurchaseTier(["pack", "membership", "single"]), "MEMBERSHIP")
// A special offer link (the friend's "2 weeks unlimited") is sold as a pack underneath, but it is an
// offer, not one of the studio's class packs: it never earns the extra reward (Tommy, Nov 2026).
assert.equal(tiers.friendPurchaseKind("pack", true), "offer")
assert.equal(tiers.friendPurchaseKind("pack", false), "pack")
assert.equal(tiers.friendPurchaseKind("membership", false), "membership")
assert.equal(tiers.friendPurchaseKind(null, true), null, "a payment that doesn't count stays uncounted")
assert.equal(tiers.friendPurchaseKind("gift", true), "offer", "a gift bought through an offer link is still the offer")
assert.equal(tiers.friendPurchaseTier([tiers.friendPurchaseKind("gift", true)]), "BASE")
assert.equal(tiers.friendPurchaseTier([tiers.friendPurchaseKind("pack", true)]), "BASE", "the friend's special offer is not a class pack")
assert.equal(tiers.friendPurchaseTier([tiers.friendPurchaseKind("pack", true), tiers.friendPurchaseKind("pack", false)]), "PACK", "a real class pack bought later still counts")
assert.equal(tiers.friendPurchaseTier([tiers.friendPurchaseKind("pack", true), "membership"]), "MEMBERSHIP")
const splitTestSource = readFileSync(join(process.cwd(), "src/lib/referral-split-test.ts"), "utf8")
assert.match(splitTestSource, /specialOfferRedemption: \{ select: \{ id: true \} \}/, "friend payments are loaded with whether they were for a special offer")
assert.match(splitTestSource, /friendPurchaseKind\(/, "and that decides the purchase kind")
// Purchases are read the same way customer groups and email sales read them.
const kind = (plan: Record<string, string>, status = "SUCCEEDED", origin = "BOOKING") => purchases.classifyCustomerPurchase({ status, origin, ...plan })
assert.equal(kind({ bookingType: "pack" }), "pack")
assert.equal(kind({ bookingType: "recurring" }), "membership")
assert.equal(kind({ kind: "membership_arrangement", action: "START" }), "membership")
assert.equal(kind({ bookingType: "intro" }), "intro")
assert.equal(kind({ bookingType: "pack" }, "FAILED"), null, "an unpaid checkout is not a purchase")
assert.equal(kind({ bookingType: "pack" }, "SUCCEEDED", "GIFT"), "gift", "a gift for someone else is not the friend's pack")

// 3. The extra reward, with the studio's choices (pack → 25% off; membership → 2 free classes).
const tierForm = {
  on: true,
  pack: { rewardType: "PERCENT_OFF", rewardPercentOff: "25", rewardAppliesTo: ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"] },
  membership: { rewardType: "FREE_CLASS", freeClasses: "2" },
}
const tiered = tiers.parseRewardTiersForm(tierForm)!
assert.equal(tiered.pack!.rewardPercentOff, 25)
assert.equal(tiered.membership!.freeClasses, 2)
const switchedOn = new Date("2026-11-04T10:00:00Z")
const optionsA = tiers.resolveReferralRewardOptions({ baseFreeClasses: 1, tiers: tiers.rewardTiersJson({ ...tiered, since: switchedOn }) })
const setupA = tiers.versionASetup(freeProgram, optionsA)
assert.equal(tiers.describeRewardChoice(setupA.base), "a free class", "the normal reward is never replaced")
assert.equal(setupA.tiers!.since!.toISOString(), switchedOn.toISOString(), "when it was switched on is kept with it")
// Which extra reward a friend's purchases earn.
const at = (iso: string) => new Date(iso)
const bought = (kind: string | null, iso: string, netMinor = 5000) => ({ kind, paidAt: at(iso), netMinor })
const extra = (purchases: Array<ReturnType<typeof bought>>, since: Date | null = switchedOn) => {
  const earned = tiers.extraRewardChoice(setupA.tiers, since, purchases)
  return earned ? `${earned.tier}: ${tiers.describeRewardChoice(earned.choice)}` : null
}
assert.equal(extra([]), null, "nothing bought, nothing extra")
assert.equal(extra([bought("offer", "2026-11-05T09:00:00Z")]), null, "a special offer never earns the extra reward")
assert.equal(extra([bought("single", "2026-11-05T09:00:00Z"), bought("intro", "2026-11-05T09:00:00Z"), bought("gift", "2026-11-05T09:00:00Z")]), null, "drop-ins, intro offers and gifts don't")
assert.equal(extra([bought("pack", "2026-11-05T09:00:00Z")]), "PACK: 25% off")
assert.equal(extra([bought("membership", "2026-11-05T09:00:00Z")]), "MEMBERSHIP: 2 free classes")
assert.equal(extra([bought("pack", "2026-11-05T09:00:00Z"), bought("membership", "2026-11-05T10:00:00Z")]), "MEMBERSHIP: 2 free classes", "both at that moment: the membership wins")
assert.equal(extra([bought("offer", "2026-11-05T09:00:00Z"), bought("membership", "2026-11-20T09:00:00Z")]), "MEMBERSHIP: 2 free classes", "offer first, membership later")
assert.equal(extra([bought("pack", "2026-11-04T09:59:59Z")]), null, "a pack bought before it was switched on doesn't count")
assert.equal(extra([bought("pack", "2026-11-04T10:00:00Z")]), "PACK: 25% off", "from the moment it was switched on")
assert.equal(extra([bought("pack", "2026-11-01T09:00:00Z"), bought("pack", "2026-11-05T09:00:00Z")]), null, "a pack before it was switched on was their first time: the next one earns nothing")
assert.equal(extra([bought("membership", "2026-11-01T09:00:00Z", 0), bought("pack", "2026-11-05T09:00:00Z")]), "PACK: 25% off", "a membership refunded in full before then doesn't count as a first time")
assert.equal(extra([bought("offer", "2026-11-01T09:00:00Z"), bought("gift", "2026-11-01T09:00:00Z"), bought("pack", "2026-11-05T09:00:00Z")]), "PACK: 25% off", "an earlier special offer or gift is not a first time")
assert.equal(extra([bought("pack", "2026-11-05T09:00:00Z", 0)]), null, "a pack refunded in full doesn't count")
assert.equal(extra([bought("pack", "2026-11-05T09:00:00Z")], null), null, "no switch-on moment: off")
assert.equal(tiers.extraRewardChoice(null, switchedOn, [bought("membership", "2026-11-05T09:00:00Z")]), null, "off: nothing extra")
// "Nothing extra" for one kind of purchase.
const packOnlyTiers = tiers.resolveRewardTiers({ pack: tiers.rewardChoiceJson(tiered.pack!), membership: null, since: switchedOn.toISOString() })
assert.equal(tiers.extraRewardChoice(packOnlyTiers, switchedOn, [bought("membership", "2026-11-05T09:00:00Z")]), null, "no membership choice: nothing for a membership")
assert.equal(tiers.extraRewardChoice(packOnlyTiers, switchedOn, [bought("membership", "2026-11-05T09:00:00Z"), bought("pack", "2026-11-06T09:00:00Z")])!.tier, "PACK")
// The moments move to now only when something is newly switched on; otherwise they are kept.
const later = new Date("2026-11-12T10:00:00Z")
const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null)
const onNow = tiers.keepExtraRewardSince(tiered, null, later)!
assert.deepEqual([iso(onNow.since), iso(onNow.packSince), iso(onNow.membershipSince)], [iso(later), iso(later), iso(later)], "switched on now")
const unchanged = tiers.keepExtraRewardSince(tiered, optionsA.tiers, later)!
assert.deepEqual([iso(unchanged.since), iso(unchanged.packSince), iso(unchanged.membershipSince)], [iso(switchedOn), iso(switchedOn), iso(switchedOn)], "saved unchanged: kept")
const resized = tiers.keepExtraRewardSince({ ...tiered, pack: { ...tiered.pack!, rewardPercentOff: 20 } }, optionsA.tiers, later)!
assert.deepEqual([iso(resized.since), iso(resized.packSince)], [iso(switchedOn), iso(switchedOn)], "only what an on kind gives changed: kept")
const packOff = tiers.keepExtraRewardSince({ ...tiered, pack: null }, optionsA.tiers, later)!
assert.deepEqual([iso(packOff.since), iso(packOff.packSince), iso(packOff.membershipSince)], [iso(switchedOn), null, iso(switchedOn)], "a kind switched off")
const packBack = tiers.keepExtraRewardSince(tiered, packOff, new Date("2026-11-13T10:00:00Z"))!
assert.deepEqual([iso(packBack.since), iso(packBack.packSince), iso(packBack.membershipSince)], [iso(switchedOn), "2026-11-13T10:00:00.000Z", iso(switchedOn)], "and on again: newly on")
assert.equal(tiers.keepExtraRewardSince(null, optionsA.tiers, later), null, "switched off")
assert.equal(tiers.describeRewardChoice(tiered.membership!), "2 free classes")
assert.equal(tiers.extraRewardDescription(tiered.membership!), "Extra reward: 2 free classes", "the member's list tells the two rewards apart")
assert.equal(tiers.rewardWordsFromDescription("Extra reward: 2 free classes"), "2 free classes")
assert.equal(tiers.rewardWordsFromDescription("a free class"), "a free class")
// Rows saved before the moment was kept count from their last save (never earlier).
const legacy = tiers.resolveReferralRewardOptions({ tiers: { pack: tiers.rewardChoiceJson(tiered.pack!), membership: null }, updatedAt: later })
assert.equal(legacy.tiers!.since!.toISOString(), later.toISOString())
assert.equal(tiers.resolveRewardTiers({ pack: tiers.rewardChoiceJson(tiered.pack!), since: "not a date" })!.since, null, "an unreadable moment means off")
// What members read: the normal reward, then the extra reward "as well". No "instead", no "regular".
assert.equal(
  tiers.describeOfferForSetup(freeProgram, setupA),
  "When a friend joins and books or buys, you get a free class. If they go on to buy a class pack, you get 25% off as well. If they go on to buy a membership, you get 2 free classes as well."
)
assert.equal(tiers.describeRewardSetup(setupA), "a free class, plus 25% off if they buy a class pack or 2 free classes if they buy a membership")
const sameExtra = tiers.versionASetup(freeProgram, tiers.resolveReferralRewardOptions({ tiers: { pack: tiers.rewardChoiceJson(tiered.membership!), membership: tiers.rewardChoiceJson(tiered.membership!), since: switchedOn.toISOString() } }))
assert.equal(
  tiers.describeOfferForSetup(freeProgram, sameExtra),
  "When a friend joins and books or buys, you get a free class. If they go on to buy a class pack or membership, you get 2 free classes as well."
)
assert.equal(tiers.describeRewardSetup(sameExtra), "a free class, plus 2 free classes if they buy a class pack or membership")
assert.equal(
  tiers.describeOfferForSetup(percentProgram, tiers.versionASetup(percentProgram, tiers.resolveReferralRewardOptions({ tiers: { pack: tiers.rewardChoiceJson(tiered.membership!), membership: tiers.rewardChoiceJson(tiered.membership!) } }))),
  "When 2 friends join and book or buy, you get 20% off class packs and memberships. For each of them who goes on to buy a class pack or membership, you get 2 free classes as well.",
  "groups: the extra reward is per friend"
)
for (const words of [tiers.describeOfferForSetup(freeProgram, setupA), tiers.describeRewardSetup(setupA), tiers.describeOfferForSetup(freeProgram, sameExtra)]) {
  assert.doesNotMatch(words, /instead|regular|!/)
}
const packOnly = tiers.versionASetup(freeProgram, tiers.resolveReferralRewardOptions({ tiers: { pack: tiers.rewardChoiceJson(tiered.pack!), membership: null } }))
assert.equal(tiers.describeOfferForSetup(freeProgram, packOnly), "When a friend joins and books or buys, you get a free class. If they go on to buy a class pack, you get 25% off as well.")
// Several free classes are one code that works that many times; still only drop-in places.
const twoFree = referral.referralRewardPromotionData({ program: { ...tiered.membership!, rewardValidDays: 90 }, code: "THANKS-BBBBBB", memberName: "Mary Kelly", now })
assert.equal(twoFree.percentOff, 100)
assert.deepEqual(twoFree.appliesTo, ["SINGLE"])
assert.equal(twoFree.maxRedemptions, 2)
assert.equal(twoFree.maxRedemptionsPerClient, 2)
// Version A's normal reward can be more than one free class too.
assert.equal(tiers.describeOfferForSetup(freeProgram, tiers.versionASetup(freeProgram, tiers.resolveReferralRewardOptions({ baseFreeClasses: 3 }))), "When a friend joins and books or buys, you get 3 free classes.")
// The form refuses what doesn't make sense.
assert.equal(tiers.parseRewardTiersForm({ ...tierForm, on: false }), null, "nothing extra")
assert.equal(tiers.parseRewardTiersForm(undefined), null)
const refuses = (run: () => unknown, pattern: RegExp) => assert.throws(run, (error: unknown) => error instanceof referral.ReferralInputError && pattern.test(error.message))
refuses(() => tiers.parseRewardTiersForm({ on: true, pack: null, membership: null }), /class pack or a membership/)
refuses(() => tiers.parseRewardTiersForm({ ...tierForm, membership: { rewardType: "FREE_CLASS", freeClasses: "6" } }), /1 to 5/)
refuses(() => tiers.parseRewardTiersForm({ ...tierForm, pack: { rewardType: "PERCENT_OFF", rewardPercentOff: "100", rewardAppliesTo: ["PACK"] } }), /1 to 99/)
refuses(() => tiers.parseRewardTiersForm({ ...tierForm, pack: { rewardType: "PERCENT_OFF", rewardPercentOff: "20", rewardAppliesTo: [] } }), /at least one/)
refuses(() => tiers.parseRewardSetupForm({ base: { rewardType: "CASH" } }), /Version B's reward/)

// 4. The split test: 50/50, the same answer every time, a new split for a new test.
const startedAt = new Date("2026-11-04T09:00:00Z")
const ids = Array.from({ length: 4000 }, (_, index) => `cl${index.toString(36)}x${(index * 7919).toString(36)}`)
const inB = ids.filter((id) => tiers.referralVersionFor(id, startedAt) === "B").length
assert.ok(inB > 1800 && inB < 2200, `about half in B (got ${inB} of 4000)`)
for (const id of ids.slice(0, 50)) assert.equal(tiers.referralVersionFor(id, startedAt), tiers.referralVersionFor(id, new Date(startedAt)), "sticky")
const moved = ids.filter((id) => tiers.referralVersionFor(id, startedAt) !== tiers.referralVersionFor(id, new Date("2026-12-01T09:00:00Z"))).length
assert.ok(moved > 1500 && moved < 2500, "a new test splits members afresh")

const versionB = tiers.parseRewardSetupForm({ base: { rewardType: "FREE_CLASS" }, tiers: { on: true, pack: tierForm.pack, membership: { rewardType: "PERCENT_OFF", rewardPercentOff: "50", rewardAppliesTo: ["MEMBERSHIP"] } } })
const running = tiers.resolveReferralRewardOptions({ versionB: tiers.rewardSetupJson({ ...versionB, tiers: { ...versionB.tiers!, since: new Date("2026-11-01T00:00:00Z") } }), splitTestActive: true, splitTestStartedAt: startedAt })
assert.equal(running.splitTest.active, true)
const memberA = ids.find((id) => tiers.referralVersionFor(id, startedAt) === "A")!
const memberB = ids.find((id) => tiers.referralVersionFor(id, startedAt) === "B")!
const a = tiers.memberRewardSetup(freeProgram, running, memberA)
const b = tiers.memberRewardSetup(freeProgram, running, memberB)
assert.equal(a.version, "A")
assert.equal(b.version, "B")
assert.equal(tiers.memberExtraReward(freeProgram, running, memberA).tiers, null, "Version A: no extra reward")
const extraB = tiers.memberExtraReward(freeProgram, running, memberB)
assert.equal(tiers.describeRewardChoice(tiers.extraRewardChoice(extraB.tiers, extraB.since, [bought("membership", "2026-11-05T09:00:00Z")])!.choice), "50% off memberships", "Version B: B's extra reward for a membership")
assert.equal(extraB.since!.toISOString(), startedAt.toISOString(), "Version B's extra reward counts from the start of the test")
assert.equal(tiers.extraRewardChoice(extraB.tiers, extraB.since, [bought("membership", "2026-11-04T08:00:00Z")]), null, "not for a membership bought before the test")
assert.match(tiers.describeOfferForSetup(freeProgram, b.setup), /If they go on to buy a membership, you get 50% off memberships as well\./, "B members read B's extra reward")
// When the test is ended, nobody has a version any more.
const ended = tiers.resolveReferralRewardOptions({ versionB: tiers.rewardSetupJson(versionB), splitTestActive: false, splitTestStartedAt: startedAt, splitTestEndedAt: now, splitTestWinner: "B" })
assert.equal(tiers.memberRewardSetup(freeProgram, ended, memberB).version, null)
assert.equal(ended.splitTest.winner, "B")

// 5. The results box words.
const side = (patch: Partial<import("../../src/lib/referral-tiers").ReferralSplitSide>) => ({ ...tiers.emptySplitSide(), ...patch })
const early = tiers.splitTestVerdict(side({ friendsJoined: 25 }), side({ friendsJoined: 7 }))
assert.equal(early.ready, false)
assert.equal(early.text, "Too early to tell. Each version needs at least 20 friends who joined (A has 25, B has 7).")
const bAhead = tiers.splitTestVerdict(
  side({ friendsJoined: 40, friendsBoughtPackOrMembership: 8, money: { eur: 160000 } }),
  side({ friendsJoined: 40, friendsBoughtPackOrMembership: 14, money: { eur: 240000 } })
)
assert.equal(bAhead.leader, "B")
assert.match(bAhead.text, /^Version B is ahead so far: 20% of A's friends and 35% of B's bought a pack or membership, and its friends spent more each on average\.$/)
const mixed = tiers.splitTestVerdict(
  side({ friendsJoined: 30, friendsBoughtPackOrMembership: 9, money: { eur: 60000 } }),
  side({ friendsJoined: 30, friendsBoughtPackOrMembership: 6, money: { eur: 90000 } })
)
assert.equal(mixed.leader, null)
assert.match(mixed.text, /^Mixed so far/)
assert.equal(tiers.splitTestVerdict(side({ friendsJoined: 20 }), side({ friendsJoined: 20 })).text, "No clear winner yet: 0% of A's friends and 0% of B's bought a pack or membership, and they spent about the same.")

// 6. Wiring: the live programme keeps working before the database update, and checkout is untouched.
const server = read("src/lib/referrals.ts")
assert.match(server, /loadReferralRewardPlan\(studioId, program\)/, "the timer asks which normal reward each group earns")
assert.match(server, /loadExtraRewardsDue\(studioId, program\)/, "and which friends have earned their extra reward")
assert.match(server, /tx\.clientReferralExtraReward\.createMany\(\{[\s\S]{0,200}skipDuplicates: true,[\s\S]{0,80}if \(extra\.count !== 1\) throw new ReferralRewardRaceError\(\)/, "a second extra reward for a friend is thrown away")
assert.match(server, /Extra rewards don't count toward the studio's most-rewards-per-member cap/)
assert.match(server, /program: \{ \.\.\.input\.reward\.choice, rewardValidDays: input\.program\.rewardValidDays \}/)
const split = read("src/lib/referral-split-test.ts")
assert.match(split, /export async function loadReferralRewardOptions[\s\S]*?if \(!isMissingTable\(error\)\) throw error[\s\S]*?ready: false/, "no tables yet: today's programme")
assert.match(split, /export async function recordReferralVersionUse[\s\S]*?try \{[\s\S]*?\} catch \(error\)/, "recording a version never fails a link, sign-up or member box")
assert.match(split, /const anyOn = Boolean\(options\.tiers\) \|\| Boolean\(options\.splitTest\.active && options\.splitTest\.versionB\?\.tiers\)\s*if \(!anyOn\) return \[\]/, "no extra lookups for studios that don't use it")
assert.match(split, /status: \{ in: \[\.\.\.COUNTED_STATUSES\] \}/, "only friends who have counted")
assert.doesNotMatch(split, /from "\.\/session"|next-auth|from "\.\/referrals"/, "no studio login, and no import loop")
const schema = read("prisma/schema.prisma")
const modelBody = (name: string) => schema.match(new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`))![1]
// New data lives in new tables only, so queries on the existing tables never ask for a missing column.
for (const name of ["StudioReferralProgram", "ClientReferralLink", "ClientReferral", "ClientReferralReward"]) {
  assert.doesNotMatch(modelBody(name), /\b(tiers|versionB|splitTest\w*|baseFreeClasses|version)\s+(String|Json|Boolean|DateTime|Int)/, `${name} has no new columns`)
}
const sql = read("prisma/sql/add_referral_tiers_split_test.sql")
const extraSql = read("prisma/sql/add_referral_extra_reward.sql")
for (const [file, table] of [[sql, "StudioReferralRewardOptions"], [sql, "ClientReferralVersion"], [extraSql, "ClientReferralExtraReward"]] as const) {
  assert.match(file, new RegExp(`CREATE TABLE IF NOT EXISTS "${table}"`))
  assert.match(file, new RegExp(`ALTER TABLE public\\."${table}" ENABLE ROW LEVEL SECURITY`))
  assert.match(file, new RegExp(`REVOKE ALL PRIVILEGES ON TABLE public\\."${table}" FROM anon, authenticated`))
}
for (const file of [sql, extraSql]) assert.doesNotMatch(file, /DROP |ALTER TABLE "(StudioReferralProgram|ClientReferralLink|ClientReferral|ClientReferralReward)"/, "additive only")
assert.match(extraSql, /CREATE UNIQUE INDEX IF NOT EXISTS "ClientReferralExtraReward_referralId_key"/, "one extra reward per friend, enforced by the database")
assert.match(extraSql, /FOREIGN KEY \("referralId"\) REFERENCES "ClientReferral"\("id"\) ON DELETE CASCADE/)
assert.match(extraSql, /FOREIGN KEY \("rewardId"\) REFERENCES "ClientReferralReward"\("id"\) ON DELETE CASCADE/)
assert.match(modelBody("ClientReferralExtraReward"), /referralId String\s+@unique/)
const route = read("src/app/api/studio/referrals/route.ts")
assert.match(route, /if \(rewardOptions\) await saveReferralRewardOptions/, "the older form without the extra reward leaves it alone")
const memberRoute = read("src/app/api/booking/[subdomain]/referral/route.ts")
assert.doesNotMatch(memberRoute.split("export async function POST")[0], /recordReferralVersionUse\(/, "reading the member's box never writes")
for (const path of [
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "src/app/api/booking/[subdomain]/book/route.ts",
  "src/lib/promotions.ts",
  "src/lib/free-class-voucher.ts",
]) {
  assert.doesNotMatch(read(path), /referral/i, `${path} must not depend on Refer a friend`)
}


// 7. Behaviour against a pretend database: the live site before the database update, and what
// happens when reading the new parts fails. Nothing here touches a real database or sends email.
type Handler = (args?: unknown) => unknown
const handlers: Record<string, Handler> = {}
const calls: string[] = []
const model = (name: string) =>
  new Proxy({}, {
    get: (_target, operation: string) => async (args?: unknown) => {
      calls.push(`${name}.${operation}`)
      const handler = handlers[`${name}.${operation}`]
      if (!handler) throw new Error(`Unexpected database call ${name}.${operation}`)
      return handler(args)
    },
  })
const dbStub = new Proxy({} as Record<string, unknown>, {
  get: (_target, name: string) => {
    if (name === "$transaction") return async (run: (tx: unknown) => unknown) => run(dbStub)
    return model(name)
  },
})
const sentEmails: unknown[] = []
// Every reward email the pretend timer "sends" (cleared by the tests that look at them).
const sentEmailsAll: unknown[] = []
const stubModule = (relative: string, exports: Record<string, unknown>) => {
  const path = require.resolve(join(root, "src", "lib", relative))
  require.cache[path] = { id: path, filename: path, loaded: true, exports } as unknown as NodeJS.Module
}
stubModule("db", { db: dbStub })
stubModule("email", {
  sendStudioEmail: async (...args: unknown[]) => {
    const key = (args[1] as { idempotencyKey?: string } | undefined)?.idempotencyKey || ""
    ;(key.startsWith("referral-reward-") ? sentEmailsAll : sentEmails).push(args)
    return { success: true }
  },
})
stubModule("studio-features/store", { isStudioFeatureOn: async () => true })
stubModule("studio-email-branding", { loadStudioEmailBranding: async () => null })
/* eslint-disable @typescript-eslint/no-require-imports */
const { Prisma } = require("@prisma/client") as typeof import("@prisma/client")
const splitTest = require("../../src/lib/referral-split-test") as typeof import("../../src/lib/referral-split-test")
const referrals = require("../../src/lib/referrals") as typeof import("../../src/lib/referrals")
/* eslint-enable @typescript-eslint/no-require-imports */
const missingTable = () => new Prisma.PrismaClientKnownRequestError("The table `public.StudioReferralRewardOptions` does not exist", { code: "P2021", clientVersion: "5.22.0" })
const reset = (next: Record<string, Handler>) => {
  for (const key of Object.keys(handlers)) delete handlers[key]
  Object.assign(handlers, next)
  calls.length = 0
}
const storedFreeProgram = { studioId: "studio_1", isActive: true, rewardType: "FREE_CLASS", rewardPercentOff: null, rewardAppliesTo: ["SINGLE"], rewardValidDays: 90, friendsPerReward: 1, maxRewardsPerMember: null, qualifyOn: "FIRST_BOOKING_OR_PURCHASE" }

// The timer, with one friend counted and owed a reward. Returns the promotions made.
function timerHandlers(options: Handler, payments: Handler) {
  const promotions: Array<Record<string, unknown>> = []
  const rewards: Array<Record<string, unknown>> = []
  reset({
    "studioFeatureSetting.findMany": () => [{ studioId: "studio_1", value: true }],
    "studioReferralProgram.findMany": () => [storedFreeProgram],
    "clientReferral.findMany": (args) => ((args as { where: { status: string } }).where.status === "JOINED" ? [] : [{ id: "ref_1", referrerClientId: "member_1", referredClientId: "friend_1" }]),
    "client.findFirst": () => ({ id: "member_1", firstName: "Mary", lastName: "Kelly", email: "mary@example.test" }),
    "clientReferralReward.count": () => 0,
    "studioReferralRewardOptions.findUnique": options,
    "payment.findMany": payments,
    "promotion.create": (args) => {
      const data = (args as { data: Record<string, unknown> }).data
      promotions.push(data)
      return { id: "promo_1", ...data }
    },
    "clientReferralReward.create": (args) => {
      const data = (args as { data: Record<string, unknown> }).data
      rewards.push(data)
      return { id: "reward_1", ...data }
    },
    "clientReferral.updateMany": () => ({ count: 1 }),
    "clientReferralReward.findMany": () => [],
  })
  return { promotions, rewards }
}

// The timer against a pretend database that keeps its rows between runs: friends, their payments,
// rewards and extra rewards. Nothing here touches a real database or sends a real email.
type WorldReferral = { id: string; member: string; friend: string; status: "JOINED" | "QUALIFIED" | "REWARDED"; rewardId?: string | null }
type WorldPayment = {
  friend: string
  paidAt: string
  plan: Record<string, string>
  amountMinor?: number
  status?: string
  offer?: boolean
  refundedMinor?: number
}
const FIRST_NAMES: Record<string, string> = { member_1: "Mary", member_2: "Sean", friend_1: "Aoife", friend_2: "Ciara", friend_3: "Niamh" }
const free2 = { rewardType: "FREE_CLASS", rewardPercentOff: null, rewardAppliesTo: ["SINGLE"], freeClasses: 2 }
const pct25 = { rewardType: "PERCENT_OFF", rewardPercentOff: 25, rewardAppliesTo: ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"], freeClasses: 1 }
const ON_SINCE = "2026-11-10T09:00:00.000Z"
const extraOn = (patch: Record<string, unknown> = {}) => ({ baseFreeClasses: 1, tiers: { pack: free2, membership: free2, since: ON_SINCE }, versionB: null, splitTestActive: false, ...patch })
const PACK = { bookingType: "pack" }
const MEMBERSHIP = { bookingType: "recurring" }

function world(input: {
  options: Record<string, unknown> | "missing"
  extraTable?: boolean
  referrals: WorldReferral[]
  payments?: WorldPayment[]
  program?: Record<string, unknown>
  beforeExtraInsert?: (referralId: string) => void
}) {
  const state = {
    referrals: input.referrals.map((referral) => ({ ...referral, rewardId: referral.rewardId ?? null })),
    payments: [...(input.payments || [])],
    promotions: [] as Array<Record<string, unknown>>,
    rewards: [] as Array<{ id: string; clientId: string; description: string; code: string; emailedAt: Date | null; emailAttempts: number; expiresAt: Date | null; studioId: string }>,
    extras: [] as Array<{ referralId: string; rewardId: string; studioId: string }>,
    extraTable: input.extraTable !== false,
  }
  const table = () => {
    if (!state.extraTable) throw new Prisma.PrismaClientKnownRequestError("The table `public.ClientReferralExtraReward` does not exist", { code: "P2021", clientVersion: "5.22.0" })
  }
  const member = (id: string) => ({ id, firstName: FIRST_NAMES[id], lastName: "Kelly", email: `${id}@example.test` })
  const referralRow = (referral: (typeof state.referrals)[number]) => ({ id: referral.id, referrerClientId: referral.member, referredClientId: referral.friend })
  type Where = Record<string, unknown> & { status?: unknown; id?: { in: string[] }; clientId?: { in: string[] } | string; rewardId?: unknown; OR?: Array<Record<string, { gte: Date }>> }
  reset({
    "studioFeatureSetting.findMany": () => [{ studioId: "studio_1", value: true }],
    "studioReferralProgram.findMany": () => [{ ...storedFreeProgram, ...(input.program || {}) }],
    "studioReferralRewardOptions.findUnique": () => {
      if (input.options === "missing") throw missingTable()
      return input.options
    },
    "booking.findMany": () => [],
    "clientReferral.findMany": (args) => {
      const where = (args as { where: Where }).where
      if (typeof where.rewardId === "string") {
        return state.referrals.filter((referral) => referral.rewardId === where.rewardId).map((referral) => ({ referred: { firstName: FIRST_NAMES[referral.friend] } }))
      }
      if (where.status === "JOINED") return state.referrals.filter((referral) => referral.status === "JOINED").map((referral) => ({ id: referral.id, referredClientId: referral.friend }))
      if (where.status === "QUALIFIED") return state.referrals.filter((referral) => referral.status === "QUALIFIED" && !referral.rewardId).map(referralRow)
      const statuses = (where.status as { in: string[] }).in
      return state.referrals.filter((referral) => statuses.includes(referral.status)).map(referralRow)
    },
    "clientReferral.updateMany": (args) => {
      const { where, data } = args as { where: Where; data: { status: string; rewardId?: string } }
      let count = 0
      for (const referral of state.referrals) {
        if (!where.id!.in.includes(referral.id)) continue
        if (data.status === "QUALIFIED" && referral.status === "JOINED") {
          referral.status = "QUALIFIED"
          count += 1
        }
        if (data.status === "REWARDED" && referral.status === "QUALIFIED" && !referral.rewardId) {
          referral.status = "REWARDED"
          referral.rewardId = data.rewardId!
          count += 1
        }
      }
      return { count }
    },
    "payment.findMany": (args) => {
      const where = (args as { where: Where }).where
      const friends = (where.clientId as { in: string[] }).in
      const statuses = (where.status as { in: string[] }).in
      return state.payments
        .filter((payment) => friends.includes(payment.friend) && statuses.includes(payment.status || "SUCCEEDED"))
        .filter((payment) => !where.OR || new Date(payment.paidAt) >= (where.OR[0].createdAt?.gte as Date))
        .map((payment) => ({
          clientId: payment.friend,
          createdAt: new Date(payment.paidAt),
          settledAt: new Date(payment.paidAt),
          status: payment.status || "SUCCEEDED",
          origin: "BOOKING",
          currency: "eur",
          amount: payment.amountMinor ?? 9900,
          amountMinor: payment.amountMinor ?? 9900,
          bookingSettlementPlan: payment.plan,
          specialOfferRedemption: payment.offer ? { id: "redemption_1" } : null,
          refunds: payment.refundedMinor ? [{ amountMinor: payment.refundedMinor }] : [],
        }))
    },
    "client.findFirst": (args) => member((args as { where: { id: string } }).where.id),
    "client.findMany": (args) => (args as { where: { id: { in: string[] } } }).where.id.in.map(member),
    "client.findUnique": (args) => ({ email: `${(args as { where: { id: string } }).where.id}@example.test`, firstName: FIRST_NAMES[(args as { where: { id: string } }).where.id] }),
    "studio.findUnique": () => ({ name: "Reformed Pilates", subdomain: "reformed", timezone: "Europe/Dublin" }),
    "promotion.create": (args) => {
      const data = (args as { data: Record<string, unknown> }).data
      state.promotions.push(data)
      return { id: `promo_${state.promotions.length}`, ...data }
    },
    "clientReferralReward.create": (args) => {
      const data = (args as { data: { clientId: string; description: string; code: string; expiresAt: Date | null; studioId: string } }).data
      const reward = { id: `reward_${state.rewards.length + 1}`, emailedAt: null, emailAttempts: 0, ...data }
      state.rewards.push(reward)
      return reward
    },
    "clientReferralReward.count": (args) => state.rewards.filter((reward) => reward.clientId === (args as { where: { clientId: string } }).where.clientId).length,
    "clientReferralReward.findMany": () => state.rewards.filter((reward) => !reward.emailedAt),
    "clientReferralReward.updateMany": (args) => {
      const reward = state.rewards.find((row) => row.id === (args as { where: { id: string } }).where.id)!
      reward.emailAttempts += 1
      return { count: 1 }
    },
    "clientReferralReward.update": (args) => {
      const reward = state.rewards.find((row) => row.id === (args as { where: { id: string } }).where.id)!
      reward.emailedAt = new Date()
      return reward
    },
    "clientReferralExtraReward.findMany": () => {
      table()
      return state.extras.map((row) => ({ ...row }))
    },
    "clientReferralExtraReward.count": (args) => {
      table()
      const clientId = (args as { where: { reward: { clientId: string } } }).where.reward.clientId
      return state.extras.filter((row) => state.rewards.find((reward) => reward.id === row.rewardId)?.clientId === clientId).length
    },
    "clientReferralExtraReward.findUnique": (args) => {
      table()
      const row = state.extras.find((extraRow) => extraRow.rewardId === (args as { where: { rewardId: string } }).where.rewardId)
      const referral = row && state.referrals.find((item) => item.id === row.referralId)
      return referral ? { referral: { referred: { firstName: FIRST_NAMES[referral.friend] } } } : null
    },
    "clientReferralExtraReward.createMany": (args) => {
      table()
      const [row] = (args as { data: Array<{ referralId: string; rewardId: string; studioId: string }>; skipDuplicates: boolean }).data
      assert.equal((args as { skipDuplicates: boolean }).skipDuplicates, true)
      input.beforeExtraInsert?.(row.referralId)
      if (state.extras.some((extraRow) => extraRow.referralId === row.referralId)) return { count: 0 }
      state.extras.push(row)
      return { count: 1 }
    },
  })
  // What each member was given, in order: "member_1: a free class".
  const given = () => state.rewards.map((reward) => `${reward.clientId}: ${reward.description}`)
  return { state, given, run: (at = now) => referrals.processReferrals(at) }
}

async function extraRewardTimer() {
  function counted(patch: Partial<WorldReferral> = {}): WorldReferral {
    const base: WorldReferral = { id: "ref_1", member: "member_1", friend: "friend_1", status: "REWARDED", rewardId: "reward_old" }
    return { ...base, ...patch }
  }

  // Off: exactly today's behaviour. The normal reward, no purchase lookups, the new table untouched.
  {
    const w = world({ options: { baseFreeClasses: 1, tiers: null, versionB: null, splitTestActive: false }, referrals: [counted({ status: "QUALIFIED", rewardId: null })], payments: [{ friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: MEMBERSHIP }] })
    const summary = await w.run()
    assert.deepEqual(w.given(), ["member_1: a free class"])
    assert.equal(summary.extraRewardsGiven, 0)
    assert.equal(summary.errors, 0)
    assert.ok(!calls.some((call) => call.startsWith("payment.") || call.startsWith("clientReferralExtraReward.")), "off: no purchase or extra lookups")
  }

  // The friend buys the special offer: the normal reward only. Later a membership: one extra reward.
  {
    const w = world({ options: extraOn(), referrals: [counted({ status: "QUALIFIED", rewardId: null })], payments: [{ friend: "friend_1", paidAt: "2026-11-10T10:00:00Z", plan: PACK, offer: true }] })
    let summary = await w.run()
    assert.deepEqual(w.given(), ["member_1: a free class"], "the special offer earns the normal reward and nothing extra")
    assert.equal(summary.extraRewardsGiven, 0)
    w.state.payments.push({ friend: "friend_1", paidAt: "2026-11-20T10:00:00Z", plan: MEMBERSHIP })
    summary = await w.run()
    assert.deepEqual(w.given(), ["member_1: a free class", "member_1: Extra reward: 2 free classes"], "the later membership earns one extra reward")
    assert.equal(summary.extraRewardsGiven, 1)
    assert.equal(summary.rewardsGiven, 0)
    assert.equal(w.state.promotions[1].maxRedemptions, 2, "made the same way as every reward: one code, 2 uses")
    assert.equal((w.state.promotions[1].endsAt as Date).getTime() - (w.state.promotions[1].startsAt as Date).getTime(), 90 * 24 * 60 * 60 * 1000, "lasts as long as the studio's rewards")
    // Run again (twice): still one extra reward for this friend.
    w.state.payments.push({ friend: "friend_1", paidAt: "2026-11-25T10:00:00Z", plan: PACK })
    await w.run()
    await w.run()
    assert.equal(w.state.extras.length, 1, "timer run again: still one")
    assert.equal(w.given().length, 2)
  }

  // Two class packs: one extra reward. Bought both before the friend's next run: still one.
  {
    const w = world({
      options: extraOn({ tiers: { pack: pct25, membership: free2, since: ON_SINCE } }),
      referrals: [counted()],
      payments: [{ friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: PACK }, { friend: "friend_1", paidAt: "2026-11-12T09:00:00Z", plan: PACK }],
    })
    const summary = await w.run()
    assert.deepEqual(w.given(), ["member_1: Extra reward: 25% off"], "a class pack: the pack choice")
    assert.equal(summary.extraRewardsGiven, 1)
    await w.run()
    assert.equal(w.state.extras.length, 1)
  }

  // A pack bought before the extra reward was switched on: nothing extra, now or later.
  {
    const w = world({ options: extraOn(), referrals: [counted()], payments: [{ friend: "friend_1", paidAt: "2026-11-10T08:59:59Z", plan: PACK }] })
    const summary = await w.run()
    assert.deepEqual(w.given(), [])
    assert.equal(summary.extraRewardsGiven, 0)
    w.state.payments.push({ friend: "friend_1", paidAt: "2026-11-15T09:00:00Z", plan: PACK })
    await w.run()
    assert.deepEqual(w.given(), [], "a pack before switch-on was their first time: the next pack after it earns nothing")
  }

  // The friend's very first payment is a membership: the normal reward and the extra one, same run.
  {
    const w = world({ options: extraOn(), referrals: [counted({ status: "JOINED", rewardId: null })], payments: [{ friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: MEMBERSHIP }] })
    const summary = await w.run()
    assert.equal(summary.friendsCounted, 1)
    assert.deepEqual(w.given(), ["member_1: a free class", "member_1: Extra reward: 2 free classes"])
    assert.equal(summary.rewardsGiven, 1)
    assert.equal(summary.extraRewardsGiven, 1)
    // Both emails go, with the studio's reward email; the extra one names that friend and the extra reward.
    const sentBefore = sentEmails.length
    assert.equal(summary.emailsSent, 2)
    assert.equal(sentEmails.length, sentBefore)
    const [firstEmail, extraEmail] = (sentEmailsAll.slice(-2) as Array<[string, { subject: string; text: string; html: string; idempotencyKey: string }]>).map((args) => args[1])
    assert.equal(firstEmail.subject, "Aoife joined Reformed Pilates: here's a free class", "the first reward keeps the studio's own email")
    assert.equal(extraEmail.subject, "An extra thank you from Reformed Pilates")
    assert.match(extraEmail.text, /^Hi Mary,\n\nAoife went on to buy a class pack or membership, so here's 2 free classes as an extra thank you\.\n\nUse your code THANKS-[2-9A-HJKMNP-Z]{6} when you book\. It's yours until \d+ February 2027\./)
    assert.doesNotMatch(extraEmail.text, /Extra reward:/, "the list label isn't in the email")
    assert.match(extraEmail.html, /THANKS-[2-9A-HJKMNP-Z]{6}/, "the code is still added underneath")
    assert.equal(extraEmail.idempotencyKey, "referral-reward-reward_2")
    assert.equal(w.state.rewards[1].description, "Extra reward: 2 free classes")
    sentEmailsAll.length = 0
  }

  // A friend who hasn't counted yet gets nothing extra, even with a pack (a free booking counts later).
  {
    const w = world({ options: extraOn(), program: { qualifyOn: "FIRST_CLASS" }, referrals: [counted({ status: "JOINED", rewardId: null })], payments: [{ friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: PACK }] })
    await w.run()
    assert.deepEqual(w.given(), [], "not counted yet: no reward of either kind")
  }

  // Refunded in full, a special offer, a gift, a drop-in: nothing extra.
  for (const payment of [
    { friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: PACK, status: "PARTIALLY_REFUNDED", refundedMinor: 9900 },
    { friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: PACK, status: "REFUNDED" },
    { friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: MEMBERSHIP, offer: true },
    { friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: { bookingType: "pack", purchaseKind: "gift_credits" } },
    { friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: { bookingType: "single" } },
  ] as WorldPayment[]) {
    const w = world({ options: extraOn(), referrals: [counted()], payments: [payment] })
    await w.run()
    assert.deepEqual(w.given(), [], `nothing extra for ${JSON.stringify(payment)}`)
  }
  // Partly refunded still counts.
  {
    const w = world({ options: extraOn(), referrals: [counted()], payments: [{ friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: PACK, status: "PARTIALLY_REFUNDED", refundedMinor: 2000 }] })
    await w.run()
    assert.deepEqual(w.given(), ["member_1: Extra reward: 2 free classes"])
  }

  // Two runs at the same moment: the other run records the friend's extra reward first. This one
  // throws its reward away (the insert does nothing), so the member still has one.
  {
    const w = world({
      options: extraOn(),
      referrals: [counted()],
      payments: [{ friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: PACK }],
      beforeExtraInsert: (referralId) => {
        if (!w.state.extras.length) w.state.extras.push({ referralId, rewardId: "reward_other_run", studioId: "studio_1" })
      },
    })
    const summary = await w.run()
    assert.equal(summary.extraRewardsGiven, 0, "the losing run keeps nothing")
    assert.equal(summary.errors, 0)
    assert.deepEqual(w.state.extras.map((row) => row.rewardId), ["reward_other_run"])
  }

  // Before add_referral_extra_reward.sql has run: as if off. The normal reward goes, no errors,
  // and nothing waits to be retried.
  {
    const w = world({ options: extraOn(), extraTable: false, referrals: [counted({ status: "QUALIFIED", rewardId: null })], payments: [{ friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: MEMBERSHIP }] })
    const quiet = console.error
    const logged: unknown[] = []
    console.error = (...args: unknown[]) => { logged.push(args) }
    const summary = await w.run().finally(() => { console.error = quiet })
    assert.deepEqual(w.given(), ["member_1: a free class"])
    assert.equal(summary.errors, 0)
    assert.equal(summary.extraRewardsGiven, 0)
    assert.equal(logged.length, 0, "nothing logged")
    assert.ok(!calls.includes("payment.findMany"), "no purchase lookups")
  }
  // Before add_referral_tiers_split_test.sql too: the options can't be read, so off.
  {
    const w = world({ options: "missing", extraTable: false, referrals: [counted()], payments: [{ friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: MEMBERSHIP }] })
    const summary = await w.run()
    assert.deepEqual(w.given(), [])
    assert.equal(summary.errors, 0)
  }

  // If the friends' purchases can't be read, the normal reward still goes; the extra one waits for
  // the next run (never a wrong one), and the reward emails still go.
  {
    const w = world({ options: extraOn(), referrals: [counted({ status: "QUALIFIED", rewardId: null })] })
    handlers["payment.findMany"] = () => { throw new Error("connection reset") }
    const quiet = console.error
    console.error = () => undefined
    const summary = await w.run().finally(() => { console.error = quiet })
    assert.deepEqual(w.given(), ["member_1: a free class"])
    assert.equal(summary.errors, 1)
    assert.equal(w.state.extras.length, 0)
    assert.equal(summary.emailsSent, 1, "reward emails still go")
    sentEmailsAll.length = 0
  }

  // Groups: one normal reward needs 2 friends; the extra reward is per friend and doesn't wait.
  {
    const w = world({
      options: extraOn(),
      program: { friendsPerReward: 2 },
      referrals: [counted({ status: "QUALIFIED", rewardId: null }), counted({ id: "ref_2", friend: "friend_2", status: "JOINED", rewardId: null })],
      payments: [{ friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: PACK }],
    })
    await w.run()
    assert.deepEqual(w.given(), ["member_1: Extra reward: 2 free classes"], "the first friend's pack: extra now, the normal reward waits for a second friend")
  }

  // The most-rewards-per-member cap: extra rewards don't count toward it and aren't stopped by it.
  {
    const w = world({
      options: extraOn(),
      program: { maxRewardsPerMember: 1 },
      referrals: [counted({ status: "QUALIFIED", rewardId: null })],
      payments: [{ friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: PACK }],
    })
    // The member already has one extra reward from another friend.
    w.state.rewards.push({ id: "reward_earlier_extra", clientId: "member_1", description: "Extra reward: 2 free classes", code: "THANKS-EARLY1", emailedAt: new Date(), emailAttempts: 1, expiresAt: null, studioId: "studio_1" })
    w.state.extras.push({ referralId: "ref_other", rewardId: "reward_earlier_extra", studioId: "studio_1" })
    await w.run()
    assert.deepEqual(w.given().slice(1), ["member_1: a free class", "member_1: Extra reward: 2 free classes"], "the earlier extra didn't use up the cap, and the cap (now reached) didn't stop this extra")
  }

  // Split test: a Version B member gets B's extra reward; a Version A member (A has none) doesn't.
  {
    const testStart = new Date("2026-11-05T09:00:00Z")
    const ids = Array.from({ length: 200 }, (_, index) => `member_${index + 10}`)
    const memberA = ids.find((id) => tiers.referralVersionFor(id, testStart) === "A")!
    const memberB = ids.find((id) => tiers.referralVersionFor(id, testStart) === "B")!
    FIRST_NAMES[memberA] = "Anna"
    FIRST_NAMES[memberB] = "Brid"
    const w = world({
      options: {
        baseFreeClasses: 1,
        tiers: null,
        versionB: { base: { rewardType: "FREE_CLASS", freeClasses: 1 }, tiers: { pack: pct25, membership: free2, since: "2026-11-01T00:00:00Z" } },
        splitTestActive: true,
        splitTestStartedAt: testStart,
      },
      referrals: [counted({ member: memberA }), counted({ id: "ref_2", member: memberB, friend: "friend_2" }), counted({ id: "ref_3", member: memberB, friend: "friend_3" })],
      payments: [
        { friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: MEMBERSHIP },
        { friend: "friend_2", paidAt: "2026-11-11T09:00:00Z", plan: MEMBERSHIP },
        // Bought before the test started: not counted for B's extra reward.
        { friend: "friend_3", paidAt: "2026-11-04T09:00:00Z", plan: PACK },
      ],
    })
    await w.run()
    assert.deepEqual(w.given(), [`${memberB}: Extra reward: 2 free classes`])
  }
}

async function behaviour() {
  // Before the database update: the timer gives today's one free class, exactly as before.
  {
    const made = timerHandlers(() => { throw missingTable() }, () => { throw new Error("no purchase lookups without an extra reward") })
    const summary = await referrals.processReferrals(now)
    assert.equal(summary.rewardsGiven, 1)
    assert.equal(summary.errors, 0)
    assert.equal(made.promotions[0].maxRedemptions, 1)
    assert.equal(made.promotions[0].percentOff, 100)
    assert.equal(made.rewards[0].description, "a free class")
    assert.ok(!calls.includes("payment.findMany"), "no purchase lookups")
  }
  await extraRewardTimer()

  // The member's box: before the database update, and when the new table can't be read at all.
  for (const failure of [missingTable, () => new Error("connection reset")]) {
    reset({
      "studioReferralProgram.findUnique": () => storedFreeProgram,
      "clientReferralLink.findUnique": () => ({ code: "MARY7K2Q" }),
      "clientReferral.findMany": () => [],
      "clientReferralReward.findMany": () => [],
      "studioReferralRewardOptions.findUnique": () => { throw failure() },
    })
    const quiet = console.error
    console.error = () => undefined
    const summary = await referrals.loadMemberReferralSummary({ id: "studio_1", timezone: "Europe/Dublin" }, "member_1", now).finally(() => { console.error = quiet })
    assert.equal(summary.enabled, true)
    assert.ok(summary.enabled && summary.offer === referral.describeReferralOffer(referral.resolveReferralProgram(storedFreeProgram as never)), "today's sentence")
    assert.ok(summary.enabled && summary.reward === "a free class")
  }

  // Recording a version never fails a link open, sign-up or member box.
  const activeTest = { baseFreeClasses: 1, tiers: null, versionB: { base: { rewardType: "FREE_CLASS", freeClasses: 2 }, tiers: null }, splitTestActive: true, splitTestStartedAt: now }
  for (const failure of [
    { "studioReferralRewardOptions.findUnique": () => { throw missingTable() } },
    { "studioReferralRewardOptions.findUnique": () => activeTest, "clientReferralVersion.findUnique": () => { throw new Error("connection reset") } },
    {
      "studioReferralRewardOptions.findUnique": () => activeTest,
      "clientReferralVersion.findUnique": () => null,
      "clientReferralVersion.upsert": () => { throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "5.22.0" }) },
    },
  ] as Array<Record<string, Handler>>) {
    reset(failure)
    const logged: unknown[] = []
    const quiet = console.error
    console.error = (...args: unknown[]) => { logged.push(args) }
    const result = await splitTest.recordReferralVersionUse({ studioId: "studio_1", link: { id: "link_1", clientId: "member_1" }, opened: true }).finally(() => { console.error = quiet })
    assert.equal(result, null)
    if (failure["clientReferralVersion.upsert"]) assert.equal(logged.length, 0, "two opens at once is not an error")
  }

  // The owner's screen: before the update the new controls are hidden and saving them is refused,
  // and a broken results box doesn't take the whole screen down.
  reset({ "studioReferralRewardOptions.findUnique": () => { throw missingTable() }, "studioReferralProgram.findUnique": () => ({ id: "program_1" }) })
  const before = await splitTest.loadReferralRewardOverview("studio_1", freeProgram)
  assert.equal(before.ready, false)
  assert.equal(before.offerA, referral.describeReferralOffer(freeProgram))
  await splitTest.saveReferralRewardOptions("studio_1", null, { baseFreeClasses: 1, tiers: null, versionB: null })
  await assert.rejects(
    splitTest.saveReferralRewardOptions("studio_1", null, { baseFreeClasses: 2, tiers: null, versionB: null }),
    (error: unknown) => error instanceof splitTest.ReferralExtrasPendingError
  )
  await assert.rejects(splitTest.startReferralSplitTest("studio_1", null, now), (error: unknown) => error instanceof splitTest.ReferralExtrasPendingError)
  reset({
    "studioReferralRewardOptions.findUnique": () => activeTest,
    "clientReferral.findMany": () => { throw new Error("statement timeout") },
    "clientReferralVersion.findMany": () => [],
  })
  {
    const quiet = console.error
    console.error = () => undefined
    const overview = await splitTest.loadReferralRewardOverview("studio_1", freeProgram).finally(() => { console.error = quiet })
    assert.equal(overview.ready, true)
    assert.equal(overview.splitTest.active, true)
    assert.equal(overview.results, null)
  }
  // Saving the extra reward: the switch-on moment is set when it goes from off to on, and kept
  // while it stays on. Switching it on before its database update is refused; "nothing extra" saves.
  {
    const saved: Array<{ update: { tiers: { since: string } | unknown } }> = []
    const saveAt = new Date("2026-11-12T10:00:00Z")
    const store = (stored: unknown, tableThere = true) =>
      reset({
        "studioReferralRewardOptions.findUnique": () => stored,
        "clientReferralExtraReward.findFirst": () => {
          if (!tableThere) throw new Prisma.PrismaClientKnownRequestError("The table `public.ClientReferralExtraReward` does not exist", { code: "P2021", clientVersion: "5.22.0" })
          return null
        },
        "studioReferralRewardOptions.upsert": (args) => {
          saved.push(args as (typeof saved)[number])
          return {}
        },
      })
    store(null)
    await splitTest.saveReferralRewardOptions("studio_1", null, { baseFreeClasses: 1, tiers: tiered, versionB: null }, saveAt)
    store(null, false)
    await splitTest.saveReferralRewardOptions("studio_1", null, { baseFreeClasses: 1, tiers: null, versionB: { base: tiered.membership!, tiers: null } }, saveAt)
    assert.ok(saved.length >= 2, "a Version B with nothing extra saves before the extra reward's database update")
    store(null)
    await splitTest.saveReferralRewardOptions("studio_1", null, { baseFreeClasses: 1, tiers: tiered, versionB: null }, saveAt)
    assert.equal((saved.at(-1)!.update.tiers as { since: string }).since, saveAt.toISOString(), "switched on: from now")
    // Saved again with nothing changed: the moment stays.
    store({ baseFreeClasses: 1, tiers: { pack: pct25, membership: free2, since: ON_SINCE }, splitTestActive: false, updatedAt: saveAt })
    await splitTest.saveReferralRewardOptions("studio_1", null, { baseFreeClasses: 1, tiers: { pack: tiers.resolveRewardChoice(pct25), membership: tiers.resolveRewardChoice(free2) }, versionB: null }, saveAt)
    assert.equal((saved.at(-1)!.update.tiers as { since: string }).since, ON_SINCE, "nothing changed: kept")
    assert.ok(!calls.includes("clientReferralExtraReward.findFirst"), "already on: no table check")
    // A purchase kind added to a set-up that is already on: from now, and earlier packs don't count.
    store({ baseFreeClasses: 1, tiers: { pack: null, membership: free2, since: ON_SINCE }, splitTestActive: false })
    await splitTest.saveReferralRewardOptions("studio_1", null, { baseFreeClasses: 1, tiers: { pack: tiers.resolveRewardChoice(free2), membership: tiers.resolveRewardChoice(free2) }, versionB: null }, saveAt)
    const addedPack = saved.at(-1)!.update.tiers as { since: string; packSince: string; membershipSince: string }
    assert.deepEqual([addedPack.since, addedPack.packSince, addedPack.membershipSince], [ON_SINCE, saveAt.toISOString(), ON_SINCE], "packs newly on: from now")
    {
      const w = world({ options: extraOn({ tiers: addedPack }), referrals: [{ id: "ref_1", member: "member_1", friend: "friend_1", status: "REWARDED", rewardId: "reward_old" }], payments: [{ friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: PACK }] })
      await w.run()
      assert.deepEqual(w.given(), [], "a pack bought while packs earned nothing extra never pays out")
      w.state.payments.push({ friend: "friend_1", paidAt: "2026-11-11T12:00:00Z", plan: PACK })
      await w.run()
      assert.deepEqual(w.given(), [], "nor a second pack from before the change")
      w.state.payments.push({ friend: "friend_1", paidAt: "2026-11-13T09:00:00Z", plan: MEMBERSHIP })
      await w.run()
      assert.deepEqual(w.given(), ["member_1: Extra reward: 2 free classes"], "memberships were on all along: their membership still earns it")
    }
    // Only the size of a reward that is already on changes (25% off to 20% off): the moments stay,
    // and a friend's pack bought before the change, not yet rewarded, earns the NEW reward.
    store({ baseFreeClasses: 1, tiers: { pack: pct25, membership: free2, since: ON_SINCE }, splitTestActive: false })
    await splitTest.saveReferralRewardOptions("studio_1", null, { baseFreeClasses: 1, tiers: { pack: { ...tiers.resolveRewardChoice(pct25)!, rewardPercentOff: 20 }, membership: tiers.resolveRewardChoice(free2) }, versionB: null }, saveAt)
    const resizedSaved = saved.at(-1)!.update.tiers as { since: string; packSince: string; membershipSince: string }
    assert.deepEqual([resizedSaved.since, resizedSaved.packSince, resizedSaved.membershipSince], [ON_SINCE, ON_SINCE, ON_SINCE])
    {
      const w = world({ options: extraOn({ tiers: resizedSaved }), referrals: [{ id: "ref_1", member: "member_1", friend: "friend_1", status: "JOINED", rewardId: null }], payments: [{ friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: PACK }] })
      await w.run(new Date("2026-11-14T09:00:00Z"))
      assert.deepEqual(w.given(), ["member_1: a free class", "member_1: Extra reward: 20% off"], "the earlier pack pays out with the new reward")
    }
    // Memberships newly added to a packs-only set-up: an earlier membership doesn't pay out, an earlier pack still does.
    store({ baseFreeClasses: 1, tiers: { pack: pct25, membership: null, since: ON_SINCE }, splitTestActive: false })
    await splitTest.saveReferralRewardOptions("studio_1", null, { baseFreeClasses: 1, tiers: { pack: tiers.resolveRewardChoice(pct25), membership: tiers.resolveRewardChoice(free2) }, versionB: null }, saveAt)
    const addedMembership = saved.at(-1)!.update.tiers as { since: string; packSince: string; membershipSince: string }
    assert.deepEqual([addedMembership.since, addedMembership.packSince, addedMembership.membershipSince], [ON_SINCE, ON_SINCE, saveAt.toISOString()])
    {
      const w = world({
        options: extraOn({ tiers: addedMembership }),
        referrals: [
          { id: "ref_1", member: "member_1", friend: "friend_1", status: "REWARDED", rewardId: "reward_old" },
          { id: "ref_2", member: "member_2", friend: "friend_2", status: "REWARDED", rewardId: "reward_old2" },
        ],
        payments: [
          { friend: "friend_1", paidAt: "2026-11-11T09:00:00Z", plan: MEMBERSHIP },
          { friend: "friend_2", paidAt: "2026-11-11T09:00:00Z", plan: PACK },
        ],
      })
      await w.run()
      assert.deepEqual(w.given(), ["member_2: Extra reward: 25% off"])
    }
    store({ baseFreeClasses: 1, tiers: { pack: pct25, membership: free2, since: ON_SINCE }, splitTestActive: false })
    await splitTest.saveReferralRewardOptions("studio_1", null, { baseFreeClasses: 1, tiers: null, versionB: null }, saveAt)
    assert.equal(saved.at(-1)!.update.tiers, Prisma.DbNull, "nothing extra: off")
    store(null, false)
    const before = saved.length
    await assert.rejects(splitTest.saveReferralRewardOptions("studio_1", null, { baseFreeClasses: 1, tiers: tiered, versionB: null }, saveAt), (error: unknown) => error instanceof splitTest.ReferralExtrasPendingError)
    await assert.rejects(
      splitTest.saveReferralRewardOptions("studio_1", null, { baseFreeClasses: 1, tiers: null, versionB: { base: tiered.membership!, tiers: tiered } }, saveAt),
      (error: unknown) => error instanceof splitTest.ReferralExtrasPendingError,
      "Version B's extra reward too"
    )
    assert.equal(saved.length, before, "nothing saved")
    await splitTest.saveReferralRewardOptions("studio_1", null, { baseFreeClasses: 2, tiers: null, versionB: null }, saveAt)
    assert.equal(saved.length, before + 1, "nothing extra still saves before the update")
  }

  // Ending a test (either winner): everyone moves to the winner's extra reward, which starts now.
  // Purchases made during or before the test that a member's old version didn't reward never pay out.
  {
    const endAt = new Date("2026-11-20T10:00:00Z")
    const testStart = new Date("2026-11-05T09:00:00Z")
    const ids = Array.from({ length: 200 }, (_, index) => `member_${index + 10}`)
    const memberA = ids.find((id) => tiers.referralVersionFor(id, testStart) === "A")!
    const memberB = ids.find((id) => tiers.referralVersionFor(id, testStart) === "B")!
    FIRST_NAMES[memberA] = "Anna"
    FIRST_NAMES[memberB] = "Brid"
    const during = { baseFreeClasses: 1, tiers: { pack: null, membership: free2, since: "2026-11-01T00:00:00Z" }, versionB: { base: { rewardType: "FREE_CLASS", freeClasses: 1 }, tiers: { pack: pct25, membership: null, since: "2026-11-01T00:00:00Z" } }, splitTestActive: true, splitTestStartedAt: testStart }
    for (const winner of ["A", "B"] as const) {
      let written: { tiers?: { since: string } } = {}
      reset({
        "studioReferralRewardOptions.findUnique": () => during,
        "studioReferralProgram.update": () => ({ id: "program_1" }),
        "studioReferralRewardOptions.update": (args) => {
          written = (args as { data: typeof written }).data
          return {}
        },
      })
      await splitTest.endReferralSplitTest("studio_1", null, winner, endAt)
      assert.equal(written.tiers!.since, endAt.toISOString(), `winner ${winner}: starts now`)
      const after = { ...during, tiers: written.tiers, ...(winner === "B" ? { baseFreeClasses: 1 } : {}), splitTestActive: false, splitTestEndedAt: endAt, splitTestWinner: winner }
      // A's member's friend bought a pack and B's member's friend a membership during the test: neither
      // was rewarded by their old version. After the test, neither pays out under the winner.
      const w = world({
        options: after,
        referrals: [
          { id: "ref_1", member: memberA, friend: "friend_1", status: "REWARDED", rewardId: "reward_old" },
          { id: "ref_2", member: memberB, friend: "friend_2", status: "REWARDED", rewardId: "reward_old2" },
        ],
        payments: [
          { friend: "friend_1", paidAt: "2026-11-10T09:00:00Z", plan: PACK },
          { friend: "friend_2", paidAt: "2026-11-10T09:00:00Z", plan: MEMBERSHIP },
        ],
      })
      await w.run()
      assert.deepEqual(w.given(), [], `winner ${winner}: nothing for purchases made during the test`)
    }
  }

  // The member's box with the extra reward on: the normal reward, then the extra one "as well".
  {
    reset({
      "studioReferralProgram.findUnique": () => ({ ...storedFreeProgram, shareMessage: "Join me at {{studioName}}, you'll love it. I get {{reward}}." }),
      "clientReferralLink.findUnique": () => ({ code: "MARY7K2Q" }),
      "clientReferral.findMany": () => [],
      "clientReferralReward.findMany": () => [],
      "studioReferralRewardOptions.findUnique": () => extraOn(),
    })
    const summary = await referrals.loadMemberReferralSummary({ id: "studio_1", timezone: "Europe/Dublin" }, "member_1", now)
    assert.ok(summary.enabled)
    if (summary.enabled) {
      assert.equal(summary.offer, "When a friend joins and books or buys, you get a free class. If they go on to buy a class pack or membership, you get 2 free classes as well.")
      assert.equal(summary.reward, "a free class, plus 2 free classes if they buy a class pack or membership")
      assert.match(summary.shareMessage, /I get a free class, plus 2 free classes if they buy a class pack or membership\./)
    }
  }

  // The owner's screen: the extra reward can't be switched on until its table is there; the results
  // box counts extra rewards in "Rewards given".
  {
    const testStart = new Date("2026-11-05T09:00:00Z")
    const ids = Array.from({ length: 200 }, (_, index) => `member_${index + 10}`)
    const memberB = ids.find((id) => tiers.referralVersionFor(id, testStart) === "B")!
    const running = { ...activeTest, splitTestStartedAt: testStart }
    reset({
      "studioReferralRewardOptions.findUnique": () => running,
      "clientReferralExtraReward.findFirst": () => { throw new Prisma.PrismaClientKnownRequestError("missing", { code: "P2021", clientVersion: "5.22.0" }) },
      "clientReferral.findMany": () => [{ id: "ref_1", referrerClientId: memberB, referredClientId: "friend_1", rewardId: "reward_1" }],
      "clientReferralVersion.findMany": () => [],
      "clientReferralExtraReward.findMany": () => [{ referralId: "ref_1", rewardId: "reward_2" }],
      "payment.findMany": () => [],
      "clientReferralReward.findMany": () => [
        { id: "reward_1", promotion: { redemptions: [{ id: "used" }] } },
        { id: "reward_2", promotion: { redemptions: [] } },
      ],
    })
    const overview = await splitTest.loadReferralRewardOverview("studio_1", freeProgram)
    assert.equal(overview.extraRewardsReady, false)
    assert.equal(overview.results!.B.rewardsGiven, 2, "the normal reward and the extra one")
    assert.equal(overview.results!.B.rewardsUsed, 1)
  }

  assert.equal(sentEmails.length, 0, "no email was sent")
}

behaviour()
  .then(() => console.log("PASS: Refer a friend extra reward and split test (off unchanged, one extra reward per friend, never backdated, 50/50 split, results, wording, wiring, before the database updates)"))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
