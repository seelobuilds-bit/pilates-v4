import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  INBOX_WAITING_TAGS,
  buildInboxWaitingBoard,
  detectBookingQuestion,
  detectPaymentQuestion,
  parseInboxWaitingCursor,
  parseInboxWaitingTag,
  splitWaitingTime,
  tagInboxWaitingRow,
  type InboxWaitingRowInput,
} from "../../src/lib/inbox-waiting-board-logic"
import { getStudioFeatureDefinition } from "../../src/lib/studio-features/registry"

// balance push (29 Nov 2026): a "Waiting for a reply" board at the top of the studio inbox,
// longest wait first, with tags, counts and filters. Who is waiting must follow the existing
// inbox follow-up rules (RRF-042), never a second definition.

const now = new Date("2026-11-29T12:00:00Z")
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000)

const row = (overrides: Partial<InboxWaitingRowInput> & { clientId: string }): InboxWaitingRowInput => ({
  waitingSince: hoursAgo(1),
  reopened: false,
  assignedToUserId: null,
  hasBooked: true,
  unansweredText: "",
  locationId: null,
  ...overrides,
})

// --- Automatic tags ---------------------------------------------------------------------------
assert.deepEqual(tagInboxWaitingRow(row({ clientId: "a" }), now, null), ["unassigned"])
assert.ok(tagInboxWaitingRow(row({ clientId: "a", waitingSince: hoursAgo(25) }), now, null).includes("over_a_day"))
assert.ok(!tagInboxWaitingRow(row({ clientId: "a", waitingSince: hoursAgo(23) }), now, null).includes("over_a_day"))
assert.ok(tagInboxWaitingRow(row({ clientId: "a", hasBooked: false }), now, null).includes("new_lead"), "never booked = new lead")
assert.ok(tagInboxWaitingRow(row({ clientId: "a", reopened: true }), now, null).includes("reopened"))
assert.deepEqual(tagInboxWaitingRow(row({ clientId: "a", assignedToUserId: "u1" }), now, "u1"), ["mine"])
assert.deepEqual(tagInboxWaitingRow(row({ clientId: "a", assignedToUserId: "u2" }), now, "u1"), [], "someone else is following up")

for (const text of [
  "Can I book the 7am class tomorrow?",
  "I need to cancel my booking",
  "Could you move my class to Thursday?",
  "Is there a waiting list for Saturday?",
  "Rescheduling please",
  "What's the timetable at Bray?",
]) {
  assert.equal(detectBookingQuestion(text), true, `booking question: ${text}`)
}
for (const text of ["Thanks so much!", "Loved the class, see you soon", "Notebook left behind"]) {
  assert.equal(detectBookingQuestion(text), false, `not a booking question: ${text}`)
}
for (const text of [
  "I was charged twice",
  "Can I get a refund?",
  "How much is the membership?",
  "My credits are gone",
  "Is it €20 for a drop-in?",
  "Please send a receipt",
]) {
  assert.equal(detectPaymentQuestion(text), true, `payment question: ${text}`)
}
for (const text of ["See you Monday", "Is the studio warm?"]) {
  assert.equal(detectPaymentQuestion(text), false, `not a payment question: ${text}`)
}

// --- Order, filters, counts and pages ----------------------------------------------------------
const rows: InboxWaitingRowInput[] = [
  row({ clientId: "new", waitingSince: hoursAgo(2), locationId: "bray", unansweredText: "can I book?" }),
  row({ clientId: "old", waitingSince: hoursAgo(72), locationId: "clane", hasBooked: false }),
  row({ clientId: "mid", waitingSince: hoursAgo(30), locationId: "bray", assignedToUserId: "u1", unansweredText: "refund please" }),
  row({ clientId: "none", waitingSince: hoursAgo(5), locationId: null }),
]

{
  const board = buildInboxWaitingBoard(rows, { now, viewerUserId: "u1", tag: null, locationId: null, cursor: 0 })
  assert.deepEqual(board.page.map((r) => r.clientId), ["old", "mid", "none", "new"], "longest wait first")
  assert.equal(board.total, 4)
  assert.equal(board.tagCounts.over_a_day, 2)
  assert.equal(board.tagCounts.new_lead, 1)
  assert.equal(board.tagCounts.booking_question, 1)
  assert.equal(board.tagCounts.payment_question, 1)
  assert.equal(board.tagCounts.mine, 1)
  assert.equal(board.tagCounts.unassigned, 3)
  assert.equal(board.locationCounts.get("bray"), 2)
  assert.equal(board.locationCounts.get("clane"), 1)
  assert.equal(board.nextCursor, null)
}
{
  const board = buildInboxWaitingBoard(rows, { now, viewerUserId: "u1", tag: "over_a_day", locationId: null, cursor: 0 })
  assert.deepEqual(board.page.map((r) => r.clientId), ["old", "mid"])
  assert.equal(board.matching, 2)
}
{
  const board = buildInboxWaitingBoard(rows, { now, viewerUserId: "u1", tag: null, locationId: "bray", cursor: 0 })
  assert.deepEqual(board.page.map((r) => r.clientId), ["mid", "new"])
  assert.equal(board.totalInLocation, 2)
  assert.equal(board.tagCounts.over_a_day, 1, "tag counts follow the chosen location")
  assert.equal(board.total, 4, "the headline count stays the whole studio")
}
{
  const first = buildInboxWaitingBoard(rows, { now, viewerUserId: null, tag: null, locationId: null, cursor: 0, pageSize: 3 })
  assert.deepEqual(first.page.map((r) => r.clientId), ["old", "mid", "none"])
  assert.equal(first.nextCursor, "3")
  const second = buildInboxWaitingBoard(rows, { now, viewerUserId: null, tag: null, locationId: null, cursor: parseInboxWaitingCursor(first.nextCursor), pageSize: 3 })
  assert.deepEqual(second.page.map((r) => r.clientId), ["new"])
  assert.equal(second.nextCursor, null)
}
{
  // Same wait: a stable order so paging never repeats or skips anyone.
  const same = [row({ clientId: "b", waitingSince: hoursAgo(3) }), row({ clientId: "a", waitingSince: hoursAgo(3) })]
  assert.deepEqual(buildInboxWaitingBoard(same, { now, viewerUserId: null, tag: null, locationId: null, cursor: 0 }).page.map((r) => r.clientId), ["a", "b"])
}
assert.equal(buildInboxWaitingBoard([], { now, viewerUserId: null, tag: null, locationId: null, cursor: 0 }).page.length, 0)

// --- Inputs from the address bar ---------------------------------------------------------------
assert.equal(parseInboxWaitingTag("over_a_day"), "over_a_day")
assert.equal(parseInboxWaitingTag("drop table"), null)
assert.equal(parseInboxWaitingCursor("25"), 25)
assert.equal(parseInboxWaitingCursor("-4"), 0)
assert.equal(parseInboxWaitingCursor("abc"), 0)
assert.equal(parseInboxWaitingCursor(null), 0)
assert.equal(INBOX_WAITING_TAGS.length, new Set(INBOX_WAITING_TAGS).size)

// --- Switches: both off by default, so nothing changes for live studios -------------------------
assert.equal(getStudioFeatureDefinition("staff.inboxWaitingBoard")?.default, false)
assert.equal(getStudioFeatureDefinition("staff.inboxShortLinks")?.default, false)

// --- The board uses the same reply rules as the inbox follow-up tools -------------------------
const loader = readFileSync("src/lib/inbox-waiting-board.ts", "utf8")
for (const piece of [
  `m."fromAddress" LIKE 'chat@%'`,
  `m."campaignId" IS NULL`,
  `m."automationId" IS NULL`,
  `ic."lastReplyAt"`,
  `"InboxConversationNote"`,
  `ic."status" IN ('waiting', 'done')`,
]) {
  assert.ok(loader.includes(piece), `waiting board keeps the follow-up reply rule: ${piece}`)
}
const followUpLoader = readFileSync("src/lib/inbox-follow-up.ts", "utf8")
assert.ok(followUpLoader.includes(`m."fromAddress" LIKE 'chat@%'`), "the follow-up SQL still uses the same chat rule")
const route = readFileSync("src/app/api/studio/inbox/waiting/route.ts", "utf8")
assert.ok(route.includes(`session.user.role !== "OWNER"`), "board is for the studio owner, like the inbox")
assert.ok(route.includes("isInboxFollowUpEnabled") && route.includes("isInboxWaitingBoardEnabled"), "board needs both switches")

// --- Wait time on each card: big number, small unit ------------------------------------------
{
  const now = new Date("2026-11-29T12:00:00Z")
  const ago = (ms: number) => new Date(now.getTime() - ms)
  assert.deepEqual(splitWaitingTime(ago(20_000), now), { value: "now", unit: "" })
  assert.deepEqual(splitWaitingTime(ago(35 * 60_000), now), { value: "35", unit: "min" })
  assert.deepEqual(splitWaitingTime(ago(60 * 60_000), now), { value: "1", unit: "hour" })
  assert.deepEqual(splitWaitingTime(ago(5 * 3_600_000), now), { value: "5", unit: "hours" })
  assert.deepEqual(splitWaitingTime(ago(26 * 3_600_000), now), { value: "1", unit: "day" })
  assert.deepEqual(splitWaitingTime(ago(5 * 86_400_000), now), { value: "5", unit: "days" })
  assert.deepEqual(splitWaitingTime(ago(21 * 86_400_000), now), { value: "3", unit: "weeks" })
  assert.deepEqual(splitWaitingTime(ago(90 * 86_400_000), now), { value: "3", unit: "months" })
  assert.deepEqual(splitWaitingTime(new Date(now.getTime() + 60_000), now), { value: "now", unit: "" }, "clock drift never shows a negative wait")
}

console.log("inbox waiting board logic: all checks passed")
