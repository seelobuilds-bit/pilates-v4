import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Refer a friend (Tommy call, 15 Oct 2026; Charlie: "customisable for the studio to build their own"):
// link codes, the 30-day invite cookie, the studio's programme settings, when a friend counts, how
// many rewards are owed, the reward code, the emails, and the wiring that keeps checkout untouched.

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
const promotions = require("../../src/lib/promotions") as typeof import("../../src/lib/promotions")
const registry = require("../../src/lib/studio-features/registry") as typeof import("../../src/lib/studio-features/registry")
const layout = require("../../src/lib/email-layout") as typeof import("../../src/lib/email-layout")
/* eslint-enable @typescript-eslint/no-require-imports */

// Link codes: the member's first name and four characters nobody misreads.
const fixed = (values: number[]) => () => Buffer.from(values)
assert.equal(referral.createReferralLinkCode("Máire-Óg", fixed([0, 1, 2, 3])), "MAIREOG2345")
assert.equal(referral.createReferralLinkCode("Christopher", fixed([30, 30, 30, 30])), "CHRISTOPHEZZZZ")
assert.match(referral.createReferralLinkCode("Charlotte"), /^CHARLOTTE[2-9A-HJKMNP-Z]{4}$/)
assert.equal(referral.createReferralLinkCode("", fixed([0, 0, 0, 0])), "2222")
for (let index = 0; index < 100; index += 1) {
  const code = referral.createReferralLinkCode("Mary")
  assert.match(code, /^MARY[2-9A-HJKMNP-Z]{4}$/)
  assert.equal(referral.normalizeReferralLinkCode(code.toLowerCase()), code)
}
assert.equal(referral.normalizeReferralLinkCode("K7Q"), null, "too short")
assert.equal(referral.normalizeReferralLinkCode("MARY-7K2Q"), null)
assert.equal(referral.normalizeReferralLinkCode("MARYELIZABETHA7K2Q"), null, "too long")
assert.equal(referral.normalizeReferralLinkCode("MARY7K20"), null, "0 is not in the alphabet")
assert.equal(referral.normalizeReferralLinkCode("../x"), null)
assert.match(referral.createReferralRewardCode(), /^THANKS-[2-9A-HJKMNP-Z]{6}$/)
// Shared links as they really arrive (6 Dec 2026: a friend typed "/rEMMACAY2" and got a 404).
assert.equal(referral.referralLinkCodeFromPath("EMMACAY2"), "EMMACAY2")
assert.equal(referral.referralLinkCodeFromPath("emmacay2."), "EMMACAY2", "full stop from the end of a sentence")
assert.equal(referral.referralLinkCodeFromPath("EMMACAY2)!"), "EMMACAY2")
assert.equal(referral.referralLinkCodeFromPath("EMMA-CAY2"), null, "punctuation inside the code is not forgiven")
assert.equal(referral.referralCodeFromMissingSlash("rEMMACAY2"), "EMMACAY2")
assert.equal(referral.referralCodeFromMissingSlash("REMMACAY2"), "EMMACAY2")
assert.equal(referral.referralCodeFromMissingSlash("rEMMACAY2."), "EMMACAY2")
assert.equal(referral.referralCodeFromMissingSlash("r"), null)
assert.equal(referral.referralCodeFromMissingSlash("rK7Q"), null, "too short")
assert.equal(referral.referralCodeFromMissingSlash("EMMACAY2"), null, "must start with r")
// A studio address can look like a code ("reformed" -> "EFORMED"): the page only redirects when that
// code is a real member's link, and a studio that exists is always found first.
assert.equal(referral.referralCodeFromMissingSlash("reformed"), "EFORMED")
const studioPage = read("src/app/(booking)/[subdomain]/page.tsx")
assert.ok(
  studioPage.indexOf("referralCodeFromMissingSlash(subdomain)") > studioPage.indexOf("if (!studio) {"),
  "the missing-slash check only runs when no studio has that address"
)
assert.match(studioPage, /clientReferralLink\.findUnique\(\{ where: \{ code: referralCode \}/, "and only redirects to a link that exists")
const inviteRoute = read("src/app/r/[code]/route.ts")
assert.match(inviteRoute, /referralLinkCodeFromPath\(rawCode\)/)
assert.match(inviteRoute, /if \(!link\) return invalidReferralInvitePage\(\)/, "a bad code gets the plain explanation page")
assert.match(read("src/app/r/route.ts"), /invalidReferralInvitePage\(\)/, "/r on its own gets it too")
// A reward code is a valid discount code.
assert.equal(promotions.validatePromotionCode(referral.createReferralRewardCode()).startsWith("THANKS-"), true)

// The invite cookie lasts 30 days.
assert.equal(referral.referralCookieName("studio_2fa9d0ecdf918d1be82b6a"), "cref_studio_2fa9d0ecdf918d1be82b6a")
const openedAt = new Date("2026-10-20T10:00:00Z")
const cookie = referral.referralCookieValue("MARY7K2Q", openedAt)
assert.deepEqual(referral.parseReferralCookie(cookie, new Date("2026-11-18T10:00:00Z")), { code: "MARY7K2Q", openedAt })
assert.equal(referral.parseReferralCookie(cookie, new Date("2026-11-20T10:00:01Z")), null)
assert.equal(referral.parseReferralCookie("MARY7K2Q", new Date()), null)
assert.equal(referral.parseReferralCookie(null), null)

// Defaults: a free class per friend who books or buys, off until the studio turns it on.
const defaults = referral.resolveReferralProgram(null)
assert.equal(defaults.isActive, false)
assert.equal(defaults.rewardType, "FREE_CLASS")
assert.equal(defaults.friendsPerReward, 1)
assert.equal(defaults.maxRewardsPerMember, null)
assert.equal(defaults.qualifyOn, "FIRST_BOOKING_OR_PURCHASE")
assert.equal(defaults.rewardValidDays, 90)
assert.equal(referral.describeReferralOffer(defaults), "When a friend joins and books or buys, you get a free class.")
// Stored rows with gaps or old values fall back safely.
const odd = referral.resolveReferralProgram({ rewardType: "SPIN_THE_WHEEL", qualifyOn: "SIGNUP", rewardAppliesTo: [], emailSubject: "  " })
assert.equal(odd.rewardType, "FREE_CLASS")
assert.equal(odd.qualifyOn, "FIRST_BOOKING_OR_PURCHASE")
assert.deepEqual(odd.rewardAppliesTo, ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"])
assert.equal(odd.emailSubject, referral.DEFAULT_REFERRAL_EMAIL_SUBJECT)

// The studio's form.
const scope = { friendPromotionIds: ["promo_welcome"] }
const form = {
  isActive: true,
  rewardType: "PERCENT_OFF",
  rewardPercentOff: "20",
  rewardAppliesTo: ["PACK", "MEMBERSHIP", "PACK", "NONSENSE"],
  rewardValidDays: "60",
  friendsPerReward: "2",
  maxRewardsPerMember: "5",
  qualifyOn: "FIRST_PAYMENT",
  friendPromotionId: "promo_welcome",
  emailFriendCode: true,
  shareMessage: " Come with me! ",
  emailSubject: "",
  emailBody: "",
}
const parsed = referral.parseReferralProgramForm(form, scope)
assert.equal(parsed.isActive, true)
assert.equal(parsed.rewardPercentOff, 20)
assert.deepEqual(parsed.rewardAppliesTo, ["PACK", "MEMBERSHIP"])
assert.equal(parsed.friendsPerReward, 2)
assert.equal(parsed.maxRewardsPerMember, 5)
assert.equal(parsed.shareMessage, "Come with me!")
assert.equal(parsed.emailSubject, referral.DEFAULT_REFERRAL_EMAIL_SUBJECT, "blank email text goes back to the default")
assert.equal(referral.describeReferralOffer(parsed), "When 2 friends join and buy something, you get 20% off class packs and memberships.")
assert.equal(referral.describeReferralReward(parsed), "20% off class packs and memberships", "the reward names what it is for")
assert.equal(referral.describeReferralOffer({ ...parsed, rewardAppliesTo: ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"], friendsPerReward: 1, qualifyOn: "FIRST_CLASS" }), "When a friend joins and comes to their first class, you get 20% off your next purchase.")
const free = referral.parseReferralProgramForm({ ...form, rewardType: "FREE_CLASS", rewardPercentOff: null, maxRewardsPerMember: "", friendPromotionId: "" }, scope)
assert.equal(free.rewardPercentOff, null)
assert.deepEqual(free.rewardAppliesTo, ["SINGLE"])
assert.equal(free.maxRewardsPerMember, null)
assert.equal(free.emailFriendCode, false, "nothing to email without a friend code")
// The friend can get a special offer (e.g. "2 weeks unlimited") instead of a code; never both.
{
  const withOffer = referral.parseReferralProgramForm({ ...form, friendOfferId: "offer_unlimited" }, { ...scope, friendOfferIds: ["offer_unlimited"] })
  assert.equal(withOffer.friendOfferId, "offer_unlimited")
  assert.equal(withOffer.friendPromotionId, null, "an offer replaces the friend code")
  assert.equal(withOffer.emailFriendCode, false)
  assert.throws(
    () => referral.parseReferralProgramForm({ ...form, friendOfferId: "someone_elses_offer" }, { ...scope, friendOfferIds: ["offer_unlimited"] }),
    /live offers that anyone can use/
  )
  assert.equal(referral.resolveReferralProgram({ friendOfferId: "offer_unlimited", friendPromotionId: "promo_welcome" }).friendPromotionId, null)
  assert.equal(referral.resolveReferralProgram(null).friendOfferId, null)
  const referralsSource = read("src/lib/referrals.ts")
  assert.match(referralsSource, /program\?\.friendOfferId[\s\S]{0,400}buildSpecialOfferBookingPath\(studio\.subdomain, offer\.linkToken, tracking\)/, "the share link opens the friend's offer")
  assert.match(referralsSource, /audience: "ANYONE",\s*endedAt: null/, "only live offers anyone can use")
}

const refuses = (patch: Record<string, unknown>, pattern: RegExp) =>
  assert.throws(() => referral.parseReferralProgramForm({ ...form, ...patch }, scope), (error: unknown) => error instanceof referral.ReferralInputError && pattern.test(error.message))
refuses({ rewardType: "CASH" }, /Choose the reward/)
refuses({ rewardPercentOff: "100" }, /1 to 99/)
refuses({ rewardPercentOff: "12.5" }, /whole number/)
refuses({ rewardAppliesTo: [] }, /at least one/)
refuses({ friendsPerReward: "0" }, /1 to 10/)
refuses({ maxRewardsPerMember: "1000" }, /1 to 100/)
refuses({ rewardValidDays: "3" }, /7 to 365/)
refuses({ qualifyOn: "SIGNUP" }, /when a friend counts/)
refuses({ friendPromotionId: "promo_other_studio" }, /active discount codes/)
refuses({ emailBody: "x".repeat(2001) }, /2000 characters/)

// When a friend counts.
const now = new Date("2026-10-26T12:00:00Z")
const past = new Date("2026-10-25T09:00:00Z")
const future = new Date("2026-10-28T09:00:00Z")
const none = { bookings: [], paymentsMinor: [] }
const bookedAhead = { bookings: [{ status: "CONFIRMED", classStartTime: future }], paymentsMinor: [] }
const attended = { bookings: [{ status: "COMPLETED", classStartTime: past }], paymentsMinor: [] }
const noShow = { bookings: [{ status: "NO_SHOW", classStartTime: past }], paymentsMinor: [] }
const cancelled = { bookings: [{ status: "CANCELLED", classStartTime: past }], paymentsMinor: [] }
const paid = { bookings: [], paymentsMinor: [2100] }
const freeOnly = { bookings: [], paymentsMinor: [0] }
assert.equal(referral.friendQualifies("FIRST_BOOKING_OR_PURCHASE", none, now), false)
assert.equal(referral.friendQualifies("FIRST_BOOKING_OR_PURCHASE", bookedAhead, now), true)
assert.equal(referral.friendQualifies("FIRST_BOOKING_OR_PURCHASE", paid, now), true)
assert.equal(referral.friendQualifies("FIRST_BOOKING_OR_PURCHASE", cancelled, now), false)
assert.equal(referral.friendQualifies("FIRST_PAYMENT", bookedAhead, now), false)
assert.equal(referral.friendQualifies("FIRST_PAYMENT", freeOnly, now), false)
assert.equal(referral.friendQualifies("FIRST_PAYMENT", paid, now), true)
assert.equal(referral.friendQualifies("FIRST_CLASS", bookedAhead, now), false, "a class still ahead doesn't count yet")
assert.equal(referral.friendQualifies("FIRST_CLASS", attended, now), true)
assert.equal(referral.friendQualifies("FIRST_CLASS", noShow, now), false)
assert.equal(referral.friendQualifies("FIRST_CLASS", paid, now), false)

// Rewards owed: one per full group of friends, up to the studio's limit.
assert.equal(referral.referralRewardsDue({ unrewardedQualified: 1, friendsPerReward: 1, rewardsGiven: 0, maxRewardsPerMember: null }), 1)
assert.equal(referral.referralRewardsDue({ unrewardedQualified: 3, friendsPerReward: 1, rewardsGiven: 4, maxRewardsPerMember: null }), 3)
assert.equal(referral.referralRewardsDue({ unrewardedQualified: 1, friendsPerReward: 2, rewardsGiven: 0, maxRewardsPerMember: null }), 0)
assert.equal(referral.referralRewardsDue({ unrewardedQualified: 5, friendsPerReward: 2, rewardsGiven: 0, maxRewardsPerMember: null }), 2)
assert.equal(referral.referralRewardsDue({ unrewardedQualified: 5, friendsPerReward: 1, rewardsGiven: 3, maxRewardsPerMember: 4 }), 1)
assert.equal(referral.referralRewardsDue({ unrewardedQualified: 5, friendsPerReward: 1, rewardsGiven: 4, maxRewardsPerMember: 4 }), 0)

// The reward is an ordinary one-use discount code. A free class covers one drop-in place only,
// through the existing free-voucher path; it can never make a pack or membership free.
const created = new Date("2026-10-26T12:00:00Z")
const freeData = referral.referralRewardPromotionData({ program: free, code: "THANKS-7K2Q9M", memberName: "Mary Kelly", now: created })
assert.equal(freeData.discountType, "PERCENT_OFF")
assert.equal(freeData.percentOff, 100)
assert.deepEqual(freeData.appliesTo, ["SINGLE"])
assert.equal(freeData.maxRedemptions, 1)
assert.equal(freeData.maxRedemptionsPerClient, 1)
assert.equal(freeData.newClientsOnly, false)
assert.equal(freeData.normalizedCode, "THANKS-7K2Q9M")
assert.equal(freeData.endsAt.toISOString(), "2026-12-25T12:00:00.000Z", "60 days, as the studio set")
assert.deepEqual(
  promotions.calculatePromotionDiscount({ subtotalMinor: 2100, discountType: "PERCENT_OFF", percentOff: 100, amountOffMinor: null, allowFree: true }),
  { discountAmountMinor: 2100, finalAmountMinor: 0 }
)
assert.throws(
  () => promotions.calculatePromotionDiscount({ subtotalMinor: 9000, discountType: "PERCENT_OFF", percentOff: 100, amountOffMinor: null }),
  /below the minimum card payment/,
  "a free-class reward can't be spent on anything that isn't one class place"
)
const percentData = referral.referralRewardPromotionData({ program: parsed, code: "THANKS-AAAAAA", memberName: "Mary Kelly", now: created })
assert.equal(percentData.percentOff, 20)
assert.deepEqual(percentData.appliesTo, ["PACK", "MEMBERSHIP"])
assert.equal(percentData.endsAt.toISOString(), "2026-12-25T12:00:00.000Z")

// Emails.
assert.equal(referral.fillReferralTemplate("Hi {{firstName}}, {{ friendName }} {{unknown}}", { firstName: "Mary", friendName: "Aoife" }), "Hi Mary, Aoife {{unknown}}")
const theme = layout.resolveEmailTheme(null)
const email = referral.buildReferralRewardEmail({
  program: defaults,
  studioName: "Reformed Pilates",
  firstName: "Mary",
  friendName: "Aoife",
  reward: "a free class",
  code: "THANKS-7K2Q9M",
  expiryDate: "24 January 2027",
  bookingUrl: "https://thecurrent.app/reformed/book?promo=THANKS-7K2Q9M",
  theme,
})
assert.equal(email.subject, "Aoife joined Reformed Pilates: here's a free class")
assert.match(email.html, /THANKS-7K2Q9M/)
assert.match(email.html, /24 January 2027/)
assert.match(email.html, /reformed\/book\?promo=THANKS-7K2Q9M/)
assert.doesNotMatch(email.html, /\{\{/)
const escaped = referral.buildReferralRewardEmail({ ...{ program: { emailSubject: "x", emailBody: "<script>alert(1)</script> {{friendName}}" } }, studioName: "S", firstName: "M", friendName: "<b>Aoife</b>", reward: "r", code: "C", expiryDate: "d", bookingUrl: "https://x.test", theme })
assert.doesNotMatch(escaped.html, /<script>|<b>Aoife/, "studio text and names are escaped")
const friendEmail = referral.buildReferralFriendCodeEmail({ studioName: "Reformed Pilates", firstName: "Aoife", memberFirstName: "Mary", code: "WELCOME10", value: "10% off", bookingUrl: "https://thecurrent.app/reformed/book?promo=WELCOME10", theme })
assert.equal(friendEmail.subject, "Mary invited you: 10% off at Reformed Pilates")
assert.match(friendEmail.html, /WELCOME10/)
assert.equal(referral.describePromotionValue({ discountType: "AMOUNT_OFF", percentOff: null, amountOffMinor: 500, currency: "gbp" }), "£5.00 off")

// The switch is off for every studio until CURRENT turns it on.
const feature = registry.getStudioFeatureDefinition("offers.referFriend")
assert.ok(feature && feature.type === "boolean")
assert.equal(feature.default, false)
assert.notEqual(feature.planned, true)

// Wiring.
const server = read("src/lib/referrals.ts")
assert.match(server, /isStudioFeatureOn\(studioId, "offers\.referFriend"\)/, "nothing runs without the studio's switch")
assert.match(server, /program\.isActive \? program : null/, "nothing runs while the studio's programme is off")
assert.match(server, /status: "QUALIFIED", rewardId: null \},\s*data: \{ status: "REWARDED", rewardId: reward\.id \}/, "a friend is rewarded once")
assert.match(server, /if \(claimed\.count !== input\.referralIds\.length\) throw new ReferralRewardRaceError\(\)/, "a race throws the whole reward away")
assert.match(server, /idempotencyKey: `referral-reward-\$\{reward\.id\}`/)
assert.match(server, /where: \{ id: reward\.id, emailedAt: null, emailAttempts: reward\.emailAttempts \}/, "each reward email attempt is claimed before sending")
assert.match(server, /referralReward: null/, "another member's reward code is never offered to friends")
assert.match(server, /export async function recordReferralSignup[\s\S]*?try \{[\s\S]*?\} catch \(error\)/, "recording a friend can't fail the sign-up")
assert.doesNotMatch(server, /from "\.\/session"|next-auth/, "member and sign-up code never load the studio login")
const register = read("src/app/api/booking/[subdomain]/register/route.ts")
assert.match(register, /await recordReferralSignup\(/)
const cron = read("src/app/api/cron/referrals/route.ts")
assert.match(cron, /isCronSecretAuthorization\(/)
assert.match(read("vercel.json"), /"path": "\/api\/cron\/referrals"/)
const memberRoute = read("src/app/api/booking/[subdomain]/referral/route.ts")
assert.match(memberRoute, /export async function GET[\s\S]*loadMemberReferralSummary/)
assert.doesNotMatch(memberRoute.split("export async function POST")[0], /getOrCreateReferralLink\(/, "reading the box never writes")
const invite = read("src/app/r/[code]/route.ts")
assert.match(invite, /if \(!program \|\| LINK_PREVIEW_AGENTS\.test/, "previews and switched-off programmes set no cookie")
const promotionList = read("src/app/api/studio/promotions/route.ts")
assert.match(promotionList, /referralReward: null/, "reward codes stay out of the Discount codes list")
assert.match(promotionList, /isMissingReferralTable\(error\)/, "the Discount codes list still works before the database update")
const hub = read("src/lib/offers-overview.ts")
assert.match(hub, /probe: "\/api\/studio\/referrals\?probe=1"/)
const sql = read("prisma/sql/add_refer_a_friend.sql")
for (const table of ["StudioReferralProgram", "ClientReferralLink", "ClientReferral", "ClientReferralReward"]) {
  assert.match(sql, new RegExp(`ALTER TABLE public\\."${table}" ENABLE ROW LEVEL SECURITY`))
  assert.match(sql, new RegExp(`REVOKE ALL PRIVILEGES ON TABLE public\\."${table}" FROM anon, authenticated`))
}
// Checkout and the code checks are untouched by Refer a friend.
for (const path of [
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "src/app/api/booking/[subdomain]/book/route.ts",
  "src/lib/promotions.ts",
  "src/lib/free-class-voucher.ts",
]) {
  assert.doesNotMatch(read(path), /referral/i, `${path} must not depend on Refer a friend`)
}

// The extra reward (12 Nov 2026): the first time a counted friend buys a class pack or membership,
// the member also gets one more reward. Made and emailed exactly like the normal reward.
{
  assert.match(server, /if \(input\.extraForReferralId\) \{/, "the extra reward goes through the same reward maker")
  assert.match(server, /extraForReferralId: extra\.referralId/)
  assert.match(server, /friendName: friendNames\(names\)/, "{{friendName}} in an extra reward email is that friend")
  assert.match(server, /clientReferralExtraReward\s*\.findUnique\(\{ where: \{ rewardId: reward\.id \}/)
  assert.match(server, /Extra rewards don't count toward the studio's most-rewards-per-member cap \(and the cap\s*\/\/ doesn't stop them either\)/)
  assert.match(server, /totals: \{[\s\S]{0,300}rewards: rewards\.length,/, "Rewards sent counts every reward, extra ones included")
  assert.match(server, /plus an extra reward \$\{referral\.extraReward\.used \? "used" : "sent"\}/, "the owner sees a friend's extra reward")
  // The owner's screen: one plain sentence, ready-made choices, and who "members" are.
  const rewardsUi = read("src/components/studio/offers/refer-friend-rewards.tsx")
  const sectionUi = read("src/components/studio/offers/refer-friend-section.tsx")
  assert.match(rewardsUi, /<span>The first time the friend buys a class pack or membership, the member also gets<\/span>/)
  assert.match(rewardsUi, /<option value="none">nothing extra<\/option>/)
  const presets = [...rewardsUi.matchAll(/\{ value: "(?:free|percent):\d+", label: "([^"]+)"/g)].map((match) => match[1])
  assert.deepEqual(presets, ["a free class", "2 free classes", "25% off", "50% off"])
  assert.match(rewardsUi, /Once per friend\. Special offers don&apos;t count\./)
  assert.match(rewardsUi, /your own set-up \(kept as it is\)/, "saved choices that match no ready-made one are kept")
  assert.match(rewardsUi, /If the friend buys a class pack, the member also gets/, "Version B's editor says \"also gets\"")
  assert.match(rewardsUi, /\["SAME", "Nothing extra"\]/)
  assert.match(rewardsUi, /tiers: tiersForm\(view\?\.tiers \?\? null\),/, "a new Version B starts with nothing extra")
  assert.match(sectionUi, /Members means anyone with an account at your studio, not only people with a membership\./)
  assert.match(sectionUi, /<ExtraRewardSentence id="referral-extra-reward"/)
  for (const source of [rewardsUi, sectionUi]) {
    assert.doesNotMatch(source, /\binstead\b|regular class pack|bigger reward/i, "no wording left from when it replaced the normal reward")
    assert.doesNotMatch(source.replace(/\/\/.*$/gm, ""), /!<\/|!"/, "no exclamation marks")
  }
}

// Personal refer a friend links in emails and texts (Nov 2026): one campaign can need ~3,300 links,
// so they are read in one go and the missing ones made in chunks. A fake store stands in for the table.
function fakeLinkStore(initial: Record<string, string>, hooks: { beforeCreate?: (rows: Array<{ clientId: string; code: string }>) => void } = {}) {
  const byClient = new Map(Object.entries(initial))
  const calls = { find: [] as string[][], create: [] as Array<Array<{ clientId: string; code: string }>> }
  const store: import("../../src/lib/referral-logic").ReferralLinkStore = {
    async findCodes(clientIds) {
      calls.find.push([...clientIds])
      return clientIds.filter((id) => byClient.has(id)).map((clientId) => ({ clientId, code: byClient.get(clientId)! }))
    },
    async createLinks(rows) {
      calls.create.push(rows.map((row) => ({ ...row })))
      hooks.beforeCreate?.(rows)
      // ON CONFLICT DO NOTHING on both the member and the code.
      const taken = new Set(byClient.values())
      for (const row of rows) {
        if (byClient.has(row.clientId) || taken.has(row.code)) continue
        byClient.set(row.clientId, row.code)
        taken.add(row.code)
      }
    },
  }
  return { store, calls, byClient }
}

async function testBatchedReferralLinks() {
  // Existing links are kept; only the missing ones are made, in chunks; nobody else gets one.
  const people = Array.from({ length: 7 }, (_, index) => ({ id: `c${index}`, firstName: `Name${index}` }))
  const one = fakeLinkStore({ c0: "OLDLINK2345", c3: "OLDER2345" })
  let counter = 0
  const codes = await referral.ensureReferralLinkCodes([...people, people[1]], one.store, {
    chunkSize: 2,
    makeCode: (firstName) => `${String(firstName).toUpperCase().replace(/[^A-Z]/g, "")}${(counter += 1)}`,
  })
  assert.equal(codes.size, 7, "every recipient has a link, duplicates counted once")
  assert.equal(codes.get("c0"), "OLDLINK2345", "an existing link is never replaced")
  assert.equal(codes.get("c3"), "OLDER2345")
  assert.deepEqual(one.calls.find[0], people.map((person) => person.id), "one read for everyone's existing links")
  assert.deepEqual(one.calls.create.map((rows) => rows.length), [2, 2, 1], "missing links are made in chunks")
  assert.ok(one.calls.create.flat().every((row) => !["c0", "c3"].includes(row.clientId)), "no new link for someone who has one")
  assert.deepEqual([...one.byClient.keys()].sort(), people.map((person) => person.id).sort(), "no link for anyone outside the send")

  // A member who got their link elsewhere at the same moment keeps that link (like getOrCreateReferralLink).
  const race = fakeLinkStore({}, {
    beforeCreate: () => {
      if (!race.byClient.has("c1")) race.byClient.set("c1", "THEIRS2345")
    },
  })
  const raced = await referral.ensureReferralLinkCodes(people.slice(0, 2), race.store)
  assert.equal(raced.get("c1"), "THEIRS2345", "the link made elsewhere wins")
  assert.ok(raced.get("c0"), "the rest are still made")

  // A code that clashes with another member's is tried again with a fresh code.
  const clash = fakeLinkStore({ other: "MARY2222" })
  const attempts = ["MARY2222", "MARY2222", "MARY3333"]
  const clashed = await referral.ensureReferralLinkCodes([{ id: "c9", firstName: "Mary" }], clash.store, { makeCode: () => attempts.shift()! })
  assert.equal(clashed.get("c9"), "MARY3333")
  assert.equal(clash.calls.create.length, 3)

  // It gives up rather than looping forever, and nothing is sent without a link.
  const stuck = fakeLinkStore({ other: "SAME2222" })
  await assert.rejects(
    referral.ensureReferralLinkCodes([{ id: "c9", firstName: "Sam" }], stuck.store, { makeCode: () => "SAME2222" }),
    /Could not make a referral link/
  )
  assert.equal(stuck.calls.create.length, 6, "six tries, the same as one member's link")

  // Nobody to send to: no reads, no writes.
  const empty = fakeLinkStore({})
  assert.equal((await referral.ensureReferralLinkCodes([], empty.store)).size, 0)
  assert.equal(empty.calls.find.length + empty.calls.create.length, 0)

  // Real codes keep the normal link format.
  const real = fakeLinkStore({})
  const made = await referral.ensureReferralLinkCodes([{ id: "c1", firstName: "Aoife" }], real.store)
  assert.match(made.get("c1")!, /^AOIFE[2-9A-HJKMNP-Z]{4}$/)
  assert.equal(referral.REFERRAL_LINK_BATCH_SIZE, 500)

  // Wiring: the database version skips clashes instead of failing, and builds the usual /r/ URL.
  assert.match(server, /export async function getOrCreateReferralLinks[\s\S]*?ensureReferralLinkCodes\([\s\S]*?createMany\(\{ data: rows\.map\(\(row\) => \(\{ studioId, \.\.\.row \}\)\), skipDuplicates: true \}\)[\s\S]*?referralShareUrl\(code\)/)
  // Campaigns: refused at launch while refer a friend is off; links made only for this send's recipients.
  const queue = read("src/lib/campaign-deliveries.ts")
  assert.match(queue, /"Turn on refer a friend for members before sending a message with a personal refer a friend link\."/)
  assert.match(queue, /usedVariables\.has\(REFERRAL_LINK_VARIABLE_KEY\)[\s\S]{0,200}loadLiveReferralProgram\(campaign\.studioId\)[\s\S]{0,200}if \(!referralProgram\) throw new CampaignDeliveryError\(REFERRAL_LINK_NOT_LIVE_MESSAGE\)/)
  assert.match(queue, /if \(usesReferralLink\) \{[\s\S]{0,120}getOrCreateReferralLinks\(\s*campaign\.studioId,\s*recipients\.map/)
  assert.match(queue, /referralLink: referralLinksByClient\?\.get\(client\.id\) \?\? null/)
  // Automations: skipped with a reason while it is off; never sent with a blank link.
  const jobs = read("src/lib/automation-jobs.ts")
  assert.match(jobs, /if \(usesReferralLinkVariable\(job\.subject, job\.body, job\.htmlBody\)\) \{[\s\S]{0,1200}skippedReason: REFERRAL_LINK_OFF_SKIP_REASON/)
  assert.match(jobs, /getOrCreateReferralLink\(job\.studioId, job\.client\)/, "an automation makes only its own recipient's link")
  // The editors' button only shows when it is live for members.
  assert.match(read("src/app/api/studio/referrals/route.ts"), /probe"\) === "live"[\s\S]{0,120}personalReferralLinksLive\(\)/)
  assert.match(read("src/lib/referral-studio.ts"), /Boolean\(await loadLiveReferralProgram\(session\.user\.studioId\)\)/)
}

// Opening a link (Nov 2026): the member tapping their own link (signed in on the studio's site as
// themselves) isn't counted and sets no invite cookie; anyone else still counts. The real route and
// the real sign-in check run against a pretend database; nothing touches a real one.
async function testOwnLinkOpens() {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-only-secret"
  // The redirect is built from the app's own address; pin it so a developer's NEXTAUTH_URL
  // (http://localhost:3000 in .env.local) can't change what this test expects.
  process.env.NEXTAUTH_URL = "https://www.thecurrent.app"
  const stub = (relative: string, exports: Record<string, unknown>) => {
    const path = require.resolve(join(root, "src", "lib", relative))
    require.cache[path] = { id: path, filename: path, loaded: true, exports } as unknown as NodeJS.Module
  }
  const counted: string[] = []
  const versionOpens: string[] = []
  const link = { id: "link_1", code: "MARY7K2Q", studioId: "studio_1", clientId: "member_1", client: { isActive: true, studio: { id: "studio_1", subdomain: "reformed" } } }
  stub("db", {
    db: {
      clientReferralLink: {
        findUnique: async () => link,
        update: async (args: { where: { id: string } }) => counted.push(args.where.id),
      },
      client: { findFirst: async () => null },
    },
  })
  stub("referrals", {
    isMissingReferralTable: () => false,
    loadLiveReferralProgram: async () => ({ isActive: true }),
    resolveReferralTarget: async () => "/reformed/book?code=FRIEND",
  })
  stub("referral-split-test", { recordReferralVersionUse: async (input: { link: { id: string } }) => versionOpens.push(input.link.id) })
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { NextRequest } = require("next/server") as typeof import("next/server")
  const auth = require("../../src/lib/client-auth") as typeof import("../../src/lib/client-auth")
  const route = require("../../src/app/r/[code]/route") as typeof import("../../src/app/r/[code]/route")
  /* eslint-enable @typescript-eslint/no-require-imports */
  const quietErrors = console.error
  const open = async (cookie?: string, userAgent = "Mozilla/5.0 (iPhone)") => {
    counted.length = 0
    versionOpens.length = 0
    const headers: Record<string, string> = { "user-agent": userAgent }
    if (cookie) headers.cookie = cookie
    console.error = () => {}
    try {
      const response = await route.GET(new NextRequest("https://www.thecurrent.app/r/mary7k2q", { headers }), { params: Promise.resolve({ code: "mary7k2q" }) })
      return { response, setCookie: response.headers.get("set-cookie") || "", counted: counted.length, versionOpens: versionOpens.length }
    } finally {
      console.error = quietErrors
    }
  }
  const token = (clientId: string, studioId = "studio_1") => auth.createClientToken({ clientId, studioId, email: `${clientId}@example.test` })
  const cookieName = referral.referralCookieName("studio_1")

  const signedOut = await open()
  assert.equal(signedOut.response.status, 302)
  assert.equal(signedOut.response.headers.get("location"), "https://www.thecurrent.app/reformed/book?code=FRIEND")
  assert.equal(signedOut.counted, 1, "a signed-out visitor counts as an open")
  assert.equal(signedOut.versionOpens, 1, "and counts for the member's split test version")
  assert.match(signedOut.setCookie, new RegExp(`${cookieName}=`), "and gets the invite cookie")

  const owner = await open(`client_token_reformed=${token("member_1")}`)
  assert.equal(owner.response.status, 302, "the member still lands on the booking page")
  assert.equal(owner.response.headers.get("location"), signedOut.response.headers.get("location"))
  assert.equal(owner.counted, 0, "the member's own open is not counted")
  assert.equal(owner.versionOpens, 0, "and doesn't count as sharing in a split test")
  assert.doesNotMatch(owner.setCookie, new RegExp(cookieName), "and sets no invite cookie")

  const friend = await open(`client_token_reformed=${token("friend_1")}`)
  assert.equal(friend.counted, 1, "another signed-in member counts")
  assert.match(friend.setCookie, new RegExp(`${cookieName}=`))

  const otherStudio = await open(`client_token_reformed=${token("member_1", "studio_2")}`)
  assert.equal(otherStudio.counted, 1, "a sign-in from another studio is not the owner")
  const otherSite = await open(`client_token_riverflow=${token("member_1")}`)
  assert.equal(otherSite.counted, 1, "only this studio's sign-in is read")
  const forged = await open(`client_token_reformed=${token("member_1")}x`)
  assert.equal(forged.counted, 1, "a broken sign-in counts as signed out")

  const preview = await open(undefined, "WhatsApp/2.23")
  assert.equal(preview.counted + preview.versionOpens, 0, "link previews are still never counted")
  assert.equal(preview.setCookie, "")
}

// Forwarded pages (17 Nov 2026, Tommy: "doesn't seem to be tracking"): the member's code now stays
// in the address of the page their link opens ("ref="), the booking page hands it back, and the
// friend is remembered with the same cookie /r/CODE sets. A friend who signs in to an account they
// already had counts only if they have never been a customer. Same pretend database as above.
async function testForwardedInvitePage() {
  const server = read("src/lib/referrals.ts")
  assert.match(server, /const ref = program && linkCode \? \{ ref: linkCode \} : \{\}/, "the code is only added while the programme is on")
  assert.match(server, /buildSpecialOfferBookingPath\(studio\.subdomain, offer\.linkToken, tracking\)/, "the friend offer's page carries the code")
  assert.match(server, /if \(ref\.ref\) target\.set\("ref", ref\.ref\)/, "and so does the normal booking page")
  assert.match(
    server,
    /if \(input\.existingAccount && !\(await hasNeverBeenACustomer\(customerHistory\(input\.studio\.id, input\.client\.id\)\)\)\) return null/,
    "an account that has been a customer is never counted as a friend"
  )
  assert.match(server, /hasBooking: async \(\) => Boolean\(await db\.booking\.findFirst\(\{ where: \{ studioId, clientId, status: \{ not: "CANCELLED" \} \}/, "a cancelled booking alone doesn't make a customer")
  assert.match(server, /hasPlan: async \(\) => Boolean\(await db\.clientBookingPlan\.findFirst\(\{ where: \{ studioId, clientId \}/, "any pass or membership does, imported ones included")
  assert.match(server, /db\.clientCreditGrant\.findFirst\(\{ where: \{ studioId, clientId \}/, "so do credits they were ever given (imported packs, staff, gifts)")
  assert.match(server, /db\.clientLocationCreditBalance\.findFirst\(\{ where: \{ studioId, clientId, credits: \{ gt: 0 \} \}/)
  assert.match(server, /db\.client\.findFirst\(\{ where: \{ id: clientId, studioId, credits: \{ gt: 0 \} \}/)
  assert.match(server, /status: \{ in: \["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"\] \}/, "and any payment that went through, even if refunded later")
  // The rule itself, against a pretend history: any one kind of past makes them a customer.
  type Past = "hasBooking" | "hasPlan" | "hasCredits" | "hasPayment"
  const history = (past: Partial<Record<Past, boolean>>) => {
    const asked: string[] = []
    const answer = (name: Past) => async () => {
      asked.push(name)
      return past[name] === true
    }
    return { asked, store: { hasBooking: answer("hasBooking"), hasPlan: answer("hasPlan"), hasCredits: answer("hasCredits"), hasPayment: answer("hasPayment") } }
  }
  const blank = history({})
  assert.equal(await referral.hasNeverBeenACustomer(blank.store), true, "no past at all: still a new customer")
  assert.deepEqual(blank.asked, ["hasBooking", "hasPlan", "hasCredits", "hasPayment"], "every kind of past is checked")
  for (const kind of ["hasBooking", "hasPlan", "hasCredits", "hasPayment"] as const) {
    assert.equal(await referral.hasNeverBeenACustomer(history({ [kind]: true }).store), false, `${kind} alone makes them a customer`)
  }
  const booked = history({ hasBooking: true })
  await referral.hasNeverBeenACustomer(booked.store)
  assert.deepEqual(booked.asked, ["hasBooking"], "it stops at the first yes")
  assert.match(read("src/app/r/[code]/route.ts"), /resolveReferralTarget\(studio, program, link\.code\)/)
  const login = read("src/app/api/booking/[subdomain]/login/route.ts")
  assert.match(login, /await recordReferralSignup\(\{[\s\S]{0,400}existingAccount: true,[\s\S]{0,80}\}\)\s*cookieStore\.delete\(referralCookieName\(studio\.id\)\)/, "signing in uses the invite up, counted or not")
  assert.doesNotMatch(read("src/app/api/booking/[subdomain]/register/route.ts"), /existingAccount/, "a brand new sign-up always counts")
  const page = read("src/app/(booking)/[subdomain]/book/page.tsx")
  assert.match(page, /searchParams\.get\("ref"\)/)
  assert.match(page, /fetch\(`\/api\/booking\/\$\{subdomain\}\/referral\/friend`/)
  const friendRoute = read("src/app/api/booking/[subdomain]/referral/friend/route.ts")
  assert.doesNotMatch(friendRoute, /from "@\/lib\/session"|next-auth/, "the forwarded-page route never loads the studio login")

  const stub = (relative: string, exports: Record<string, unknown>) => {
    const path = require.resolve(join(root, "src", "lib", relative))
    require.cache[path] = { id: path, filename: path, loaded: true, exports } as unknown as NodeJS.Module
  }
  const counted: string[] = []
  const recorded: { clientId: string; cookieValue: string; existingAccount?: boolean }[] = []
  let programOn = true
  const links: Record<string, { id: string; code: string; studioId: string; clientId: string; client: { isActive: boolean } }> = {
    MARY7K2Q: { id: "link_1", code: "MARY7K2Q", studioId: "studio_1", clientId: "member_1", client: { isActive: true } },
    GONE7K2Q: { id: "link_2", code: "GONE7K2Q", studioId: "studio_1", clientId: "member_2", client: { isActive: false } },
    ELSE7K2Q: { id: "link_3", code: "ELSE7K2Q", studioId: "studio_2", clientId: "member_3", client: { isActive: true } },
  }
  stub("db", {
    db: {
      studio: { findUnique: async (args: { where: { subdomain: string } }) => (args.where.subdomain === "reformed" ? { id: "studio_1", name: "Reformed", subdomain: "reformed" } : null) },
      clientReferralLink: {
        findUnique: async (args: { where: { code: string } }) => links[args.where.code] ?? null,
        update: async (args: { where: { id: string } }) => counted.push(args.where.id),
      },
      client: { findFirst: async (args: { where: { id: string } }) => ({ id: args.where.id, email: `${args.where.id}@example.test`, firstName: "Fiona" }) },
    },
  })
  stub("referrals", {
    isMissingReferralTable: () => false,
    loadLiveReferralProgram: async () => (programOn ? { isActive: true } : null),
    recordReferralSignup: async (input: { client: { id: string }; cookieValue: string; existingAccount?: boolean }) =>
      recorded.push({ clientId: input.client.id, cookieValue: input.cookieValue, existingAccount: input.existingAccount }),
  })
  stub("referral-split-test", { recordReferralVersionUse: async () => undefined })
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { NextRequest } = require("next/server") as typeof import("next/server")
  const auth = require("../../src/lib/client-auth") as typeof import("../../src/lib/client-auth")
  const route = require("../../src/app/api/booking/[subdomain]/referral/friend/route") as typeof import("../../src/app/api/booking/[subdomain]/referral/friend/route")
  /* eslint-enable @typescript-eslint/no-require-imports */
  const cookieName = referral.referralCookieName("studio_1")
  const token = (clientId: string, studioId = "studio_1") => auth.createClientToken({ clientId, studioId, email: `${clientId}@example.test` })
  const arrive = async (code: unknown, cookie?: string, subdomain = "reformed", userAgent = "Mozilla/5.0 (iPhone)") => {
    counted.length = 0
    recorded.length = 0
    const headers: Record<string, string> = { "content-type": "application/json", "user-agent": userAgent }
    if (cookie) headers.cookie = cookie
    const request = new NextRequest(`https://www.thecurrent.app/api/booking/${subdomain}/referral/friend`, { method: "POST", headers, body: JSON.stringify({ code }) })
    const response = await route.POST(request, { params: Promise.resolve({ subdomain }) })
    return { status: response.status, body: await response.json(), setCookie: response.headers.get("set-cookie") || "", counted: counted.length, recorded: [...recorded] }
  }

  const forwarded = await arrive("mary7k2q")
  assert.equal(forwarded.status, 200)
  assert.deepEqual(forwarded.body, { ok: true })
  assert.equal(forwarded.counted, 1, "a forwarded page counts as an open")
  assert.match(forwarded.setCookie, new RegExp(`${cookieName}=MARY7K2Q\\.\\d+`), "and the friend is remembered for the member")
  assert.match(forwarded.setCookie, /HttpOnly/i)
  assert.match(forwarded.setCookie, /Max-Age=2592000/, "for the same 30 days as the link itself")

  const straightFromLink = await arrive("MARY7K2Q", `${cookieName}=${referral.referralCookieValue("MARY7K2Q")}`)
  assert.equal(straightFromLink.counted, 0, "a visit /r/CODE has just counted is not counted twice")
  assert.equal(straightFromLink.setCookie, "", "and its cookie is left alone")

  const otherMembersCookie = await arrive("MARY7K2Q", `${cookieName}=${referral.referralCookieValue("PAUL7K2Q")}`)
  assert.equal(otherMembersCookie.counted, 1, "the page in front of them wins over an older invite")
  assert.match(otherMembersCookie.setCookie, new RegExp(`${cookieName}=MARY7K2Q`))

  const owner = await arrive("MARY7K2Q", `client_token_reformed=${token("member_1")}`)
  assert.equal(owner.counted + owner.recorded.length, 0, "the member looking at their own page is not a friend")
  assert.equal(owner.setCookie, "")

  const signedInFriend = await arrive("MARY7K2Q", `client_token_reformed=${token("friend_1")}`)
  assert.equal(signedInFriend.counted, 0, "a signed-in visit is not an open (the code stays in their address, so it would count every time)")
  assert.equal(signedInFriend.recorded.length, 1, "someone already signed in is checked straight away")
  assert.equal(signedInFriend.recorded[0].clientId, "friend_1")
  assert.equal(signedInFriend.recorded[0].existingAccount, true, "under the never-been-a-customer rule")
  assert.match(signedInFriend.recorded[0].cookieValue, /^MARY7K2Q\.\d+$/)
  assert.doesNotMatch(signedInFriend.setCookie, new RegExp(`${cookieName}=MARY7K2Q`), "and no invite is left behind")

  for (const [label, code] of [["a made-up code", "NOPE7K2Q"], ["a member who has left", "GONE7K2Q"], ["another studio's member", "ELSE7K2Q"], ["rubbish", "<script>"], ["nothing", undefined]] as const) {
    const result = await arrive(code)
    assert.deepEqual(result.body, { ok: true }, `${label} gets the same answer`)
    assert.equal(result.counted, 0, `${label} is not counted`)
    assert.equal(result.setCookie, "", `${label} sets no cookie`)
  }
  const crawler = await arrive("MARY7K2Q", undefined, "reformed", "Mozilla/5.0 (compatible; Googlebot/2.1)")
  assert.equal(crawler.counted, 0, "crawlers and link previews are never counted")
  assert.equal(crawler.setCookie, "")
  const unknownStudio = await arrive("MARY7K2Q", undefined, "nowhere")
  assert.equal(unknownStudio.counted, 0)
  assert.equal(unknownStudio.setCookie, "")

  programOn = false
  const switchedOff = await arrive("MARY7K2Q")
  assert.equal(switchedOff.counted, 0, "nothing is counted while the programme is off")
  assert.equal(switchedOff.setCookie, "")
}

testBatchedReferralLinks().then(testOwnLinkOpens).then(testForwardedInvitePage).then(
  () => console.log("PASS: Refer a friend logic (codes, cookie, programme, counting, rewards, emails, switch and wiring)"),
  (error) => {
    console.error(error)
    process.exit(1)
  }
)
