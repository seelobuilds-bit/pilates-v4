import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  canDispatchAutomationJobExternally,
  EXTERNAL_DISPATCH_MAX_DELAY_MS,
  pickDueAutomationJobIds,
  planBulkAutomationJobReconcile,
  resolveClientInactivity,
  type BulkExistingAutomationJob,
} from "../../src/lib/automation-job-logic"

const DAY = 24 * 60 * 60 * 1000
const now = new Date("2026-09-18T12:00:00.000Z")
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY)
const daysAhead = (days: number) => new Date(now.getTime() + days * DAY)

// --- who counts as inactive -------------------------------------------------

const neverBooked = resolveClientInactivity({
  clientCreatedAt: daysAgo(100),
  lastBookedAt: null,
  lastClassAt: null,
  inactivityDays: 30,
  now,
})
assert.equal(neverBooked.pastDue, true, "a sign-up from 100 days ago who never booked is inactive")
assert.equal(neverBooked.periodAnchor.getTime(), daysAgo(100).getTime(), "never-booked clients are anchored on sign-up")
assert.equal(neverBooked.triggeredAt.getTime(), now.getTime(), "an overdue client is triggered now, not in the past")

const recentlyBooked = resolveClientInactivity({
  clientCreatedAt: daysAgo(400),
  lastBookedAt: daysAgo(10),
  lastClassAt: daysAgo(8),
  inactivityDays: 30,
  now,
})
assert.equal(recentlyBooked.pastDue, false, "someone who came 8 days ago is not inactive")
assert.equal(
  recentlyBooked.triggeredAt.getTime(),
  daysAgo(8).getTime() + 30 * DAY,
  "their email is lined up for 30 days after their last class"
)

const blockBooker = resolveClientInactivity({
  clientCreatedAt: daysAgo(400),
  lastBookedAt: daysAgo(45),
  lastClassAt: daysAhead(6),
  inactivityDays: 30,
  now,
})
assert.equal(
  blockBooker.pastDue,
  false,
  "booking a block of classes 45 days ago and still attending is not inactivity"
)
assert.equal(blockBooker.lastActivity.getTime(), daysAhead(6).getTime(), "an upcoming class is the latest activity")
assert.equal(
  blockBooker.periodAnchor.getTime(),
  daysAgo(45).getTime(),
  "the period (and so the idempotency key) stays anchored on when the booking was made"
)

const cancelledEverything = resolveClientInactivity({
  clientCreatedAt: daysAgo(400),
  lastBookedAt: daysAgo(40),
  lastClassAt: null,
  inactivityDays: 30,
  now,
})
assert.equal(cancelledEverything.pastDue, true, "only cancelled classes: the clock runs from when they last booked")

assert.equal(
  resolveClientInactivity({ clientCreatedAt: daysAgo(3), lastBookedAt: null, lastClassAt: null, inactivityDays: 0, now })
    .inactivityDays,
  1,
  "inactivity is never less than a day"
)

// --- reconciling one page of a whole-list scan --------------------------------

const REVIVABLE = ["Automation resynced", "Automation paused", "Inactive jobs resynced"]

function desired(key: string, runAt: Date, templateVars = "{}") {
  return { idempotencyKey: key, stepId: "step-1", triggeredAt: runAt, runAt, templateVars }
}

function existing(overrides: Partial<BulkExistingAutomationJob> & { idempotencyKey: string }): BulkExistingAutomationJob {
  return {
    id: `job-${overrides.idempotencyKey}`,
    status: "PENDING",
    skippedReason: null,
    sentAt: null,
    triggeredAt: now,
    runAt: now,
    templateVars: "{}",
    ...overrides,
  }
}

const firstScan = planBulkAutomationJobReconcile({
  desired: [desired("a", now), desired("b", daysAhead(12))],
  existing: [],
  revivableCancelReasons: REVIVABLE,
  now,
})
assert.deepEqual(
  firstScan.create.map((seed) => seed.idempotencyKey),
  ["a", "b"],
  "a first scan queues everyone"
)
assert.deepEqual([firstScan.refresh, firstScan.retime, firstScan.cancel], [[], [], []])

const rescan = planBulkAutomationJobReconcile({
  desired: [
    desired("sent", now),
    desired("skipped", now),
    desired("sending", now),
    desired("booked-since", now),
    desired("paused", daysAhead(5)),
    desired("waiting-overdue", now),
    desired("waiting-moved", daysAhead(9)),
    desired("brand-new", now),
  ],
  existing: [
    existing({ idempotencyKey: "sent", status: "SENT", sentAt: daysAgo(1) }),
    existing({ idempotencyKey: "skipped", status: "SKIPPED", skippedReason: "Marketing consent not recorded" }),
    existing({ idempotencyKey: "sending", status: "PROCESSING" }),
    existing({ idempotencyKey: "booked-since", status: "CANCELLED", skippedReason: "Stopped because client booked" }),
    existing({ idempotencyKey: "paused", status: "CANCELLED", skippedReason: "Automation paused", runAt: daysAhead(5), triggeredAt: daysAhead(5) }),
    existing({ idempotencyKey: "waiting-overdue", runAt: daysAgo(1), triggeredAt: daysAgo(1) }),
    existing({ idempotencyKey: "waiting-moved", runAt: daysAhead(2), triggeredAt: daysAhead(2) }),
    existing({ idempotencyKey: "no-longer-targeted" }),
  ],
  revivableCancelReasons: REVIVABLE,
  now,
})
assert.deepEqual(
  rescan.create.map((seed) => seed.idempotencyKey),
  ["brand-new"],
  "a re-scan never re-queues someone who was already sent, skipped, or is being sent"
)
assert.deepEqual(
  rescan.refresh.map((entry) => entry.id).sort(),
  ["job-paused", "job-waiting-moved", "job-waiting-overdue"],
  "waiting jobs and ones cancelled only by a pause get the current copy; a booking cancel stays cancelled"
)
assert.deepEqual(
  rescan.retime.map((entry) => entry.id),
  ["job-waiting-moved"],
  "only a job whose time moved is re-timed; an overdue job keeps its place in the queue"
)
assert.equal(rescan.retime[0].runAt.getTime(), daysAhead(9).getTime())
assert.deepEqual(rescan.cancel, ["job-no-longer-targeted"], "a waiting job the automation no longer asks for is cancelled")

const changedName = planBulkAutomationJobReconcile({
  desired: [desired("overdue", now, '{"firstName":"Sam"}')],
  existing: [existing({ idempotencyKey: "overdue", runAt: daysAgo(2), triggeredAt: daysAgo(2), templateVars: '{"firstName":"Sma"}' })],
  revivableCancelReasons: REVIVABLE,
  now,
})
assert.equal(changedName.retime.length, 1, "changed variables are picked up")
assert.equal(changedName.retime[0].runAt.getTime(), daysAgo(2).getTime(), "without moving an overdue job back")

const justQueued = planBulkAutomationJobReconcile({
  // Queued seconds ago with a one minute step delay, so not due yet; the client is still overdue.
  desired: [{ ...desired("fresh", now), runAt: new Date(now.getTime() + 60 * 1000) }],
  existing: [
    existing({
      idempotencyKey: "fresh",
      triggeredAt: new Date(now.getTime() - 5 * 1000),
      runAt: new Date(now.getTime() + 55 * 1000),
    }),
  ],
  revivableCancelReasons: REVIVABLE,
  now,
})
assert.deepEqual(justQueued.retime, [], "re-saving moments later does not nudge a waiting email later")

const laterStep = planBulkAutomationJobReconcile({
  // Step 2 of a sequence, three days after an overdue client was first picked up yesterday.
  desired: [{ ...desired("step-2", now), runAt: daysAhead(3) }],
  existing: [existing({ idempotencyKey: "step-2", triggeredAt: daysAgo(1), runAt: daysAhead(2) })],
  revivableCancelReasons: REVIVABLE,
  now,
})
assert.deepEqual(laterStep.retime, [], "a re-save does not push the later steps of a running sequence back")

const activityFellAway = planBulkAutomationJobReconcile({
  // Was lined up for after an upcoming class; that class is gone and they are overdue now.
  desired: [desired("stale-future", now)],
  existing: [existing({ idempotencyKey: "stale-future", triggeredAt: daysAhead(20), runAt: daysAhead(20) })],
  revivableCancelReasons: REVIVABLE,
  now,
})
assert.equal(activityFellAway.retime.length, 1, "a future slot that no longer applies is brought forward")
assert.equal(activityFellAway.retime[0].runAt.getTime(), now.getTime())

const resumedAfterPause = planBulkAutomationJobReconcile({
  desired: [{ ...desired("paused-overdue", now), runAt: daysAhead(3) }],
  existing: [
    existing({
      idempotencyKey: "paused-overdue",
      status: "CANCELLED",
      skippedReason: "Automation paused",
      triggeredAt: daysAgo(20),
      runAt: daysAgo(17),
    }),
  ],
  revivableCancelReasons: REVIVABLE,
  now,
})
assert.equal(resumedAfterPause.retime.length, 1, "a job revived after a pause is spaced from the switch-on, not sent at once")
assert.equal(resumedAfterPause.retime[0].runAt.getTime(), daysAhead(3).getTime())

const sentThenCancelled = planBulkAutomationJobReconcile({
  desired: [desired("odd", now)],
  existing: [existing({ idempotencyKey: "odd", status: "CANCELLED", skippedReason: "Automation paused", sentAt: daysAgo(1) })],
  revivableCancelReasons: REVIVABLE,
  now,
})
assert.deepEqual(sentThenCancelled.refresh, [], "anything with a sent time is never revived")

// --- external dispatch window -------------------------------------------------

assert.equal(canDispatchAutomationJobExternally(new Date(now.getTime() + 60 * 1000), now), true)
assert.equal(canDispatchAutomationJobExternally(daysAhead(6), now), true)
assert.equal(
  canDispatchAutomationJobExternally(new Date(now.getTime() + EXTERNAL_DISPATCH_MAX_DELAY_MS), now),
  false,
  "right on the 7 day limit is left to the worker"
)
assert.equal(canDispatchAutomationJobExternally(daysAhead(30), now), false, "a 30 day inactivity job is left to the worker")
assert.equal(canDispatchAutomationJobExternally(daysAgo(1), now), true, "overdue jobs can still be dispatched")

// --- sharing a worker run between urgent sends and a backlog -------------------

const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => `${prefix}${index}`)

assert.deepEqual(pickDueAutomationJobIds({ urgent: ids("u", 3), backlog: [], limit: 100 }), ids("u", 3))
assert.equal(pickDueAutomationJobIds({ urgent: [], backlog: ids("b", 500), limit: 100 }).length, 100, "a backlog alone uses the whole run")

const shared = pickDueAutomationJobIds({ urgent: ids("u", 500), backlog: ids("b", 500), limit: 100 })
assert.equal(shared.length, 100)
assert.equal(shared.filter((id) => id.startsWith("u")).length, 75, "time-sensitive jobs go first")
assert.equal(shared.filter((id) => id.startsWith("b")).length, 25, "and the backlog always keeps a quarter so it drains")
assert.equal(shared[0], "u0", "urgent jobs are sent before backlog jobs")

assert.deepEqual(
  pickDueAutomationJobIds({ urgent: ["u0"], backlog: ["b0"], limit: 1 }),
  ["u0"],
  "a one-job run still sends the time-sensitive job"
)

const fewUrgent = pickDueAutomationJobIds({ urgent: ids("u", 10), backlog: ids("b", 500), limit: 100 })
assert.equal(fewUrgent.filter((id) => id.startsWith("b")).length, 90, "unused urgent room goes to the backlog")

// --- wiring guards --------------------------------------------------------------

const jobsSource = readFileSync(join(__dirname, "../../src/lib/automation-jobs.ts"), "utf8")
const pageScan = jobsSource.slice(
  jobsSource.indexOf("async function syncInactiveAutomationPage"),
  jobsSource.indexOf("async function queueBirthdayJobsForClient")
)
assert.ok(pageScan.length > 0, "the whole-list scan exists")
assert.ok(
  !pageScan.includes("scheduleExternalDispatchForSeeds") && !pageScan.includes("dispatchAutomationJob("),
  "the whole-list scan must not spend a QStash message per client"
)
assert.ok(
  !pageScan.includes("cancelPendingAutomationJobsForAutomation"),
  "the whole-list scan must not cancel everything up front"
)
assert.ok(
  /status: "PENDING" \},\s*\{ status: "CANCELLED", sentAt: null/.test(pageScan),
  "refreshing jobs is guarded by status so a job sent a moment ago is never re-queued"
)
assert.ok(
  jobsSource.includes('if (!options.cursor) {\n    await cancelPendingAutomationJobsForAutomation(automationId, "Automation resynced")'),
  "a hand-off must not cancel what earlier passes queued"
)

const syncRoute = readFileSync(join(__dirname, "../../src/app/api/internal/automations/sync/route.ts"), "utf8")
assert.ok(syncRoute.includes("hasAutomationWorkerAccess(request)"), "the hand-off route is worker-secret protected")

console.log("automation bulk sync logic: ok")
