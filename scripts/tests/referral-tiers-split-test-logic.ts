import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Refer a friend, bigger rewards for packs/memberships and the A/B split test (Nov 2026): studios
// that don't use them get exactly today's reward, the friend's best purchase picks the tier, members
// split 50/50 and stay put, the results box words, and the wiring that keeps the live site safe
// before prisma/sql/add_referral_tiers_split_test.sql has run.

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
  for (const tier of ["BASE", "PACK", "MEMBERSHIP"] as const) {
    const choice = tiers.rewardForTier(setup, tier)
    assert.equal(tiers.describeRewardChoice(choice), referral.describeReferralReward(program), "the reward reads as before")
    assert.deepEqual(
      referral.referralRewardPromotionData({ program: { ...choice, rewardValidDays: program.rewardValidDays }, code: "THANKS-AAAAAA", memberName: "Mary Kelly", now }),
      referral.referralRewardPromotionData({ program, code: "THANKS-AAAAAA", memberName: "Mary Kelly", now }),
      "the reward code is exactly the one made today"
    )
  }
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

// 2. What the friend bought picks the tier: membership, then pack, then anything else.
assert.equal(tiers.friendPurchaseTier([]), "BASE")
assert.equal(tiers.friendPurchaseTier(["single", "intro", "gift"]), "BASE")
assert.equal(tiers.friendPurchaseTier(["single", "pack"]), "PACK")
assert.equal(tiers.friendPurchaseTier(["pack", "membership", "single"]), "MEMBERSHIP")
// A special offer link (the friend's "2 weeks unlimited") is sold as a pack underneath, but it is an
// offer, not one of the studio's class packs: it earns the normal reward (Tommy, Nov 2026).
assert.equal(tiers.friendPurchaseKind("pack", true), "offer")
assert.equal(tiers.friendPurchaseKind("pack", false), "pack")
assert.equal(tiers.friendPurchaseKind("membership", false), "membership")
assert.equal(tiers.friendPurchaseKind(null, true), null, "a payment that doesn't count stays uncounted")
assert.equal(tiers.friendPurchaseKind("gift", true), "offer", "a gift bought through an offer link is still the offer")
assert.equal(tiers.friendPurchaseTier([tiers.friendPurchaseKind("gift", true)]), "BASE")
assert.equal(tiers.friendPurchaseTier([tiers.friendPurchaseKind("pack", true)]), "BASE", "the friend's special offer earns the normal reward")
assert.equal(tiers.friendPurchaseTier([tiers.friendPurchaseKind("pack", true), tiers.friendPurchaseKind("pack", false)]), "PACK", "a real class pack bought later still earns the bigger one")
assert.equal(tiers.friendPurchaseTier([tiers.friendPurchaseKind("pack", true), "membership"]), "MEMBERSHIP")
const splitTestSource = readFileSync(join(process.cwd(), "src/lib/referral-split-test.ts"), "utf8")
assert.match(splitTestSource, /specialOfferRedemption: \{ select: \{ id: true \} \}/, "friend payments are loaded with whether they were for a special offer")
assert.match(splitTestSource, /friendPurchaseKind\(/, "and that decides the purchase kind")
assert.equal(tiers.bestFriendTier(["BASE", "PACK"]), "PACK", "one reward for several friends: the best purchase counts")
assert.equal(tiers.bestFriendTier(["BASE", "BASE"]), "BASE")
// Purchases are read the same way customer groups and email sales read them.
const kind = (plan: Record<string, string>, status = "SUCCEEDED", origin = "BOOKING") => purchases.classifyCustomerPurchase({ status, origin, ...plan })
assert.equal(kind({ bookingType: "pack" }), "pack")
assert.equal(kind({ bookingType: "recurring" }), "membership")
assert.equal(kind({ kind: "membership_arrangement", action: "START" }), "membership")
assert.equal(kind({ bookingType: "intro" }), "intro")
assert.equal(kind({ bookingType: "pack" }, "FAILED"), null, "an unpaid checkout is not a purchase")
assert.equal(kind({ bookingType: "pack" }, "SUCCEEDED", "GIFT"), "gift", "a gift for someone else is not the friend's pack")

// 3. Bigger rewards, with the studio's choices (single/intro → free class; pack → 25% off; membership → 2 free classes).
const tierForm = {
  on: true,
  pack: { rewardType: "PERCENT_OFF", rewardPercentOff: "25", rewardAppliesTo: ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"] },
  membership: { rewardType: "FREE_CLASS", freeClasses: "2" },
}
const tiered = tiers.parseRewardTiersForm(tierForm)!
assert.equal(tiered.pack!.rewardPercentOff, 25)
assert.equal(tiered.membership!.freeClasses, 2)
const optionsA = tiers.resolveReferralRewardOptions({ baseFreeClasses: 1, tiers: tiers.rewardTiersJson(tiered) })
const setupA = tiers.versionASetup(freeProgram, optionsA)
assert.equal(tiers.describeRewardChoice(tiers.rewardForTier(setupA, "BASE")), "a free class")
assert.equal(tiers.describeRewardChoice(tiers.rewardForTier(setupA, "PACK")), "25% off")
assert.equal(tiers.describeRewardChoice(tiers.rewardForTier(setupA, "MEMBERSHIP")), "2 free classes")
assert.equal(
  tiers.describeOfferForSetup(freeProgram, setupA),
  "When a friend joins and books or buys, you get a free class. If they buy a regular class pack, you get 25% off instead. If they buy a membership, you get 2 free classes instead."
)
assert.equal(tiers.describeRewardSetup(setupA), "a free class (25% off if they buy a regular class pack, or 2 free classes if they buy a membership)")
assert.match(tiers.describeOfferForSetup(percentProgram, tiers.versionASetup(percentProgram, optionsA)), /If one of them buys a regular class pack/)
// "Same as the normal reward" for one tier.
const packOnly = tiers.versionASetup(freeProgram, tiers.resolveReferralRewardOptions({ tiers: { pack: tiers.rewardChoiceJson(tiered.pack!), membership: null } }))
assert.equal(tiers.describeRewardChoice(tiers.rewardForTier(packOnly, "MEMBERSHIP")), "a free class", "no membership reward set: the normal one")
// Several free classes are one code that works that many times; still only drop-in places.
const twoFree = referral.referralRewardPromotionData({ program: { ...tiered.membership!, rewardValidDays: 90 }, code: "THANKS-BBBBBB", memberName: "Mary Kelly", now })
assert.equal(twoFree.percentOff, 100)
assert.deepEqual(twoFree.appliesTo, ["SINGLE"])
assert.equal(twoFree.maxRedemptions, 2)
assert.equal(twoFree.maxRedemptionsPerClient, 2)
// Version A's normal reward can be more than one free class too.
assert.equal(tiers.describeOfferForSetup(freeProgram, tiers.versionASetup(freeProgram, tiers.resolveReferralRewardOptions({ baseFreeClasses: 3 }))), "When a friend joins and books or buys, you get 3 free classes.")
// The form refuses what doesn't make sense.
assert.equal(tiers.parseRewardTiersForm({ ...tierForm, on: false }), null, "bigger rewards off")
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
const running = tiers.resolveReferralRewardOptions({ versionB: tiers.rewardSetupJson(versionB), splitTestActive: true, splitTestStartedAt: startedAt })
assert.equal(running.splitTest.active, true)
const memberA = ids.find((id) => tiers.referralVersionFor(id, startedAt) === "A")!
const memberB = ids.find((id) => tiers.referralVersionFor(id, startedAt) === "B")!
const a = tiers.memberRewardSetup(freeProgram, running, memberA)
const b = tiers.memberRewardSetup(freeProgram, running, memberB)
assert.equal(a.version, "A")
assert.equal(b.version, "B")
assert.equal(tiers.describeRewardChoice(tiers.rewardForTier(a.setup, "MEMBERSHIP")), "a free class", "Version A: same reward for everything")
assert.equal(tiers.describeRewardChoice(tiers.rewardForTier(b.setup, "MEMBERSHIP")), "50% off memberships", "Version B: bigger reward for a membership")
assert.match(tiers.describeOfferForSetup(freeProgram, b.setup), /If they buy a membership, you get 50% off memberships instead\./, "B members read B's reward")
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
assert.match(server, /loadReferralRewardPlan\(\s*studioId,\s*program,/, "the timer asks which reward each group earns")
assert.match(server, /program: \{ \.\.\.input\.reward\.choice, rewardValidDays: input\.program\.rewardValidDays \}/)
const split = read("src/lib/referral-split-test.ts")
assert.match(split, /export async function loadReferralRewardOptions[\s\S]*?if \(!isMissingTable\(error\)\) throw error[\s\S]*?ready: false/, "no tables yet: today's programme")
assert.match(split, /export async function recordReferralVersionUse[\s\S]*?try \{[\s\S]*?\} catch \(error\)/, "recording a version never fails a link, sign-up or member box")
assert.match(split, /const needsPurchases = Boolean\(options\.tiers\) \|\| Boolean\(options\.splitTest\.active/, "no extra lookups for studios that don't use it")
assert.doesNotMatch(split, /from "\.\/session"|next-auth|from "\.\/referrals"/, "no studio login, and no import loop")
const schema = read("prisma/schema.prisma")
const modelBody = (name: string) => schema.match(new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`))![1]
// New data lives in new tables only, so queries on the existing tables never ask for a missing column.
for (const name of ["StudioReferralProgram", "ClientReferralLink", "ClientReferral", "ClientReferralReward"]) {
  assert.doesNotMatch(modelBody(name), /\b(tiers|versionB|splitTest\w*|baseFreeClasses|version)\s+(String|Json|Boolean|DateTime|Int)/, `${name} has no new columns`)
}
const sql = read("prisma/sql/add_referral_tiers_split_test.sql")
for (const table of ["StudioReferralRewardOptions", "ClientReferralVersion"]) {
  assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS "${table}"`))
  assert.match(sql, new RegExp(`ALTER TABLE public\\."${table}" ENABLE ROW LEVEL SECURITY`))
  assert.match(sql, new RegExp(`REVOKE ALL PRIVILEGES ON TABLE public\\."${table}" FROM anon, authenticated`))
}
assert.doesNotMatch(sql, /DROP |ALTER TABLE "(StudioReferralProgram|ClientReferralLink|ClientReferral|ClientReferralReward)"/, "additive only")
const route = read("src/app/api/studio/referrals/route.ts")
assert.match(route, /if \(rewardOptions\) await saveReferralRewardOptions/, "the older form without bigger rewards leaves them alone")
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
const stubModule = (relative: string, exports: Record<string, unknown>) => {
  const path = require.resolve(join(root, "src", "lib", relative))
  require.cache[path] = { id: path, filename: path, loaded: true, exports } as unknown as NodeJS.Module
}
stubModule("db", { db: dbStub })
stubModule("email", { sendStudioEmail: async (...args: unknown[]) => { sentEmails.push(args); return { success: true } } })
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
const membershipTiers = { pack: null, membership: { rewardType: "FREE_CLASS", rewardPercentOff: null, rewardAppliesTo: ["SINGLE"], freeClasses: 3 } }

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

async function behaviour() {
  // Before the database update: the timer gives today's one free class, exactly as before.
  {
    const made = timerHandlers(() => { throw missingTable() }, () => { throw new Error("no purchase lookups without bigger rewards") })
    const summary = await referrals.processReferrals(now)
    assert.equal(summary.rewardsGiven, 1)
    assert.equal(summary.errors, 0)
    assert.equal(made.promotions[0].maxRedemptions, 1)
    assert.equal(made.promotions[0].percentOff, 100)
    assert.equal(made.rewards[0].description, "a free class")
    assert.ok(!calls.includes("payment.findMany"), "no purchase lookups")
  }
  // Bigger rewards on: the friend's membership earns the bigger reward (one code, 3 uses).
  {
    const made = timerHandlers(
      () => ({ baseFreeClasses: 1, tiers: membershipTiers, versionB: null, splitTestActive: false }),
      () => [{ clientId: "friend_1", status: "SUCCEEDED", origin: "BOOKING", currency: "eur", amount: 99, amountMinor: 9900, bookingSettlementPlan: { bookingType: "recurring" }, refunds: [] }]
    )
    const summary = await referrals.processReferrals(now)
    assert.equal(summary.rewardsGiven, 1)
    assert.equal(made.rewards[0].description, "3 free classes")
    assert.equal(made.promotions[0].maxRedemptions, 3)
    assert.equal(made.promotions[0].maxRedemptionsPerClient, 3)
  }
  // If what the friend bought can't be read, nobody gets a reward this run (never the wrong one),
  // the friend stays owed for the next run, and the reward emails step still runs.
  {
    const made = timerHandlers(
      () => ({ baseFreeClasses: 1, tiers: membershipTiers, versionB: null, splitTestActive: false }),
      () => { throw new Error("connection reset") }
    )
    const quiet = console.error
    console.error = () => undefined
    const summary = await referrals.processReferrals(now).finally(() => { console.error = quiet })
    assert.equal(summary.rewardsGiven, 0)
    assert.equal(summary.errors, 1)
    assert.equal(made.promotions.length, 0)
    assert.ok(!calls.includes("clientReferral.updateMany"), "the friend is not marked rewarded")
    assert.ok(calls.includes("clientReferralReward.findMany"), "unsent reward emails are still looked at")
  }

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
  assert.equal(sentEmails.length, 0, "no email was sent")
}

behaviour()
  .then(() => console.log("PASS: Refer a friend bigger rewards and split test (defaults unchanged, tiers, 50/50 split, results, wiring, before the database update)"))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
