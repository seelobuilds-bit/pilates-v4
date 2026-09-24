import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { TASK_META_PREFIX, TASK_TRACKER_TAG, mayChangeTaskStatus, parseTaskMeta, taskFingerprint, trackerActor, trackerScope, trackerMutationOriginAllowed } from "../../src/lib/task-tracker"
import { taskImportId, validateTrackerCatalog, studioTaskMeta, projectTrackerItem, type TrackerImportItem } from "../../src/lib/task-tracker-import"
import { preserveHqOnlyFeatureVisibility, resolveStudioFeatureVisibilityConfig } from "../../src/lib/studio-feature-visibility"

assert.equal(trackerActor(undefined),null)
assert.equal(trackerActor({id:"teacher",role:"TEACHER",studioId:"a"}),null)
assert.equal(trackerActor({id:"owner",role:"OWNER"}),null)
const owner=trackerActor({id:"owner",role:"OWNER",studioId:"a"})!
assert.deepEqual(trackerScope(owner,"b"),{studioId:"a",tags:{has:TASK_TRACKER_TAG}})
assert.equal(mayChangeTaskStatus("OWNER","OPEN","RESOLVED"),false)
assert.equal(mayChangeTaskStatus("OWNER","OPEN","IN_PROGRESS"),false)
assert.equal(mayChangeTaskStatus("OWNER","WAITING_CUSTOMER","RESOLVED"),true)
assert.equal(mayChangeTaskStatus("OWNER","RESOLVED","OPEN"),true)
assert.equal(parseTaskMeta("Not metadata"),null)
assert.equal(parseTaskMeta(TASK_META_PREFIX+"{}"),null)
assert.equal(taskFingerprint("  Booking—confirmation! "),taskFingerprint("BOOKING confirmation"))
assert.equal(taskImportId("a","RRF-001"),taskImportId("a","RRF-001"))
assert.notEqual(taskImportId("a","RRF-001"),taskImportId("b","RRF-001"))
assert.equal(trackerMutationOriginAllowed(new Request("https://staging.example/api/task-tracker",{headers:{origin:"https://foreign.example"}})),false)
assert.equal(trackerMutationOriginAllowed(new Request("https://staging.example/api/task-tracker",{headers:{origin:"https://staging.example"}})),true)
const items=JSON.parse(readFileSync("scripts/fixtures/task-tracker-staging.json","utf8")) as TrackerImportItem[]
validateTrackerCatalog(items)
const scopedMeta=studioTaskMeta({...items[0],reference:"RRF-018",evidence:"Private Customer Name",nextAction:"Contact Private Customer Name",source:"Private Customer Name"})
assert.ok(!JSON.stringify(scopedMeta).includes("Private Customer Name"))
const privateWork:TrackerImportItem={...items[0],shared:false,studioKeys:["a","b"],studioOverrides:{a:{evidence:"Studio A private agreement"},b:{evidence:"Studio B private agreement"}}}
const studioA=projectTrackerItem(privateWork,"a")
assert.equal(studioA.evidence,"Studio A private agreement")
assert.ok(!JSON.stringify(studioA).includes("Studio B private agreement"))
assert.throws(()=>studioTaskMeta(privateWork),/Project private evidence/)
assert.throws(()=>projectTrackerItem(privateWork,"c"),/does not belong/)
assert.throws(()=>projectTrackerItem({...privateWork,studioOverrides:undefined},"a"),/Studio-specific evidence/)
assert.throws(()=>validateTrackerCatalog([...items,items[0]]),/Duplicate/)
assert.throws(()=>validateTrackerCatalog([{...items[0],children:["missing"]}]),/Unresolved/)
// Studio owners cannot switch the tracker back on themselves; CURRENT's stored decision wins. Other keys stay theirs.
const ownerRequest=resolveStudioFeatureVisibilityConfig({taskTrackerEnabled:true,leaderboardsEnabled:false})
const kept=preserveHqOnlyFeatureVisibility(ownerRequest,{taskTrackerEnabled:false})
assert.equal(kept.taskTrackerEnabled,false)
assert.equal(kept.leaderboardsEnabled,false)
assert.equal(preserveHqOnlyFeatureVisibility(ownerRequest,null).taskTrackerEnabled,true)
assert.equal(preserveHqOnlyFeatureVisibility(resolveStudioFeatureVisibilityConfig({taskTrackerEnabled:false}),{taskTrackerEnabled:true}).taskTrackerEnabled,true)
console.log("PASS: tenant scope, role restrictions, verification transitions, metadata, duplicate titles, import identity/link validation and HQ-only tracker visibility")
