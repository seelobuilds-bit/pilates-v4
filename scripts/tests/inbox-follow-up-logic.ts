import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  countInboxFollowUpFilters,
  describeAutomaticMessage,
  formatInboxWaitingTime,
  isStudioTypedMessage,
  matchesInboxFollowUpFilter,
  parseInboxFollowUpStatus,
  parseInboxOutsideReplyMethod,
  resolveInboxFollowUp,
} from "../../src/lib/inbox-follow-up-logic"
import { getStudioFeatureDefinition } from "../../src/lib/studio-features/registry"

// RRF-042 (Reformed and Riverflow): staff must see which customers are waiting for a reply,
// who is following up and whether each conversation is still open. Found 25 Sep 2026:
// 24 of 70 Reformed and 11 of 13 Riverflow customers who wrote in only had newsletters since,
// so their messages were hidden under marketing in the old inbox.

const t = (iso: string) => new Date(iso)
const noState = null

// --- Which outgoing messages count as a studio reply ---------------------------------------
assert.equal(isStudioTypedMessage({ id: "c1", direction: "OUTBOUND", channel: "CHAT", fromAddress: "chat@studio_1.thecurrent.app" }), true, "inbox chat is a reply")
assert.equal(isStudioTypedMessage({ id: "c2", direction: "OUTBOUND", channel: "CHAT", fromAddress: "chat@reformed.thecurrent.app" }), true, "app chat is a reply")
// Emails never prove a reply on their own: "message everyone in this class" and the teacher bulk
// email get the same msg_… id as a personal inbox email (review of PR #255). One-to-one emails
// and texts count through the reply record the send routes keep instead.
assert.equal(isStudioTypedMessage({ id: "msg_1727_ab12", direction: "OUTBOUND", channel: "EMAIL", fromAddress: "Reformed <hello@x>" }), false, "an email alone is not proof of a personal reply")
assert.equal(isStudioTypedMessage({ id: "msg_1727_cd34", direction: "OUTBOUND", channel: "SMS", fromAddress: "+353100000" }), false, "a text alone is not proof either")
assert.equal(isStudioTypedMessage({ id: "msg_1727_ab12", direction: "OUTBOUND", channel: "EMAIL", campaignId: "camp_1" }), false, "newsletters never count")
assert.equal(isStudioTypedMessage({ id: "cm1", direction: "OUTBOUND", channel: "EMAIL", automationId: "auto_1" }), false, "automations never count")
assert.equal(isStudioTypedMessage({ id: "cm2", direction: "OUTBOUND", channel: "EMAIL", fromAddress: "Reformed <hello@x>" }), false, "account and launch emails never count")
assert.equal(isStudioTypedMessage({ id: "cm3", direction: "OUTBOUND", channel: "CHAT", fromAddress: "Reformed schedule" }), false, "class cancelled notices never count")
assert.equal(isStudioTypedMessage({ id: "cm4", direction: "OUTBOUND", channel: "CHAT", fromAddress: "Reformed waitlist" }), false, "waitlist notices never count")
assert.equal(isStudioTypedMessage({ id: "cm5", direction: "INBOUND", channel: "CHAT", fromAddress: "chat@x" }), false, "customer messages are not replies")
assert.equal(describeAutomaticMessage({ id: "cm6", direction: "OUTBOUND", channel: "EMAIL", campaignId: "camp_1" }), "Marketing email, not counted as a reply")
assert.equal(describeAutomaticMessage({ id: "cm7", direction: "OUTBOUND", channel: "CHAT", fromAddress: "Reformed schedule" }), "Automatic message, not counted as a reply")
assert.equal(describeAutomaticMessage({ id: "c8", direction: "OUTBOUND", channel: "CHAT", fromAddress: "chat@x" }), null)
assert.equal(describeAutomaticMessage({ id: "msg_1727_ab12", direction: "OUTBOUND", channel: "EMAIL" }), null, "studio emails are not called automatic")
assert.equal(describeAutomaticMessage({ id: "i1", direction: "INBOUND", channel: "EMAIL" }), null)

// The list query repeats the same test in SQL; keep both in step.
const loader = readFileSync("src/lib/inbox-follow-up.ts", "utf8")
assert.match(loader, /m\."campaignId" IS NULL/)
assert.match(loader, /m\."automationId" IS NULL/)
assert.match(loader, /m\."fromAddress" LIKE 'chat@%'/)
assert.doesNotMatch(loader, /LIKE 'msg/, "the list must not treat msg_… emails as replies")

// --- Needs a reply -------------------------------------------------------------------------
{
  // Customer wrote, then only a newsletter went out: still waiting (the old inbox hid this).
  const followUp = resolveInboxFollowUp({
    customerMessageTimes: [t("2026-09-23T18:04:00Z")],
    lastStudioMessageAt: null,
    lastOutsideReplyAt: null,
    state: noState,
  })
  assert.equal(followUp.needsReply, true)
  assert.equal(followUp.waitingSince?.toISOString(), "2026-09-23T18:04:00.000Z")
  assert.equal(followUp.status, "open", "a customer message opens the conversation")
  assert.equal(followUp.reopened, false)
}
{
  // Two unanswered messages: waiting since the first one.
  const followUp = resolveInboxFollowUp({
    customerMessageTimes: [t("2026-09-24T09:00:00Z"), t("2026-09-22T10:00:00Z"), t("2026-09-20T10:00:00Z")],
    lastStudioMessageAt: t("2026-09-21T08:00:00Z"),
    lastOutsideReplyAt: null,
    state: noState,
  })
  assert.equal(followUp.needsReply, true)
  assert.equal(followUp.waitingSince?.toISOString(), "2026-09-22T10:00:00.000Z", "waiting since the first message after the last reply")
  assert.equal(followUp.lastCustomerMessageAt?.toISOString(), "2026-09-24T09:00:00.000Z")
}
{
  // A reply typed in CURRENT answers it.
  const followUp = resolveInboxFollowUp({
    customerMessageTimes: [t("2026-09-23T18:04:00Z")],
    lastStudioMessageAt: t("2026-09-23T19:00:00Z"),
    lastOutsideReplyAt: null,
    state: noState,
  })
  assert.equal(followUp.needsReply, false)
  assert.equal(followUp.waitingSince, null)
  assert.equal(followUp.status, "open", "a reply is not the same as the problem being solved")
}
{
  // Regression (PR #255 review): a class-wide email after the customer's question is not a reply.
  // It has a msg_… id but no reply record, so the customer still needs a reply.
  const followUp = resolveInboxFollowUp({
    customerMessageTimes: [t("2026-09-23T18:04:00Z")],
    lastStudioMessageAt: null,
    lastOutsideReplyAt: null,
    state: noState,
  })
  assert.equal(followUp.needsReply, true, "a class-wide email leaves the customer's question unanswered")
}
{
  // A one-to-one inbox email or text is remembered on the conversation and answers it.
  const followUp = resolveInboxFollowUp({
    customerMessageTimes: [t("2026-09-23T18:04:00Z")],
    lastStudioMessageAt: null,
    lastOutsideReplyAt: null,
    state: { status: "open", statusChangedAt: null, lastReplyAt: t("2026-09-23T18:30:00Z"), assignedToUserId: null },
  })
  assert.equal(followUp.needsReply, false)
  assert.equal(followUp.status, "open")
}
{
  // "Replied outside CURRENT" answers it too.
  const followUp = resolveInboxFollowUp({
    customerMessageTimes: [t("2026-09-23T18:04:00Z")],
    lastStudioMessageAt: null,
    lastOutsideReplyAt: t("2026-09-25T10:12:00Z"),
    state: noState,
  })
  assert.equal(followUp.needsReply, false)
  assert.equal(followUp.lastStudioReplyAt?.toISOString(), "2026-09-25T10:12:00.000Z")
}
{
  // The customer wrote again after the phone call: needs a reply again.
  const followUp = resolveInboxFollowUp({
    customerMessageTimes: [t("2026-09-23T18:04:00Z"), t("2026-09-25T10:40:00Z")],
    lastStudioMessageAt: null,
    lastOutsideReplyAt: t("2026-09-25T10:12:00Z"),
    state: noState,
  })
  assert.equal(followUp.needsReply, true)
  assert.equal(followUp.waitingSince?.toISOString(), "2026-09-25T10:40:00.000Z")
}
{
  // Marked done after a simple "thanks": nothing to answer.
  const followUp = resolveInboxFollowUp({
    customerMessageTimes: [t("2026-09-24T10:00:00Z")],
    lastStudioMessageAt: t("2026-09-24T09:00:00Z"),
    lastOutsideReplyAt: null,
    state: { status: "done", statusChangedAt: t("2026-09-24T11:00:00Z"), lastReplyAt: null, assignedToUserId: "u_tommy" },
  })
  assert.equal(followUp.needsReply, false, "done settles earlier messages")
  assert.equal(followUp.status, "done")
  assert.equal(followUp.reopened, false)
  assert.equal(followUp.assignedToUserId, "u_tommy")
}
{
  // Waiting on the customer, and they answer: back to open and needs a reply.
  const followUp = resolveInboxFollowUp({
    customerMessageTimes: [t("2026-09-24T10:00:00Z"), t("2026-09-25T08:00:00Z")],
    lastStudioMessageAt: t("2026-09-24T12:00:00Z"),
    lastOutsideReplyAt: null,
    state: { status: "waiting", statusChangedAt: t("2026-09-24T12:01:00Z"), lastReplyAt: t("2026-09-24T12:00:00Z"), assignedToUserId: null },
  })
  assert.equal(followUp.needsReply, true)
  assert.equal(followUp.status, "open")
  assert.equal(followUp.reopened, true)
}
{
  // Staff set "open" by hand: it does not answer the customer.
  const followUp = resolveInboxFollowUp({
    customerMessageTimes: [t("2026-09-24T10:00:00Z")],
    lastStudioMessageAt: null,
    lastOutsideReplyAt: null,
    state: { status: "open", statusChangedAt: t("2026-09-24T11:00:00Z"), lastReplyAt: null, assignedToUserId: null },
  })
  assert.equal(followUp.needsReply, true)
  assert.equal(followUp.status, "open")
}
{
  // Newsletter-only conversations have no state and never need a reply.
  const followUp = resolveInboxFollowUp({ customerMessageTimes: [], lastStudioMessageAt: null, lastOutsideReplyAt: null, state: noState })
  assert.equal(followUp.needsReply, false)
  assert.equal(followUp.status, null)
  // Assigning someone does not invent a state either.
  const assigned = resolveInboxFollowUp({
    customerMessageTimes: [],
    lastStudioMessageAt: null,
    lastOutsideReplyAt: null,
    state: { status: "open", statusChangedAt: null, lastReplyAt: null, assignedToUserId: "u_1" },
  })
  assert.equal(assigned.status, null)
  assert.equal(assigned.assignedToUserId, "u_1")
}

// --- Filters and counts ------------------------------------------------------------------
const conversations = [
  { needsReply: true, status: "open" as const, assignedTo: { id: "u_me" } },
  { needsReply: true, status: "open" as const, assignedTo: null },
  { needsReply: false, status: "waiting" as const, assignedTo: { id: "u_other" } },
  { needsReply: false, status: "done" as const, assignedTo: { id: "u_me" } },
  { needsReply: false, status: null, assignedTo: null },
]
assert.deepEqual(countInboxFollowUpFilters(conversations, "u_me"), {
  needs_reply: 2,
  mine: 2,
  open: 2,
  waiting: 1,
  done: 1,
  all: 5,
})
assert.equal(matchesInboxFollowUpFilter(conversations[0], "mine", null), false, "no viewer, nothing is mine")
assert.equal(matchesInboxFollowUpFilter({ needsReply: false, status: "open", assignedToUserId: "u_me" }, "mine", "u_me"), true)

// --- Inputs ---------------------------------------------------------------------------------
assert.equal(parseInboxFollowUpStatus("waiting"), "waiting")
assert.equal(parseInboxFollowUpStatus("closed"), null)
assert.equal(parseInboxOutsideReplyMethod("phone"), "phone")
assert.equal(parseInboxOutsideReplyMethod("fax"), null)
assert.equal(formatInboxWaitingTime(t("2026-09-25T10:00:00Z"), t("2026-09-25T10:00:30Z")), "just now")
assert.equal(formatInboxWaitingTime(t("2026-09-25T10:00:00Z"), t("2026-09-25T10:40:00Z")), "40 minutes")
assert.equal(formatInboxWaitingTime(t("2026-09-25T10:00:00Z"), t("2026-09-25T11:00:00Z")), "1 hour")
assert.equal(formatInboxWaitingTime(t("2026-09-23T10:00:00Z"), t("2026-09-25T11:00:00Z")), "2 days")
assert.equal(formatInboxWaitingTime(t("2026-08-25T10:00:00Z"), t("2026-09-25T11:00:00Z")), "4 weeks")

// --- Switch, wiring and safety -----------------------------------------------------------------
const feature = getStudioFeatureDefinition("staff.inboxFollowUp")
assert.ok(feature && feature.type === "boolean" && feature.default === true && !feature.planned, "Inbox follow-up tools switch is built and on by default")

const messagesRoute = readFileSync("src/app/api/studio/messages/route.ts", "utf8")
assert.match(messagesRoute, /const followUpEnabled = await isInboxFollowUpEnabled\(studioId\)/, "the inbox reads the studio's switch")
assert.match(messagesRoute, /if \(followUpEnabled\) \{\s*const \{ conversations, team, schemaReady \}/, "switched off, the list stays as it was")
// One-to-one sends record the reply; the helper never throws, so a delivered message is never
// reported as failed (PR #255 review).
assert.match(messagesRoute, /await recordInboxStaffReplyIfEnabled\(\{ studioId, clientId: client\.id/, "studio inbox replies are remembered")
assert.doesNotMatch(messagesRoute, /if \(await isInboxFollowUpEnabled\(studioId\)\)/, "no switch read after the message has gone out")
assert.match(loader, /export async function recordInboxStaffReplyIfEnabled[\s\S]*?try \{[\s\S]*?\} catch \(error\) \{/, "recording a reply cannot fail the send")
for (const path of ["src/app/api/teacher/communicate/route.ts", "src/app/api/mobile/inbox/send/route.ts"]) {
  assert.match(readFileSync(path, "utf8"), /recordInboxStaffReplyIfEnabled\(/, `${path}: one-to-one replies are remembered`)
}
for (const path of ["src/app/api/studio/messages/bulk/route.ts", "src/app/api/teacher/messages/bulk/route.ts"]) {
  assert.doesNotMatch(readFileSync(path, "utf8"), /recordInboxStaffReply/, `${path}: class-wide and bulk sends never count as a reply`)
}

// The quiet refresh ignores newsletters and automations, and reloads the open conversation only
// when its own messages change (PR #255 review: automation runs must not reload every inbox).
assert.match(loader, /AND "campaignId" IS NULL\s+AND "automationId" IS NULL\s+`/, "the refresh fingerprint leaves out marketing sends")
const inboxPage = readFileSync("src/app/(dashboard)/studio/inbox/page.tsx", "utf8")
assert.match(inboxPage, /if \(threadSignature\(next\.find\(\(conv\) => conv\.clientId === openClientId\)\) !== before\)/)
// Notes: the newest 200, shown oldest first.
assert.match(loader, /orderBy: \{ createdAt: "desc" \},\s*take: 200/)
assert.match(loader, /notes\.reverse\(\)/)

const routeHelper = readFileSync("src/lib/inbox-follow-up-route.ts", "utf8")
assert.match(routeHelper, /session\.user\.role !== "OWNER"/, "only studio staff can change follow-up")
assert.match(routeHelper, /requireStudioFeatureGate\(studioId, "inboxEnabled", "Inbox"\)/)
assert.match(routeHelper, /db\.client\.findFirst\(\{ where: \{ id: clientId, studioId \}/, "a conversation can only be changed inside the studio's own customers")
for (const path of ["src/app/api/studio/inbox/conversations/[clientId]/route.ts", "src/app/api/studio/inbox/conversations/[clientId]/notes/route.ts"]) {
  assert.match(readFileSync(path, "utf8"), /authorizeInboxFollowUp\(clientId\)/, `${path} checks access first`)
}
const stateRoute = readFileSync("src/app/api/studio/inbox/conversations/[clientId]/route.ts", "utf8")
assert.match(stateRoute, /team\.some\(\(member\) => member\.id === body\.assignedToUserId\)/, "only the studio's own team can be assigned")

// The database script is safe to run twice and locks the new tables down like every other.
const sql = readFileSync("prisma/sql/add_inbox_follow_up.sql", "utf8")
for (const table of ["InboxConversation", "InboxConversationNote"]) {
  assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS "${table}"`))
  assert.match(sql, new RegExp(`ALTER TABLE public\\."${table}" ENABLE ROW LEVEL SECURITY`))
  assert.match(sql, new RegExp(`REVOKE ALL PRIVILEGES ON TABLE public\\."${table}" FROM anon, authenticated`))
}
// Until the script is applied the inbox falls back instead of failing.
assert.match(loader, /isMissingInboxFollowUpTable\(error\)/)
assert.match(loader, /conversationQuery\(studioId, false\)/)

console.log("Inbox follow-up logic passed")
