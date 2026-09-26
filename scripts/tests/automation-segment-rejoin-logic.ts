import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  REPEAT_ON_REJOIN_MARKER,
  hasRepeatOnRejoinMarker,
  hasStopOnBookingMarker,
  hasStopOnReplyMarker,
  stripAutomationBodyMarkers,
  withAutomationBodyMarkers,
} from "../../src/lib/automation-metadata"
import { pickFirstTimeSegmentJoiners, runDueAutomationJobs, type AutomationJobRunResult } from "../../src/lib/automation-job-logic"

const readSource = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8")

// --- the "send again if they rejoin" choice is stored with the other automation markers ---------
{
  const stored = withAutomationBodyMarkers({ body: "Welcome to the group", stopOnBooking: true, stopOnReply: true, repeatOnRejoin: true })
  assert.equal(hasRepeatOnRejoinMarker(stored), true)
  assert.equal(hasStopOnBookingMarker(stored), true, "other markers still read")
  assert.equal(hasStopOnReplyMarker(stored), true)
  assert.equal(stripAutomationBodyMarkers(stored), "Welcome to the group", "markers never reach the email")
  assert.equal(hasRepeatOnRejoinMarker(withAutomationBodyMarkers({ body: "x", stopOnBooking: false })), false, "off by default")
  assert.equal(hasRepeatOnRejoinMarker(`${REPEAT_ON_REJOIN_MARKER}\nHello`), true, "marker order does not matter")
  assert.equal(
    withAutomationBodyMarkers({ body: stored, stopOnBooking: false, repeatOnRejoin: false }),
    "Welcome to the group",
    "re-saving with it off removes it"
  )
}

// --- once per person unless the choice is on ------------------------------------------------------
{
  const joined = [{ clientId: "ava" }, { clientId: "ben" }, { clientId: "cat" }]
  assert.deepEqual(
    pickFirstTimeSegmentJoiners(joined, ["ben"]).map((entry) => entry.clientId),
    ["ava", "cat"],
    "someone who already got it (or has it queued) is not emailed again when they rejoin"
  )
  assert.deepEqual(pickFirstTimeSegmentJoiners(joined, []).map((entry) => entry.clientId), ["ava", "ben", "cat"])
}

// --- wiring in the automation engine ----------------------------------------------------------------
const jobs = readSource("src/lib/automation-jobs.ts")
assert.match(
  jobs,
  /async function keepFirstTimeSegmentJoiners[\s\S]*hasRepeatOnRejoinMarker\(automation\.body\)[\s\S]*status: \{ in: \["SENT", "PENDING", "PROCESSING"\] \}/,
  "rejoiners are only emailed again when the automation says so"
)
assert.match(jobs, /joined = await keepFirstTimeSegmentJoiners\(automation, joined\)/, "every joins-a-group email goes through the once-only check")
const singleClient = jobs.slice(jobs.indexOf("async function syncSegmentJoinedForClient"), jobs.indexOf("export async function syncSegmentJoinedAutomations"))
assert.match(
  singleClient,
  /deleteMany\(\{ where: \{ automationId: automation\.id, clientId \} \}\)[\s\S]*status: "CANCELLED"[\s\S]*Client left the segment/,
  "leaving the group at the moment of booking cancels what was still waiting for them"
)
assert.match(
  jobs,
  /stillInGroup = await clientIsInAnyAutomationSegment\(job\.automation, job\.clientId\)[\s\S]{0,200}\} catch[\s\S]{0,300}if \(!stillInGroup\) \{\s*await markJob\(job\.id, \{\s*status: "SKIPPED",\s*skippedReason: "Client left the segment"/,
  "someone who left the group before the email was due is skipped"
)
const rebaseline = jobs.slice(
  jobs.indexOf("export async function rebaselineSegmentJoinedAutomationsForSegment"),
  jobs.indexOf("/** Names of the live \"joins a group\" automations watching a group")
)
assert.ok(rebaseline.length > 0, "re-baseline after a group edit exists")
assert.match(rebaseline, /segmentSyncedAt: null/, "only automations already told to start afresh are re-baselined")
assert.match(rebaseline, /sweepSegmentJoinedAutomation\(automation, \{ baseline: true \}\)/, "the re-record after a group edit is a baseline pass (no emails)")
assert.doesNotMatch(rebaseline, /deleteMany/, "members are never deleted first, so a race or failure cannot email the whole group")
assert.match(rebaseline, /for \(const automation of automations\) \{\s*try \{/, "one automation failing never skips the next")
assert.doesNotMatch(jobs, /export async function resetSegmentJoinedBaseline/, "no separate delete-then-reset step")
const syncedAtGuard = jobs.slice(jobs.indexOf("async function syncSegmentJoinedForClient"), jobs.indexOf("export async function syncSegmentJoinedAutomations"))
assert.match(syncedAtGuard, /if \(!automation\.segmentSyncedAt\) continue/, "per-client joins wait while an automation is starting afresh")
assert.match(
  syncedAtGuard,
  /for \(const automation of automations\) \{[\s\S]*try \{[\s\S]*evaluateSegmentJoinedMembers\(automation, \[clientId\]\)[\s\S]*\} catch \(error\) \{\s*console\.error\([\s\S]*\}\s*\}\s*return total/,
  "one failing automation is logged and the customer's other 'joins a group' automations still run"
)
assert.match(jobs, /sweepSegmentJoinedAutomation\(automation, \{ baseline: !automation\.segmentSyncedAt \}\)/, "the worker re-baselines an automation that is starting afresh")

const patchRoute = readSource("src/app/api/studio/automations/[automationId]/route.ts")
assert.match(
  patchRoute,
  /await db\.\$transaction\(\[\s*db\.automation\.update\(\{[\s\S]*\.\.\.\(watchesDifferentGroups \? \{ segmentSyncedAt: null \} : \{\}\)[\s\S]*db\.automationSegmentTarget\.createMany/,
  "pointing an automation at other groups starts afresh in the same transaction as the new groups"
)
assert.doesNotMatch(patchRoute, /resetSegmentJoinedBaseline|automationSegmentMember\.deleteMany/, "no member rows are deleted when groups change")
assert.match(patchRoute, /repeatOnRejoin,\n\s*\}\),/, "the choice is saved with the automation")
const createRoute = readSource("src/app/api/studio/automations/route.ts")
assert.match(createRoute, /repeatOnRejoin: trigger === "SEGMENT_JOINED" && repeatOnRejoin === true/, "new automations save it too, off unless chosen")
for (const page of [
  "src/app/(dashboard)/studio/marketing/automations/new/page.tsx",
  "src/app/(dashboard)/studio/marketing/automations/[automationId]/page.tsx",
]) {
  const source = readSource(page)
  assert.match(source, /Send again if they leave the group and later rejoin/, `${page} offers the choice`)
  assert.match(source, /useState\(false\)[\s\S]*repeatOnRejoin/, `${page} starts with it off`)
}

// --- one job whose group can't be checked never holds up the rest of the run ---------------------
const sendsFrom = sliceBetween(jobs, "async function sendAutomationJob", "export async function processAutomationJobById")
assert.match(
  sendsFrom,
  /if \(job\.trigger === "SEGMENT_JOINED"\) \{\s*let stillInGroup: boolean\s*try \{\s*stillInGroup = await clientIsInAnyAutomationSegment\(job\.automation, job\.clientId\)\s*\} catch \(error\) \{\s*console\.error\([^\n]*\)\s*return releaseAutomationJobAfterError\(job\.id, error\)/,
  "a group check that throws is logged and the job put back for a retry"
)
const release = sliceBetween(jobs, "async function releaseAutomationJobAfterError", "async function sendAutomationJob")
assert.match(release, /where: \{ id: jobId, status: "PROCESSING" \}/, "only a job this run still holds is put back")
assert.match(release, /\{ status: "PENDING", error: message, processedAt: null \}/, "retried on the next run")
assert.match(release, /\{ status: "FAILED", error: message, processedAt: new Date\(\) \}/, "failed once it has used all its attempts")
const worker = sliceBetween(jobs, "export async function processDueAutomationJobs", "\n}\n")
assert.match(worker, /runDueAutomationJobs\(\{[\s\S]*send: sendAutomationJob,[\s\S]*onError:[\s\S]*releaseAutomationJobAfterError\(jobId, error\)/, "the worker sends through the guarded run")
assert.doesNotMatch(worker, /await sendAutomationJob\(/, "no unguarded send left in the worker")

function sliceBetween(source: string, start: string, end: string) {
  const from = source.indexOf(start)
  assert.ok(from >= 0, `${start} not found`)
  const to = source.indexOf(end, from + start.length)
  return source.slice(from, to < 0 ? undefined : to)
}

async function checkOneBadJobDoesNotStopTheRun() {
  const attempted: string[] = []
  const putBack: string[] = []
  const counts = await runDueAutomationJobs({
    jobIds: ["reformed-welcome", "intro-group-follow-up", "riverflow-reminder", "birthday"],
    send: async (jobId) => {
      attempted.push(jobId)
      if (jobId === "intro-group-follow-up") throw new Error("Couldn't read the product list")
      return { handled: true, status: "sent" }
    },
    onError: async (jobId, error) => {
      putBack.push(`${jobId}: ${(error as Error).message}`)
      return { handled: true, status: "retry" }
    },
  })
  assert.deepEqual(attempted, ["reformed-welcome", "intro-group-follow-up", "riverflow-reminder", "birthday"], "jobs after the bad one are still tried")
  assert.deepEqual(putBack, ["intro-group-follow-up: Couldn't read the product list"], "only the bad job is put back, with its reason")
  assert.deepEqual(counts, { processed: 4, sent: 3, skipped: 1, failed: 0 }, "every other job still goes out")

  // Even if putting the job back fails too (say the database blips), the run carries on.
  const quiet = console.error
  console.error = () => {}
  const stillRuns = await runDueAutomationJobs({
    jobIds: ["a", "b", "c"],
    send: async (jobId): Promise<AutomationJobRunResult> => {
      if (jobId === "b") throw new Error("group check failed")
      return { handled: true, status: jobId === "c" ? "skipped" : "sent" }
    },
    onError: async () => {
      throw new Error("database unavailable")
    },
  }).finally(() => {
    console.error = quiet
  })
  assert.deepEqual(stillRuns, { processed: 3, sent: 1, skipped: 1, failed: 1 })

  // A job another run already took (not handled) is not counted.
  const notHeld = await runDueAutomationJobs({
    jobIds: ["a", "b"],
    send: async (jobId) => (jobId === "a" ? { handled: false, status: "already-claimed" } : { handled: true, status: "sent" }),
    onError: async () => ({ handled: true, status: "retry" }),
  })
  assert.deepEqual(notHeld, { processed: 2, sent: 1, skipped: 0, failed: 0 })

  // The time budget still stops a run early; what's left goes out next time.
  let calls = 0
  const outOfTime = await runDueAutomationJobs({
    jobIds: ["a", "b", "c"],
    send: async () => ({ handled: true, status: "sent" }),
    onError: async () => ({ handled: true, status: "retry" }),
    outOfTime: () => ++calls > 2,
  })
  assert.deepEqual(outOfTime, { processed: 2, sent: 2, skipped: 0, failed: 0 })
}

checkOneBadJobDoesNotStopTheRun()
  .then(() => console.log("Automation segment rejoin logic passed"))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
