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
import { pickFirstTimeSegmentJoiners } from "../../src/lib/automation-job-logic"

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
  /job\.trigger === "SEGMENT_JOINED" && !\(await clientIsInAnyAutomationSegment\(job\.automation, job\.clientId\)\)/,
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

console.log("Automation segment rejoin logic passed")
