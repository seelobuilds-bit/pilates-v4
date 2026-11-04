import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Prisma } from "@prisma/client"

// "Came through a friend / affiliate / QR code" groups and the ready-made membership offer email
// (Nov 2026). Runs the real group evaluator against an in-memory database stub (same approach as
// segment-purchase-rules-logic), so no database is opened.

const root = process.cwd()
const readSource = (file: string) => readFileSync(join(root, file), "utf8")

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(request: string, parent: unknown, isMain: boolean, options?: unknown) {
  const resolvedRequest = request.startsWith("@/") ? join(root, "src", request.slice(2)) : request
  return originalResolveFilename.call(this, resolvedRequest, parent, isMain, options)
}

const DAY = 24 * 60 * 60 * 1000
const now = new Date()
const ago = (days: number) => new Date(now.getTime() - days * DAY)

type FixtureClient = { id: string; firstName: string; bookedDaysAgo?: number[] }
let fixtureClients: FixtureClient[] = []
let fixtureMembers: string[] = []
let fixturePausedMembers: string[] = []
let fixtureSegments: Array<{ id: string; studioId: string; name: string; description: string | null; rules: unknown }> = []
let membershipStatusesAsked: string[] = []
let fixtureReferrals: Array<{ referredClientId: string; studioId: string }> = []
let fixtureEnrollments: Array<{ clientId: string | null; affiliateLinkId: string | null; studioId: string }> = []
let fixtureQrSignups: Array<{ clientId: string; studioId: string }> = []
let referralTableMissing = false
let sourceQueries = 0

const missingTable = () =>
  new Prisma.PrismaClientKnownRequestError("The table `public.ClientReferral` does not exist", { code: "P2021", clientVersion: "test" })

type InFilter = { in?: string[] } | undefined
const inList = (filter: unknown) => (filter && typeof filter === "object" && "in" in filter ? (filter as InFilter)?.in : undefined)

const dbStub = {
  client: {
    findMany: async (args: { where?: { id?: unknown } }) => {
      const only = inList(args?.where?.id)
      return fixtureClients
        .filter((client) => !only || only.includes(client.id))
        .map((client) => ({
          id: client.id,
          firstName: client.firstName,
          lastName: "Test",
          email: `${client.id}@example.test`,
          phone: null,
          credits: 0,
          isActive: true,
          marketingEmailOptIn: true,
          marketingSmsOptIn: false,
          createdAt: ago(20),
          birthday: null,
        }))
    },
  },
  studio: { findUnique: async () => null },
  clientBookingPlan: {
    findMany: async (args: { where?: { clientId?: unknown; status?: unknown } }) => {
      const only = inList(args?.where?.clientId)
      const statuses = inList(args?.where?.status) || []
      membershipStatusesAsked = statuses
      const plans = [
        ...fixtureMembers.map((clientId) => ({ clientId, status: "active" })),
        ...fixturePausedMembers.map((clientId) => ({ clientId, status: "paused" })),
      ]
      return plans.filter((plan) => statuses.includes(plan.status) && (!only || only.includes(plan.clientId)))
    },
  },
  segment: { findMany: async () => fixtureSegments },
  clientReferral: {
    findMany: async (args: { where: { studioId: string; referredClientId?: unknown } }) => {
      sourceQueries += 1
      if (referralTableMissing) throw missingTable()
      const only = inList(args.where.referredClientId)
      return fixtureReferrals.filter((row) => row.studioId === args.where.studioId && (!only || only.includes(row.referredClientId)))
    },
  },
  vaultEnrollment: {
    findMany: async (args: { where: { clientId?: unknown; affiliateLinkId?: unknown; course?: { studioId?: string } } }) => {
      sourceQueries += 1
      assert.deepEqual(args.where.affiliateLinkId, { not: null }, "only enrolments made through an affiliate link")
      const only = inList(args.where.clientId)
      return fixtureEnrollments.filter(
        (row) =>
          row.affiliateLinkId &&
          row.clientId &&
          row.studioId === args.where.course?.studioId &&
          (!only || only.includes(row.clientId))
      )
    },
  },
  qrCodeSignup: {
    findMany: async (args: { where: { studioId: string; clientId?: unknown } }) => {
      sourceQueries += 1
      const only = inList(args.where.clientId)
      return fixtureQrSignups.filter((row) => row.studioId === args.where.studioId && (!only || only.includes(row.clientId)))
    },
  },
  $queryRaw: async (strings: TemplateStringsArray) => {
    if (strings.join("").includes('FROM "Booking" b')) {
      return fixtureClients.flatMap((client) =>
        (client.bookedDaysAgo || []).map((days) => ({
          clientId: client.id,
          createdAt: ago(days + 2),
          startTime: ago(days),
          locationId: "loc_1",
          locationName: "Donegal",
          classTypeId: "ct_reformer",
          classTypeName: "Reformer",
        }))
      )
    }
    // Purchase history: nobody has bought anything through checkout in these fixtures.
    return []
  },
}
const dbModulePath = require.resolve(join(root, "src", "lib", "db"))
require.cache[dbModulePath] = { id: dbModulePath, filename: dbModulePath, loaded: true, exports: { db: dbStub } } as unknown as NodeJS.Module

/* eslint-disable @typescript-eslint/no-require-imports */
const { evaluateSegmentRulesForStudio, describeSegmentCondition, getSegmentSummaries } = require("../../src/lib/segments") as typeof import("../../src/lib/segments")
const cameThrough = require("../../src/lib/segment-came-through") as typeof import("../../src/lib/segment-came-through")
const recipe = require("../../src/lib/marketing/referral-membership-recipe") as typeof import("../../src/lib/marketing/referral-membership-recipe")
const preview = require("../../src/lib/marketing-message-preview") as typeof import("../../src/lib/marketing-message-preview")
const attribution = require("../../src/lib/marketing/email-attribution") as typeof import("../../src/lib/marketing/email-attribution")
const automationVariables = require("../../src/lib/marketing/automation-variables") as typeof import("../../src/lib/marketing/automation-variables")
/* eslint-enable @typescript-eslint/no-require-imports */

async function main() {
  // --- the rule on its own -------------------------------------------------------------------------
  const { matchesCameThroughCondition, CAME_THROUGH_FIELD } = cameThrough
  const friend = new Set(["friend"] as const)
  const affiliate = new Set(["affiliate"] as const)
  const qr = new Set(["qr_code"] as const)
  assert.equal(matchesCameThroughCondition(friend, "is", "friend"), true)
  assert.equal(matchesCameThroughCondition(affiliate, "is", "friend"), false)
  assert.equal(matchesCameThroughCondition(affiliate, "is", "friend_or_affiliate"), true)
  assert.equal(matchesCameThroughCondition(qr, "is", "friend_or_affiliate"), false, "a QR code is not a friend or affiliate")
  assert.equal(matchesCameThroughCondition(qr, "is", "any_link"), true)
  assert.equal(matchesCameThroughCondition(null, "is", "friend"), false, "no link at all")
  assert.equal(matchesCameThroughCondition(null, "is_not", "friend"), true)
  assert.equal(matchesCameThroughCondition(friend, "is_not", "friend_or_affiliate"), false)
  assert.equal(matchesCameThroughCondition(friend, "is", ""), false, "an empty value never matches")
  assert.equal(matchesCameThroughCondition(null, "is_not", "bogus"), false, "an unknown value never matches, even negated")
  assert.equal(matchesCameThroughCondition(friend, "eq", "friend"), false, "unknown operator")
  assert.equal(
    describeSegmentCondition({ field: CAME_THROUGH_FIELD, operator: "is", value: "friend_or_affiliate" }),
    "Came through a friend or an affiliate link"
  )
  assert.equal(describeSegmentCondition({ field: CAME_THROUGH_FIELD, operator: "is_not", value: "qr_code" }), "Did not come through a QR code")

  // --- the ready-made groups through the real evaluator -------------------------------------------
  // ana: friend, been to a class, no membership   bea: affiliate, no classes yet, no membership
  // cat: friend with a membership                 dee: QR code only    eve: walked in
  // fay: another studio's referral, and an affiliate enrolment on another studio's course
  fixtureClients = [
    { id: "ana", firstName: "Ana", bookedDaysAgo: [2] },
    { id: "bea", firstName: "Bea" },
    { id: "cat", firstName: "Cat", bookedDaysAgo: [10, 3] },
    { id: "dee", firstName: "Dee", bookedDaysAgo: [1] },
    { id: "eve", firstName: "Eve", bookedDaysAgo: [5] },
    { id: "fay", firstName: "Fay" },
  ]
  fixtureMembers = ["cat"]
  fixtureReferrals = [
    { referredClientId: "ana", studioId: "studio_1" },
    { referredClientId: "cat", studioId: "studio_1" },
    { referredClientId: "fay", studioId: "studio_2" },
  ]
  fixtureEnrollments = [
    { clientId: "bea", affiliateLinkId: "aff_1", studioId: "studio_1" },
    { clientId: "eve", affiliateLinkId: null, studioId: "studio_1" },
    { clientId: "fay", affiliateLinkId: "aff_9", studioId: "studio_2" },
  ]
  fixtureQrSignups = [{ clientId: "dee", studioId: "studio_1" }]

  const members = async (rules: unknown, clientIds?: string[]) =>
    (await evaluateSegmentRulesForStudio("studio_1", rules, clientIds ? { clientIds } : undefined)).clients.map((client) => client.id).sort()

  assert.deepEqual(await members(cameThrough.CAME_THROUGH_FRIEND_PRESET.rules), ["ana", "cat"])
  assert.deepEqual(await members(cameThrough.CAME_THROUGH_AFFILIATE_PRESET.rules), ["bea"], "an enrolment without an affiliate link doesn't count")
  assert.deepEqual(await members(cameThrough.CAME_THROUGH_QR_CODE_PRESET.rules), ["dee"])
  assert.deepEqual(
    await members(cameThrough.CAME_THROUGH_NO_MEMBERSHIP_PRESET.rules),
    ["ana", "bea"],
    "friends and affiliate sign-ups without a membership; members and QR sign-ups are left out"
  )
  assert.deepEqual(
    await members(cameThrough.CAME_THROUGH_FIRST_CLASS_NO_MEMBERSHIP_PRESET.rules),
    ["ana"],
    "only once they have been to a class"
  )
  assert.deepEqual(
    await members({ operator: "AND", conditions: [{ field: CAME_THROUGH_FIELD, operator: "is_not", value: "any_link" }] }),
    ["eve", "fay"],
    "another studio's referral or course doesn't count here"
  )

  // A booked class that hasn't happened yet is not "been to a class".
  fixtureClients.push({ id: "gus", firstName: "Gus", bookedDaysAgo: [-2] })
  fixtureReferrals.push({ referredClientId: "gus", studioId: "studio_1" })
  assert.deepEqual(await members(cameThrough.CAME_THROUGH_FIRST_CLASS_NO_MEMBERSHIP_PRESET.rules), ["ana"])

  // Groups without the rule never read the link tables.
  sourceQueries = 0
  await members({ operator: "AND", conditions: [{ field: "total_bookings", operator: "gte", value: 1 }] })
  assert.equal(sourceQueries, 0, "link tables are only read for groups that use the rule")

  // Before the refer-a-friend SQL has run, nobody came through a friend, and nothing breaks.
  referralTableMissing = true
  assert.deepEqual(await members(cameThrough.CAME_THROUGH_FRIEND_PRESET.rules), [])
  assert.deepEqual(await members(cameThrough.CAME_THROUGH_NO_MEMBERSHIP_PRESET.rules), ["bea"])
  referralTableMissing = false

  // --- the stop rule ------------------------------------------------------------------------------
  // The worker checks each unsent "Joins a Segment" step against the group for that one person
  // (evaluateStoredSegment with clientIds) and skips it once they have left the group.
  const recipeGroup = recipe.referralMembershipTiming("first_class").group
  assert.deepEqual(await members(recipeGroup.rules, ["ana"]), ["ana"], "still in the group: the email sends")
  fixtureMembers = ["cat", "ana"]
  assert.deepEqual(await members(recipeGroup.rules, ["ana"]), [], "bought a membership: out of the group, the rest is skipped")
  assert.deepEqual(await members(recipe.referralMembershipTiming("signup").group.rules, ["ana"]), [])
  fixtureMembers = ["cat"]

  // --- review fix 3: a paused membership counts as having a membership for these groups ------------
  // hal came through a friend, has been to a class and has paused their membership.
  fixtureClients.push({ id: "hal", firstName: "Hal", bookedDaysAgo: [4] })
  fixtureReferrals.push({ referredClientId: "hal", studioId: "studio_1" })
  fixturePausedMembers = ["hal"]
  assert.deepEqual(await members(cameThrough.CAME_THROUGH_NO_MEMBERSHIP_PRESET.rules), ["ana", "bea", "gus"], "a paused member is never offered a membership")
  assert.deepEqual(await members(cameThrough.CAME_THROUGH_FIRST_CLASS_NO_MEMBERSHIP_PRESET.rules), ["ana"])
  assert.ok(membershipStatusesAsked.includes("paused"), "paused plans are read")
  assert.ok(membershipStatusesAsked.includes("active") && membershipStatusesAsked.includes("ending"))
  // The shared rule studios already use is unchanged: paused still isn't "active".
  const sharedNoActive = {
    operator: "AND",
    conditions: [
      { field: CAME_THROUGH_FIELD, operator: "is", value: "friend" },
      { field: "active_membership", operator: "has_not", value: null },
    ],
  }
  assert.deepEqual(await members(sharedNoActive), ["ana", "gus", "hal"], "existing 'Does not have an active membership' groups keep their members")
  assert.deepEqual(
    await members({ operator: "AND", conditions: [{ field: "active_membership", operator: "has", value: null }] }),
    ["cat"],
    "existing 'Has an active membership' groups don't gain paused members"
  )
  // Paused and then back to active: still has a membership. Paused plan ended: offered again.
  fixtureMembers = ["cat", "hal"]
  assert.deepEqual(await members(cameThrough.CAME_THROUGH_FIRST_CLASS_NO_MEMBERSHIP_PRESET.rules, ["hal"]), [])
  fixtureMembers = ["cat"]
  fixturePausedMembers = []
  assert.deepEqual(await members(cameThrough.CAME_THROUGH_FIRST_CLASS_NO_MEMBERSHIP_PRESET.rules, ["hal"]), ["hal"])
  fixturePausedMembers = ["hal"]
  assert.equal(
    describeSegmentCondition({ field: "active_membership", operator: cameThrough.NO_MEMBERSHIP_AT_ALL_OPERATOR, value: null }),
    "Has no membership, not even a paused one"
  )
  assert.equal(describeSegmentCondition({ field: "active_membership", operator: "has_not", value: null }), "Does not have an active membership")
  assert.equal(cameThrough.matchesNoMembershipAtAll({ hasActiveMembership: false, hasPausedMembership: true }), false)
  assert.equal(cameThrough.matchesNoMembershipAtAll({ hasActiveMembership: true, hasPausedMembership: false }), false)
  assert.equal(cameThrough.matchesNoMembershipAtAll({ hasActiveMembership: false, hasPausedMembership: false }), true)
  const segmentForm = readSource("src/components/studio/segment-form.tsx")
  assert.match(
    segmentForm,
    /active_membership: \[[\s\S]{0,300}value: NO_MEMBERSHIP_AT_ALL_OPERATOR, label: NO_MEMBERSHIP_AT_ALL_LABEL/,
    "studios can pick the stricter rule in the group builder (so editing a ready-made group keeps it)"
  )

  const jobsSource = readSource("src/lib/automation-jobs.ts")
  assert.match(
    jobsSource,
    /job\.trigger === "SEGMENT_JOINED"[\s\S]{0,400}clientIsInAnyAutomationSegment\(job\.automation, job\.clientId\)[\s\S]{0,400}skippedReason: "Client left the segment"/,
    "the worker still skips a Joins a Segment step once the person has left the group"
  )
  assert.match(jobsSource, /evaluateStoredSegment\(segment, \{ clientIds: \[clientId\] \}\)/)
  assert.match(jobsSource, /skippedReason: "Marketing consent not recorded"/, "automatic emails still need marketing consent")

  // --- the ready-made automation ------------------------------------------------------------------
  const defaults = recipe.REFERRAL_MEMBERSHIP_AUTOMATION_DEFAULTS
  assert.equal(defaults.trigger, "SEGMENT_JOINED")
  assert.equal(defaults.stopOnBooking, false, "booking a class must not stop a follow-up meant for after classes")
  assert.equal(defaults.repeatOnRejoin, false, "each person gets it once")
  assert.equal(recipe.referralMembershipTiming("first_class").group, cameThrough.CAME_THROUGH_FIRST_CLASS_NO_MEMBERSHIP_PRESET)
  assert.equal(recipe.referralMembershipTiming("signup").group, cameThrough.CAME_THROUGH_NO_MEMBERSHIP_PRESET)
  assert.equal(recipe.referralMembershipTiming("nonsense").value, "first_class")
  for (const timing of recipe.REFERRAL_MEMBERSHIP_TIMINGS) {
    assert.equal(
      timing.group.rules.conditions.some(
        (condition) => condition.field === "active_membership" && condition.operator === cameThrough.NO_MEMBERSHIP_AT_ALL_OPERATOR
      ),
      true,
      "every timing watches a group with no membership, not even a paused one, which is what stops it"
    )
    assert.ok(timing.delayDays > 0, "a step needs a delay above 0")
  }
  const draftPage = readSource("src/app/(dashboard)/studio/marketing/automations/new/page.tsx")
  assert.match(draftPage, /Save as draft \(stays off\)/, "the builder still saves new automations switched off")
  assert.doesNotMatch(draftPage, /status: "ACTIVE"/, "the recipe never switches itself on")

  const builder = recipe.buildReferralMembershipEmail()
  const text = preview.buildPlainTextFromMarketingEmailBuilder(builder)
  assert.deepEqual(
    automationVariables.findUnsupportedAutomationVariables("SEGMENT_JOINED", [defaults.subject, defaults.preheader, text]),
    [],
    "the default wording only uses variables a Joins a Segment email can fill in"
  )
  assert.equal(
    automationVariables.getAutomationTriggerValidationError({
      trigger: defaults.trigger,
      segmentCount: 1,
      steps: [{ subject: defaults.subject, body: text, htmlBody: null }],
    }),
    null
  )
  const button = (doc: typeof builder) => doc.blocks.find((block) => block.id === recipe.REFERRAL_MEMBERSHIP_OFFER_BUTTON_ID)
  assert.equal(button(builder)?.url, "{bookingLink}", "no offer picked: the button books a class")

  // Picking an offer keeps the studio's own words.
  const edited = { ...builder, blocks: builder.blocks.map((block) => (block.id === "text-1" ? { ...block, content: "Our own words" } : block)) }
  const offerUrl = "https://www.thecurrent.app/reformed/offer/ZT5_liXf6MbyfAId0h6x2lnT"
  const withOffer = recipe.setReferralMembershipOfferUrl(edited, offerUrl)
  assert.equal(button(withOffer)?.url, offerUrl)
  assert.equal(withOffer.blocks.find((block) => block.id === "text-1")?.content, "Our own words")
  assert.equal(button(recipe.setReferralMembershipOfferUrl(withOffer, null))?.url, "{bookingLink}")
  const withoutButton = { ...builder, blocks: builder.blocks.filter((block) => block.type !== "button") }
  const restored = recipe.setReferralMembershipOfferUrl(withoutButton, offerUrl)
  assert.equal(restored.blocks[2].id, recipe.REFERRAL_MEMBERSHIP_OFFER_BUTTON_ID, "a removed button comes back after the first text")

  const codeLink = recipe.referralMembershipCodeLink({ origin: "https://www.thecurrent.app/", subdomain: "reformed", code: "welcome10" })
  assert.equal(codeLink, "https://www.thecurrent.app/reformed/book?promo=WELCOME10")

  // "Booked from this email" / "Sales after this email" read the offer or code from every automation step.
  const htmlWithCode = preview.buildMarketingEmailHtml({
    subject: defaults.subject,
    body: text,
    builder: recipe.setReferralMembershipOfferUrl(builder, codeLink),
    renderMode: "template",
  })
  assert.deepEqual(attribution.extractPromoLinkCodes(htmlWithCode), ["WELCOME10"], "the code link is counted like any other email's")
  const htmlWithOffer = preview.buildMarketingEmailHtml({ subject: defaults.subject, body: text, builder: withOffer, renderMode: "template" })
  assert.ok(htmlWithOffer.includes(`href="${offerUrl}"`), "the offer link is in the saved email")
  assert.match(htmlWithOffer, /\/offer\/ZT5_liXf6MbyfAId0h6x2lnT/, "the offer link token is in the email for the offer matcher")
  assert.match(
    readSource("src/lib/marketing/email-attribution.ts"),
    /automation\.steps\.flatMap\(\(step\) => \[step\.body, step\.htmlBody/,
    "attribution scans every automation step for offer links and codes"
  )

  // An offer only for people sent it by a campaign doesn't let automatic email recipients in.
  assert.equal(recipe.offerBlocksGroup({ audience: "ANYONE", segmentIds: [] }, "seg_1"), false)
  assert.equal(recipe.offerBlocksGroup({ audience: "RECIPIENTS", segmentIds: [] }, "seg_1"), true)
  assert.equal(recipe.offerBlocksGroup({ audience: "RECIPIENTS", segmentIds: ["seg_1"] }, "seg_1"), false)
  assert.equal(recipe.offerBlocksGroup({ audience: "RECIPIENTS", segmentIds: ["seg_1"] }, null), true)

  // --- review fix 1: only a group with every ready-made rule is picked by itself -------------------
  const firstClass = cameThrough.CAME_THROUGH_FIRST_CLASS_NO_MEMBERSHIP_PRESET
  const signup = cameThrough.CAME_THROUGH_NO_MEMBERSHIP_PRESET
  const withConditions = (conditions: ReadonlyArray<{ field: string; operator: string; value: string | null }>, operator = "AND") => ({
    operator,
    conditions,
  })
  const drop = (field: string) => firstClass.rules.conditions.filter((condition) => condition.field !== field)
  assert.equal(recipe.isReferralMembershipGroup(firstClass.rules, "first_class"), true)
  assert.equal(recipe.isReferralMembershipGroup(signup.rules, "signup"), true)
  assert.equal(recipe.isReferralMembershipGroup(withConditions(drop("active_membership")), "first_class"), false, "no membership rule")
  assert.equal(recipe.isReferralMembershipGroup(withConditions(drop(CAME_THROUGH_FIELD)), "first_class"), false, "no came-through rule")
  assert.equal(recipe.isReferralMembershipGroup(withConditions(drop("class_type")), "first_class"), false, "first-class timing needs the class rule")
  assert.equal(
    recipe.isReferralMembershipGroup(withConditions(firstClass.rules.conditions, "OR"), "first_class"),
    false,
    "an 'any of these' group matches people with a membership"
  )
  assert.equal(
    recipe.isReferralMembershipGroup(
      withConditions(
        firstClass.rules.conditions.map((condition) =>
          condition.field === "active_membership" ? { ...condition, operator: "has_not" } : condition
        )
      ),
      "first_class"
    ),
    false,
    "the older rule lets paused members in, so it doesn't count"
  )
  assert.equal(
    recipe.isReferralMembershipGroup(
      withConditions(
        firstClass.rules.conditions.map((condition) =>
          condition.field === CAME_THROUGH_FIELD ? { ...condition, operator: "is_not" } : condition
        )
      ),
      "first_class"
    ),
    false
  )
  assert.equal(
    recipe.isReferralMembershipGroup(
      withConditions([...firstClass.rules.conditions, { field: "total_bookings", operator: "lte", value: "3" }]),
      "first_class"
    ),
    true,
    "an extra rule only narrows an 'all of these' group"
  )
  assert.equal(recipe.isReferralMembershipGroup(null, "first_class"), false, "a group whose rules weren't loaded is never picked")

  // Through the real group summaries the builder loads (they now carry the saved rules).
  fixtureSegments = [
    { id: "seg_partial", studioId: "studio_1", name: firstClass.name, description: null, rules: JSON.stringify(withConditions(drop("active_membership"))) },
    { id: "seg_signup", studioId: "studio_1", name: signup.name, description: null, rules: JSON.stringify(signup.rules) },
  ]
  const summaries = await getSegmentSummaries("studio_1")
  assert.deepEqual(summaries.find((segment) => segment.id === "seg_signup")?.rules, signup.rules)
  assert.equal(recipe.findReferralMembershipGroup(summaries, "first_class"), null, "same name, missing the membership rule: not picked")
  assert.equal(recipe.findChangedReferralMembershipGroup(summaries, "first_class")?.id, "seg_partial", "the set-up box can say why")
  assert.equal(recipe.findReferralMembershipGroup(summaries, "signup")?.id, "seg_signup")
  assert.equal(
    recipe.findReferralMembershipGroup([{ id: "seg_x", name: "Some other name", rules: signup.rules }], "signup"),
    null,
    "a different group is never picked by its rules alone"
  )
  fixtureSegments.push({ id: "seg_full", studioId: "studio_1", name: firstClass.name, description: null, rules: firstClass.rules })
  assert.equal(recipe.findReferralMembershipGroup(await getSegmentSummaries("studio_1"), "first_class")?.id, "seg_full", "the full group wins over the partial one")
  fixtureSegments = []

  // --- review fix 2: changing the timing never leaves the old timing's group selected --------------
  const onlySignup = [{ id: "seg_signup", name: signup.name, rules: signup.rules }]
  assert.deepEqual(recipe.referralMembershipSegmentIds(onlySignup, "signup"), ["seg_signup"])
  assert.deepEqual(recipe.referralMembershipSegmentIds(onlySignup, "first_class"), [], "no group for the new timing: nothing selected")
  assert.deepEqual(recipe.referralMembershipSegmentIds([], "signup"), [])
  assert.match(
    draftPage,
    /const changeRecipeTiming = \(timing: ReferralMembershipTiming\) => \{[\s\S]{0,300}setSegmentIds\(referralMembershipSegmentIds\(segments, timing\)\)/,
    "the builder replaces the selected group on every timing change"
  )
  assert.match(draftPage, /findReferralMembershipGroup\(segments, recipeTiming\)/, "the builder auto-picks with the strict check")
  assert.doesNotMatch(
    readSource("src/components/studio/referral-membership-recipe.tsx"),
    /segments\.find\(\(segment\) => segment\.name/,
    "the set-up box doesn't match groups by name alone"
  )

  console.log("referral membership follow-up logic: ok")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
