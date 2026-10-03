import assert from "node:assert/strict"
import { join } from "node:path"

// Who opened / clicked / booked after an email (the People list), the "Email results" group rule,
// and the "Used up a product" group rule. segments.ts uses the "@/" alias and the Prisma wrapper,
// so the alias is resolved and "@/lib/db" stubbed before loading it.
const root = process.cwd()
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

type Where = Record<string, unknown>
let fixtureClients: unknown[] = []
let fixtureDeliveries: Array<Record<string, unknown>> = []
let fixtureMessages: Array<Record<string, unknown>> = []
let fixtureJobs: Array<{ id: string; variant: string | null; clientId: string }> = []
let fixtureBookings: Array<{ id: string; clientId: string; createdAt: Date; status: string }> = []
let fixtureClicks: Array<Record<string, unknown>> = []
let fixturePayments: Array<Record<string, unknown>> = []
let fixtureFinishRows: Array<Record<string, unknown>> = []
const seen = { deliveryWhere: null as Where | null, messageWhere: null as Where | null, finishQueries: 0 }

const inList = (value: unknown, filter: unknown) => {
  if (!filter || typeof filter !== "object") return true
  const list = (filter as { in?: unknown[] }).in
  return Array.isArray(list) ? list.includes(value) : true
}
// segments.ts reads the clients' bookings as one flat query; serve it from the fixture clients.
type NestedFixtureBooking = {
  createdAt: Date
  classSession: { startTime: Date; locationId: string; location: { name: string }; classTypeId: string; classType: { name: string } }
}
const flatSegmentBookings = (clients: unknown[]) =>
  (clients as Array<{ id: string; bookings?: NestedFixtureBooking[] }>).flatMap((client) =>
    (client.bookings || []).map((booking) => ({
      clientId: client.id,
      createdAt: booking.createdAt,
      startTime: booking.classSession.startTime,
      locationId: booking.classSession.locationId,
      locationName: booking.classSession.location.name,
      classTypeId: booking.classSession.classTypeId,
      classTypeName: booking.classSession.classType.name,
    }))
  )
const isSegmentBookingsQuery = (strings: TemplateStringsArray) => strings.join("").includes('FROM "Booking" b')
const dbStub = {
  client: { findMany: async () => fixtureClients },
  studio: { findUnique: async () => null },
  clientBookingPlan: { findMany: async () => [] },
  specialOfferRedemption: { findMany: async () => [] },
  specialOffer: { findMany: async () => [] },
  campaignDelivery: {
    findMany: async (args: { where: Where }) => {
      seen.deliveryWhere = args.where
      return fixtureDeliveries.filter(
        (row) => row.studioId === args.where.studioId && row.campaignId === args.where.campaignId && inList(row.clientId, args.where.clientId)
      )
    },
  },
  message: {
    findMany: async (args: { where: Where }) => {
      seen.messageWhere = args.where
      return fixtureMessages.filter(
        (row) => row.studioId === args.where.studioId && row.automationId === args.where.automationId && inList(row.clientId, args.where.clientId)
      )
    },
  },
  automationJob: { findMany: async () => fixtureJobs.filter((job) => job.variant) },
  // The shared "booked from this email" rule reads clicks, the email's offers and bookings.
  emailLinkClick: {
    findMany: async (args: { where: { clientId: { in?: string[] } } }) =>
      fixtureClicks.filter((row) => !args.where.clientId.in || args.where.clientId.in.includes(row.clientId as string)),
  },
  campaign: { findMany: async () => [] },
  automation: { findMany: async () => [] },
  promotion: { findMany: async () => [] },
  booking: {
    findMany: async (args: { where: { id?: { in: string[] }; clientId?: { in: string[] }; status?: { in: string[] }; createdAt?: { gte: Date; lt: Date } } }) =>
      fixtureBookings.filter((row) => {
        if (args.where.id) return args.where.id.in.includes(row.id)
        return (
          (!args.where.clientId || args.where.clientId.in.includes(row.clientId)) &&
          (!args.where.status || args.where.status.in.includes(row.status)) &&
          (!args.where.createdAt || (row.createdAt >= args.where.createdAt.gte && row.createdAt < args.where.createdAt.lt))
        )
      }),
  },
  $queryRaw: async (strings: TemplateStringsArray) => {
    if (isSegmentBookingsQuery(strings)) return flatSegmentBookings(fixtureClients)
    if (strings.join("").includes("bool_and")) {
      seen.finishQueries += 1
      return fixtureFinishRows
    }
    return fixturePayments
  },
}
const dbModulePath = require.resolve(join(root, "src", "lib", "db"))
require.cache[dbModulePath] = { id: dbModulePath, filename: dbModulePath, loaded: true, exports: { db: dbStub } } as unknown as NodeJS.Module

/* eslint-disable @typescript-eslint/no-require-imports */
const logic = require("../../src/lib/marketing/email-recipients-logic") as typeof import("../../src/lib/marketing/email-recipients-logic")
const activity = require("../../src/lib/segment-email-activity") as typeof import("../../src/lib/segment-email-activity")
const { evaluateSegmentRulesForStudio, describeSegmentCondition } = require("../../src/lib/segments") as typeof import("../../src/lib/segments")
const purchases = require("../../src/lib/segment-purchases") as typeof import("../../src/lib/segment-purchases")
/* eslint-enable @typescript-eslint/no-require-imports */

// --- one row per person -----------------------------------------------------------------------
const send = (clientId: string, sentDaysAgo: number | null, extra: Partial<import("../../src/lib/marketing/email-recipients-logic").EmailRecipientSend> = {}) => ({
  clientId,
  name: `Client ${clientId}`,
  email: `${clientId}@example.test`,
  sentAt: sentDaysAgo === null ? null : ago(sentDaysAgo),
  openedAt: null,
  clickedAt: null,
  bouncedAt: null,
  variant: null,
  ...extra,
})
const rows = logic.summarizeEmailRecipients(
  [
    send("opened", 10, { openedAt: ago(9) }),
    send("clicker", 10, { clickedAt: ago(9) }),
    send("bouncer", 10, { bouncedAt: ago(10) }),
    send("booker", 10),
    send("late", 10),
    send("early", 10),
    send("unsent", null),
    send("twice", 30),
    send("twice", 5, { openedAt: ago(4), name: "Newest Name" }),
  ],
  // When each person booked from the email, by the shared rule (worked out by its loader).
  new Map([
    ["booker", ago(8)],
    ["twice", ago(3)],
  ])
)
const byId = new Map(rows.map((row) => [row.clientId, row]))
assert.equal(rows.length, 7, "a copy that was never sent leaves the person out")
assert.ok(!byId.has("unsent"))
assert.ok(byId.get("clicker")?.openedAt, "a click proves an open")
assert.ok(byId.get("booker")?.bookedAt, "booked from the email")
assert.equal(byId.get("late")?.bookedAt, null)
assert.equal(byId.get("twice")?.emails, 2, "an automation can send twice; still one row")
assert.equal(byId.get("twice")?.name, "Newest Name", "the latest copy's name shows")
assert.ok(byId.get("twice")?.bookedAt)

const counts = logic.countEmailRecipientsByFilter(rows)
assert.equal(counts.all, 7)
assert.equal(counts.opened, 3)
assert.equal(counts.not_opened, 3, "bounced people are not counted as 'didn't open'")
assert.equal(counts.clicked, 1)
assert.equal(counts.not_clicked, 5)
assert.equal(counts.booked, 2)
assert.equal(counts.not_booked, 4)
assert.equal(counts.bounced, 1)
assert.equal(logic.parseEmailRecipientFilter("clicked"), "clicked")
assert.equal(logic.parseEmailRecipientFilter("drop table"), "all")
assert.equal(logic.EMAIL_RECIPIENT_BOOKED_DAYS, 7, "the same 7 days as every other email result")

// --- A/B results --------------------------------------------------------------------------------
const abRows = logic.summarizeEmailRecipients(
  [
    send("a1", 3, { variant: "A", openedAt: ago(2) }),
    send("a2", 3, { variant: "A" }),
    send("b1", 3, { variant: "B", openedAt: ago(2), clickedAt: ago(2) }),
  ],
  new Map([["b1", ago(1)]])
)
const [resultA, resultB] = logic.summarizeEmailVariants(abRows)
assert.deepEqual(resultA, { variant: "A", sent: 2, opened: 1, clicked: 0, booked: 0, bounced: 0 })
assert.deepEqual(resultB, { variant: "B", sent: 1, opened: 1, clicked: 1, booked: 1, bounced: 0 })

// --- download --------------------------------------------------------------------------------
const csv = logic.emailRecipientsToCsv(
  [{ ...byId.get("booker")!, name: "=HYPERLINK(\"x\")", email: "a,b@example.test" }],
  { showVariant: true }
)
const [header, line] = csv.trim().split("\r\n")
assert.equal(header, "Name,Email,Sent,Emails,Opened,Clicked,Booked,Bounced,Version")
assert.ok(line.startsWith("\"'=HYPERLINK(\"\"x\"\")\""), "a formula is defused and quoted")
assert.ok(line.includes("\"a,b@example.test\""), "commas are quoted")

// --- the "Email results" rule ------------------------------------------------------------------
const value = activity.encodeEmailActivityValue({ kind: "campaign", id: "camp_1" })
assert.deepEqual(activity.parseEmailActivityValue(value), { kind: "campaign", id: "camp_1" })
assert.equal(activity.parseEmailActivityValue("{\"k\":\"sms\",\"id\":\"x\"}"), null)
assert.equal(activity.parseEmailActivityValue("not json"), null)
assert.equal(activity.emailActivityOperatorForFilter("all"), "received")
assert.equal(activity.emailActivityOperatorForFilter("bounced"), null)
assert.equal(activity.matchesEmailActivityCondition(undefined, "not_opened"), false, "someone never sent the email matches nothing")
assert.equal(activity.matchesEmailActivityCondition(byId.get("booker"), "not_opened"), true)
assert.equal(activity.matchesEmailActivityCondition(byId.get("booker"), "booked"), true)
assert.equal(activity.matchesEmailActivityCondition(byId.get("booker"), "made_up"), false)
assert.equal(
  describeSegmentCondition({ field: "email_activity", operator: "not_opened", value, valueLabel: "Summer Sale" }),
  "Was sent the campaign \"Summer Sale\" and didn't open it"
)
assert.equal(
  describeSegmentCondition({ field: "email_activity", operator: "booked", value: activity.encodeEmailActivityValue({ kind: "automation", id: "a1" }), valueLabel: "Win back" }),
  "Booked from the automatic email \"Win back\""
)

const client = (id: string) => ({
  id,
  firstName: id,
  lastName: "Test",
  email: `${id}@example.test`,
  phone: null,
  credits: 0,
  isActive: true,
  marketingEmailOptIn: true,
  marketingSmsOptIn: false,
  createdAt: ago(100),
  birthday: null,
  bookings: [],
  messages: [],
})

async function main() {
  fixtureClients = ["c_open", "c_quiet", "c_other", "c_bounce"].map(client)
  fixtureDeliveries = [
    { studioId: "studio_1", campaignId: "camp_1", clientId: "c_open", toAddress: "o@x", status: "CLICKED", sentAt: ago(5), openedAt: ago(4), clickedAt: ago(4), bouncedAt: null, failedAt: null, variant: null, client: { firstName: "O", lastName: "P" } },
    { studioId: "studio_1", campaignId: "camp_1", clientId: "c_quiet", toAddress: "q@x", status: "DELIVERED", sentAt: ago(5), openedAt: null, clickedAt: null, bouncedAt: null, failedAt: null, variant: null, client: null },
    { studioId: "studio_1", campaignId: "camp_1", clientId: "c_bounce", toAddress: "b@x", status: "BOUNCED", sentAt: ago(5), openedAt: null, clickedAt: null, bouncedAt: ago(5), failedAt: null, variant: null, client: null },
    // Another studio's campaign with the same id must never leak in.
    { studioId: "studio_2", campaignId: "camp_1", clientId: "c_other", toAddress: "x@x", status: "OPENED", sentAt: ago(5), openedAt: ago(4), clickedAt: null, bouncedAt: null, failedAt: null, variant: null, client: null },
  ]
  // c_open clicked and booked a day later: booked from the email. c_quiet booked too, but never
  // clicked or used the email's offer, so by the shared rule that booking isn't from the email.
  fixtureClicks = [{ campaignId: "camp_1", automationId: null, clientId: "c_open", messageId: "m_open", link: "https://studio.example/book", clickedAt: ago(4) }]
  fixtureBookings = [
    { id: "b_open", clientId: "c_open", createdAt: ago(3), status: "CONFIRMED" },
    { id: "b_quiet", clientId: "c_quiet", createdAt: ago(3), status: "CONFIRMED" },
  ]

  const rule = (operator: string) => ({ operator: "AND", conditions: [{ field: "email_activity", operator, value }] })
  const ids = async (operator: string, clientIds?: string[]) =>
    (await evaluateSegmentRulesForStudio("studio_1", rule(operator), clientIds ? { clientIds } : undefined)).clients.map((row) => row.id).sort()
  assert.deepEqual(await ids("opened"), ["c_open"])
  assert.deepEqual(await ids("not_opened"), ["c_quiet"], "bounced and never-sent people are left out")
  assert.deepEqual(await ids("received"), ["c_bounce", "c_open", "c_quiet"])
  assert.deepEqual(await ids("booked"), ["c_open"], "clicked, then booked within 7 days")
  assert.deepEqual(await ids("not_booked"), ["c_quiet"], "a booking without a click or the email's offer doesn't count")
  assert.deepEqual(await ids("opened", ["c_quiet"]), [], "a single-customer check only reads that customer")
  assert.deepEqual((seen.deliveryWhere?.clientId as { in: string[] }).in, ["c_quiet"])

  // Automations: variant comes from the job the message was sent for.
  fixtureMessages = [
    { studioId: "studio_1", automationId: "auto_1", clientId: "c_open", toAddress: "o@x", toName: "O P", status: "CLICKED", sentAt: ago(2), openedAt: ago(1), clickedAt: ago(1), updatedAt: ago(1), replyToId: "job_a" },
    { studioId: "studio_1", automationId: "auto_1", clientId: "c_quiet", toAddress: "q@x", toName: "Q", status: "FAILED", sentAt: null, openedAt: null, clickedAt: null, updatedAt: ago(1), replyToId: "job_b" },
  ]
  fixtureJobs = [{ id: "job_a", variant: "B", clientId: "c_open" }]
  const autoRule = { operator: "AND", conditions: [{ field: "email_activity", operator: "clicked", value: activity.encodeEmailActivityValue({ kind: "automation", id: "auto_1" }) }] }
  assert.deepEqual((await evaluateSegmentRulesForStudio("studio_1", autoRule)).clients.map((row) => row.id), ["c_open"])
  assert.equal(seen.messageWhere?.direction, "OUTBOUND")
  assert.equal(seen.messageWhere?.channel, "EMAIL")
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { loadEmailRecipients } = require("../../src/lib/marketing/email-recipients") as typeof import("../../src/lib/marketing/email-recipients")
  const autoRows = await loadEmailRecipients({ studioId: "studio_1", kind: "automation", id: "auto_1" })
  assert.equal(autoRows.length, 1, "an email that failed before sending is not someone it went to")
  assert.equal(autoRows[0].variant, "B")

  // --- "Used up a product" ---------------------------------------------------------------------
  const intro = { t: "intro" as const }
  const usedUp = (operator: string, days: number | null, nothingSince = false) => ({
    field: "used_up_product",
    operator,
    value: purchases.encodeProductRuleValue({ product: intro, days, nothingSince }),
  })
  const historyOf = (list: Array<{ at: number; category: "intro" | "pack"; finished?: number | null; id: string }>) => ({
    purchases: list.map((item) => ({ at: ago(item.at), category: item.category, id: item.id, finishedAt: item.finished == null ? null : ago(item.finished) })),
    hasActiveMembership: false,
  })
  const finishedThisWeek = historyOf([{ at: 30, category: "intro", finished: 2, id: "p1" }])
  const stillGoing = historyOf([{ at: 30, category: "intro", finished: null, id: "p1" }])
  const finishedLongAgo = historyOf([{ at: 90, category: "intro", finished: 60, id: "p1" }])
  const movedOn = historyOf([{ at: 30, category: "intro", finished: 2, id: "p1" }, { at: 1, category: "pack", id: "p2" }])
  assert.equal(purchases.matchesPurchaseCondition(finishedThisWeek, usedUp("within_days", 7), now), true)
  assert.equal(purchases.matchesPurchaseCondition(stillGoing, usedUp("within_days", 7), now), false, "credits left, or last class still ahead")
  assert.equal(purchases.matchesPurchaseCondition(finishedLongAgo, usedUp("within_days", 7), now), false)
  assert.equal(purchases.matchesPurchaseCondition(finishedLongAgo, usedUp("ever", null), now), true)
  assert.equal(purchases.matchesPurchaseCondition(movedOn, usedUp("within_days", 7, true), now), false, "bought a pack since")
  assert.equal(purchases.matchesPurchaseCondition(movedOn, usedUp("within_days", 7, false), now), true)
  assert.equal(describeSegmentCondition({ ...usedUp("within_days", 7, true), valueLabel: null }), "Used up an intro offer in the last 7 days, and bought nothing since")

  // Through the evaluator: finish times come from the credit grants, matched to the payment.
  fixtureClients = ["c_done", "c_busy"].map(client)
  fixturePayments = [
    { id: "pay_done", clientId: "c_done", at: ago(20), status: "SUCCEEDED", origin: "BOOKING", bookingType: "intro", kind: null, purchaseKind: null, action: null, offerId: "intro-4", name: "Intro Offer", giftOfferId: null, giftOfferLabel: null },
    { id: "pay_busy", clientId: "c_busy", at: ago(20), status: "SUCCEEDED", origin: "BOOKING", bookingType: "intro", kind: null, purchaseKind: null, action: null, offerId: "intro-4", name: "Intro Offer", giftOfferId: null, giftOfferLabel: null },
  ]
  fixtureFinishRows = [
    { paymentId: "pay_done", usedUp: true, lastClassAt: ago(1), lastDebitAt: ago(6), hasFutureClass: false },
    // Every credit is booked but the last class is tomorrow: not finished yet.
    { paymentId: "pay_busy", usedUp: true, lastClassAt: new Date(now.getTime() + DAY), lastDebitAt: ago(2), hasFutureClass: true },
  ]
  const finishedRule = { operator: "AND", conditions: [usedUp("within_days", 7)] }
  assert.deepEqual((await evaluateSegmentRulesForStudio("studio_1", finishedRule)).clients.map((row) => row.id), ["c_done"])
  assert.equal(seen.finishQueries, 1)
  const before = seen.finishQueries
  await evaluateSegmentRulesForStudio("studio_1", { operator: "AND", conditions: [{ field: "intro_purchase", operator: "ever", value: null }] })
  assert.equal(seen.finishQueries, before, "finish times are only read for a 'Used up a product' rule")

  // The ready-made group uses the new rule and "no credits left".
  assert.equal(purchases.FINISHED_INTRO_PRESET.rules.conditions[0].field, "used_up_product")
  assert.equal(purchases.FINISHED_INTRO_PRESET.rules.conditions[1].field, "credits")

  console.log("Marketing email results logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
