import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// 29 September 2026 marketing upgrade: A/B tests, "Class pack running low", intro offer rule,
// "buy without picking a class" offer links and review request links. Pure checks plus source
// checks for the places that must all use the same rule.
import {
  assignCampaignVersions,
  campaignRunsAbTest,
  campaignVersionContent,
  parseCampaignAbFields,
} from "../../src/lib/marketing/campaign-ab-test"
import {
  getStepValidationError,
  normalizeAutomationSteps,
  pickAutomationVariant,
  toPersistedStepPayload,
} from "../../src/lib/automation-chain"
import { describeCreditsLeft, isCreditsLow, normalizeCreditsLowThreshold } from "../../src/lib/marketing/credits-low"
import {
  DEFAULT_STUDIO_BOOKING_FLOW_CONFIG,
  getIntroOfferEligibility,
  normalizeIntroOfferEligibility,
  parseStudioBookingFlowConfig,
} from "../../src/lib/booking-flow-config"
import { applyWelcomeOfferEdit, welcomeOfferEditsForMissingOffers } from "../../src/lib/welcome-offer-config"
import { renderAutomationMessage } from "../../src/lib/marketing/automation-message"
import {
  AUTOMATION_TRIGGER_KEYS,
  getAutomationTriggerValidationError,
  getAutomationVariableTokens,
} from "../../src/lib/marketing/automation-variables"
import { describeSwitchOnAudience } from "../../src/lib/marketing/automation-status"

const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8")

// --- Campaign A/B test -------------------------------------------------------------------------
const people = Array.from({ length: 101 }, (_, index) => `client-${index}`)
let seed = 7
const random = () => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}
const assigned = assignCampaignVersions(people, random)
assert.equal(assigned.length, 101)
assert.equal(assigned.filter((entry) => entry.version === "A").length, 51, "an odd one out gets version A")
assert.equal(assigned.filter((entry) => entry.version === "B").length, 50)
assert.deepEqual(assigned.map((entry) => entry.item), people, "everyone is kept, in order")
const firstHalfB = assigned.slice(0, 50).filter((entry) => entry.version === "B").length
assert.ok(firstHalfB > 10 && firstHalfB < 40, "versions are shuffled, not split by list order")
assert.deepEqual(assignCampaignVersions([]), [])

assert.equal(campaignRunsAbTest({ channel: "EMAIL", abTestEnabled: true, variantBSubject: "B", variantBBody: "Body" }), true)
assert.equal(campaignRunsAbTest({ channel: "SMS", abTestEnabled: true, variantBSubject: "B", variantBBody: "Body" }), false, "texts have no A/B test")
assert.equal(campaignRunsAbTest({ channel: "EMAIL", abTestEnabled: true, variantBSubject: "B", variantBBody: " " }), false)
assert.equal(campaignRunsAbTest({ channel: "EMAIL", abTestEnabled: false, variantBSubject: "B", variantBBody: "Body" }), false)
const campaign = { subject: "A", body: "Body A", htmlBody: "<p>A</p>", abTestEnabled: true, variantBSubject: "B", variantBBody: "Body B", variantBHtmlBody: null }
assert.deepEqual(
  { subject: campaignVersionContent(campaign, "B").subject, body: campaignVersionContent(campaign, "B").body, html: campaignVersionContent(campaign, "B").htmlBody },
  { subject: "B", body: "Body B", html: null },
  "version B never falls back to version A's design"
)
assert.equal(campaignVersionContent(campaign, "A"), campaign)
assert.equal(campaignVersionContent(campaign, null), campaign)
assert.deepEqual(parseCampaignAbFields({ abTestEnabled: false }, "EMAIL"), {
  ok: true,
  fields: { abTestEnabled: false, variantBSubject: null, variantBBody: null, variantBHtmlBody: null },
})
assert.equal(parseCampaignAbFields({ abTestEnabled: true, variantBSubject: "", variantBBody: "x" }, "EMAIL").ok, false)
assert.deepEqual(parseCampaignAbFields({ abTestEnabled: true, variantBSubject: " New ", variantBBody: " Hi ", variantBHtmlBody: "" }, "EMAIL"), {
  ok: true,
  fields: { abTestEnabled: true, variantBSubject: "New", variantBBody: "Hi", variantBHtmlBody: null },
})
assert.equal(parseCampaignAbFields({ abTestEnabled: true, variantBSubject: "x", variantBBody: "y" }, "SMS").ok, true)
assert.equal((parseCampaignAbFields({ abTestEnabled: true, variantBSubject: "x", variantBBody: "y" }, "SMS") as { fields: { abTestEnabled: boolean } }).fields.abTestEnabled, false)

const queue = read("src/lib/campaign-deliveries.ts")
assert.match(queue, /campaignTemplates = \[[\s\S]{0,200}campaign\.variantBSubject, campaign\.variantBBody, campaign\.variantBHtmlBody[\s\S]{0,200}extractCampaignTemplateVariableKeys\(\.\.\.campaignTemplates\)/, "version B's variables are checked before queueing")
assert.match(queue, /campaignVersionContent\(campaign, version\)/, "each delivery is rendered from its own version")
assert.match(queue, /variant: version,/, "each delivery records its version")

// --- Automation A/B test -----------------------------------------------------------------------
const steps = normalizeAutomationSteps([
  { id: "step-1", order: 0, channel: "EMAIL", subject: "A", body: "Body A", variantB: { subject: "B", body: "Body B", htmlBody: "" } },
  { id: "step-2", order: 1, channel: "SMS", body: "Text", variantB: { subject: "B", body: "Body B" } },
  { id: "step-3", order: 2, channel: "EMAIL", subject: "A", body: "Body", variantB: { subject: "", body: "", htmlBody: "" } },
])
assert.deepEqual(steps[0].variantB, { subject: "B", body: "Body B", htmlBody: null })
assert.equal(steps[1].variantB, null, "texts have no A/B test")
assert.equal(steps[2].variantB, null, "an empty version B is dropped")
assert.equal(toPersistedStepPayload(steps)[0].variantB?.subject, "B")
assert.equal(getStepValidationError(steps), null)
assert.match(
  getStepValidationError(normalizeAutomationSteps([{ id: "s", channel: "EMAIL", subject: "A", body: "Body", variantB: { subject: "B", body: "" } }])) || "",
  /Version B of step 1 needs a subject and a message/
)
const versions = Array.from({ length: 400 }, (_, index) => pickAutomationVariant("automation-1", `client-${index}`))
const bCount = versions.filter((version) => version === "B").length
assert.ok(bCount > 150 && bCount < 250, `about half get version B (${bCount} of 400)`)
assert.equal(pickAutomationVariant("automation-1", "client-7"), pickAutomationVariant("automation-1", "client-7"), "a person always gets the same version")
const jobs = read("src/lib/automation-jobs.ts")
assert.match(jobs, /variant === "B" && step\.variantB[\s\S]{0,160}subject: step\.variantB\.subject, body: step\.variantB\.body, htmlBody: step\.variantB\.htmlBody/)
assert.match(jobs, /variant: seed\.variant \|\| null,/)
assert.equal(
  getAutomationTriggerValidationError({
    trigger: "WELCOME",
    segmentCount: 0,
    steps: [{ subject: "Hi", body: "Hi", variantB: { subject: "Hi", body: "Your class {className}" } }],
  }),
  "Step 1: {className} can't be filled in for this trigger. Remove it to save.",
  "version B's variables are checked too"
)

// --- Class pack running low --------------------------------------------------------------------
assert.ok((AUTOMATION_TRIGGER_KEYS as readonly string[]).includes("CREDITS_LOW"))
for (const token of ["{creditsLeft}", "{packName}", "{packExpiryDate}"]) {
  assert.ok(getAutomationVariableTokens("CREDITS_LOW").includes(token), `${token} is offered`)
}
assert.equal(normalizeCreditsLowThreshold(undefined), 1)
assert.equal(normalizeCreditsLowThreshold(""), 1)
assert.equal(normalizeCreditsLowThreshold("3"), 3)
assert.equal(normalizeCreditsLowThreshold(0), 0)
assert.equal(normalizeCreditsLowThreshold(99), 20)
assert.equal(normalizeCreditsLowThreshold(-2), 1)
assert.equal(isCreditsLow(1, 1), true)
assert.equal(isCreditsLow(0, 1), true)
assert.equal(isCreditsLow(2, 1), false)
assert.equal(isCreditsLow(null, 1), false)
assert.equal(describeCreditsLeft(1), "1 credit")
assert.equal(describeCreditsLeft(0), "0 credits")
assert.match(describeSwitchOnAudience({ trigger: "CREDITS_LOW", creditsThreshold: 2 }), /Nobody is emailed straight away[\s\S]*2 credits or fewer\. Once per pack\./)
assert.match(jobs, /idempotencyPrefix: `automation:\$\{automation\.id\}:credits_low:\$\{pack\.id\}`/, "once per pack")
assert.match(jobs, /clientCreditGrant: \{ kind: "PACK" \}/, "only class pack credits start it")
assert.match(jobs, /skippedReason: "Client has more credits now"/, "not sent after a top-up")
assert.match(jobs, /automation\.trigger === "CREDITS_LOW"\s*\) \{\s*return done/, "switching it on emails nobody about the past")
assert.match(read("prisma/schema.prisma"), /CREDITS_LOW \/\/ Credits left from a class pack/)

// --- Intro offer rule --------------------------------------------------------------------------
assert.equal(normalizeIntroOfferEligibility(undefined), "not_bought_before", "every studio defaults to 'anyone who hasn't bought it'")
assert.equal(normalizeIntroOfferEligibility("new_customers_only"), "new_customers_only")
assert.equal(normalizeIntroOfferEligibility("junk"), "not_bought_before")
assert.equal(getIntroOfferEligibility(null), "not_bought_before")
assert.equal(getIntroOfferEligibility({ normal: { introOfferEligibility: "new_customers_only" } }), "new_customers_only")
assert.equal(parseStudioBookingFlowConfig(undefined).normal.introOfferEligibility, "not_bought_before")
assert.equal(DEFAULT_STUDIO_BOOKING_FLOW_CONFIG.normal.introOfferEligibility, "not_bought_before")
assert.equal(parseStudioBookingFlowConfig({ normal: { introOfferEligibility: "new_customers_only" } }).normal.introOfferEligibility, "new_customers_only", "the saved rule survives a save of the booking settings")
const edited = applyWelcomeOfferEdit(undefined, { kind: "eligibility", value: "new_customers_only" })
assert.equal(edited.normal.introOfferEligibility, "new_customers_only")
assert.deepEqual(welcomeOfferEditsForMissingOffers(undefined, [{ kind: "eligibility", value: "new_customers_only" }]), [], "the rule is never 'a removed offer'")
const eligibilityLib = read("src/lib/intro-offer-eligibility.ts")
assert.match(eligibilityLib, /status: \{ notIn: \["REFUNDED", "VOID"\] \}/, "a fully refunded intro doesn't count as bought")
for (const file of [
  "src/app/api/booking/[subdomain]/me/route.ts",
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts",
  "src/app/api/booking/[subdomain]/confirm-payment/route.ts",
  "src/app/api/mobile/schedule/route.ts",
  "src/app/api/mobile/schedule/book/route.ts",
  "src/app/api/mobile/schedule/confirm-payment/route.ts",
  "src/lib/booking-payment-settlement.ts",
  "src/lib/payments/provider-credit-purchase.ts",
]) {
  assert.match(read(file), /isClientIntroEligible\(/, `${file} asks the studio's intro rule`)
}
for (const file of ["src/app/(booking)/[subdomain]/book/page.tsx", "src/app/(booking)/[subdomain]/embed/page.tsx"]) {
  assert.match(read(file), /introEligible: typeof client\?\.introEligible === "boolean" \? client\.introEligible/, `${file} shows the intro by the studio's rule`)
}

// --- "Buy without picking a class" offer links -------------------------------------------------
const offers = read("src/lib/special-offers.ts")
assert.match(offers, /if \(offer\.creditsOnly\) \{\s*throw new SpecialOfferError\("CREDITS_ONLY_OFFER"/, "the class checkout refuses a no-class offer")
assert.match(offers, /if \(!offer\.creditsOnly\) \{\s*throw new SpecialOfferError\("CLASS_REQUIRED"/, "the credits checkout refuses a book-a-class offer")
const creditRoute = read("src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts")
assert.match(creditRoute, /prepareSpecialOfferCreditsCheckout\(/)
assert.match(creditRoute, /reserveSpecialOfferForCreditsCheckout\(/)
assert.equal((creditRoute.match(/attachSpecialOfferRedemptionToPayment\(/g) || []).length, 3, "the hold is attached on both payment routes (and a resumed checkout)")
assert.match(creditRoute, /releaseSpecialOfferReservation\(specialOfferRedemptionId\)/, "a failed checkout lets the hold go")
for (const file of ["src/lib/credit-purchase-settlement.ts", "src/lib/payments/provider-credit-purchase.ts"]) {
  const source = read(file)
  assert.match(source, /specialOfferUseStillAvailable\(tx, /, `${file} re-checks the offer's limits`)
  assert.match(source, /redeemSpecialOfferForPayment\(tx, /, `${file} marks the offer used`)
}
assert.match(read("src/app/(booking)/[subdomain]/book/page.tsx"), /offerCreditsOnly && offerTokenFromUrl \? \{ specialOfferToken: offerTokenFromUrl \}/)

// --- Review request links ----------------------------------------------------------------------
const withLink = renderAutomationMessage({
  channel: "EMAIL",
  subject: "How was it?",
  body: "Hi {firstName}",
  htmlBody: "<html><body><p>Hi</p></body></html>",
  vars: { firstName: "Ava", reviewLink: "https://studio.example/review/abc" },
  optOutUrl: null,
  addReviewLink: true,
})
assert.match(withLink.body, /Leave a review: https:\/\/studio\.example\/review\/abc/)
assert.match(withLink.htmlBody || "", /<a href="https:\/\/studio\.example\/review\/abc">Leave a review<\/a><\/p><\/body>/, "the button goes inside the email")
const placed = renderAutomationMessage({
  channel: "EMAIL",
  subject: "How was it?",
  body: "Tell us: {reviewLink}",
  htmlBody: null,
  vars: { reviewLink: "https://studio.example/review/abc" },
  optOutUrl: null,
  addReviewLink: true,
})
assert.equal((placed.body.match(/review\/abc/g) || []).length, 1, "a link the studio placed itself is not added twice")
assert.doesNotMatch(read("src/lib/teacher-reviews.ts"), /localhost:3000/, "review links never point at localhost")

// --- Review round fixes -------------------------------------------------------------------------
// A booking keeps the job key it was first asked with; only this automation's own job lifts the
// "last 3 days" limit (a review opened by a class follow-up email doesn't).
assert.match(jobs, /existingPrefixByBooking\.set\(job\.bookingId, job\.idempotencyKey\.replace\(\/:step:\[\^:\]\+\$\/, ""\)\)/)
assert.match(jobs, /if \(!existingPrefix && !isRecentForReviewRequest\(/)
// Win-back bulk syncs keep each person's A/B version on create and refresh.
const bulk = jobs.slice(jobs.indexOf("async function syncInactiveAutomationPage"), jobs.indexOf("async function queueBirthdayJobsForClient"))
assert.equal((bulk.match(/variant: seed\.variant \|\| null/g) || []).length, 2)
// A checkout whose offer hold ran out is closed when the same customer starts again.
assert.match(offers, /const stale = hold\.status === "EXPIRED" \|\| hold\.reservationExpiresAt <= input\.now/)
assert.match(offers, /const toClose = \[\.\.\.staleHolds, \.\.\.liveHolds\.slice\(0, needed\)\]/)
// Refusals after the hold is taken let it go.
assert.equal((creditRoute.match(/await releaseHeldUses\(\)/g) || []).length, 3)

console.log("Marketing upgrade (29 Sep 2026) logic passed")
