import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { TASK_META_PREFIX, TASK_TRACKER_TAG, mayChangeTaskStatus, parseTaskMeta, readableTaskNote, taskFingerprint, taskIsDone, taskReference, trackerActor, trackerScope, trackerMutationOriginAllowed, trackerStudioOptions, validateTrackerCompletions } from "../../src/lib/task-tracker"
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
// CURRENT can move any open item straight to Completed; the studio still can't.
assert.equal(mayChangeTaskStatus("HQ_ADMIN","OPEN","RESOLVED"),true)
assert.equal(mayChangeTaskStatus("HQ_ADMIN","RESOLVED","IN_PROGRESS"),true)
assert.equal(mayChangeTaskStatus("OWNER","IN_PROGRESS","RESOLVED"),false)
assert.deepEqual(["OPEN","IN_PROGRESS","WAITING_CUSTOMER","RESOLVED","CLOSED"].map(s=>taskIsDone(s as never)),[false,false,false,true,true])
assert.equal(readableTaskNote("Status changed from OPEN to RESOLVED."),"Status changed from Needs review to Completed.")
assert.equal(readableTaskNote("Priority changed from LOW to MEDIUM."),"Priority changed from Low to Normal.")
assert.equal(readableTaskNote("Status changed from OPEN to SOMETHING."),"Status changed from OPEN to SOMETHING.")
assert.equal(readableTaskNote("Customer note mentioning OPEN"),"Customer note mentioning OPEN")
// Completion lists are checked before any database work starts.
validateTrackerCompletions([{reference:"RRF-001",note:"Done",completedAt:"2026-09-21T12:00:00.000Z"},{reference:"RRF-002",note:"Done"}])
assert.throws(()=>validateTrackerCompletions([{reference:"RRF-001",note:"  "}]),/reference and a note/)
assert.throws(()=>validateTrackerCompletions([{reference:"RRF-001",note:"Done"},{reference:"RRF-001",note:"Again"}]),/Duplicate completion/)
assert.throws(()=>validateTrackerCompletions([{reference:"RRF-001",note:"Done",completedAt:"soon"}]),/Invalid completion date/)
// Completions find an item by the reference the board shows, including a studio's own requests.
const metaFor=(reference:string)=>({content:TASK_META_PREFIX+JSON.stringify({reference,kind:"task"}),isSystemMessage:true})
assert.equal(taskReference("conv-1",[{content:"Status changed from OPEN to RESOLVED.",isSystemMessage:true},metaFor("TASK-E8AC0187"),metaFor("LATER")]),"TASK-E8AC0187")
assert.equal(taskReference("conv-1",[{content:TASK_META_PREFIX+JSON.stringify({reference:"NOT-SYSTEM",kind:"task"}),isSystemMessage:false}]),"conv-1")
assert.equal(taskReference("conv-1",[]),"conv-1")
assert.equal(parseTaskMeta("Not metadata"),null)
assert.equal(parseTaskMeta(TASK_META_PREFIX+"{}"),null)
assert.equal(taskFingerprint("  Booking—confirmation! "),taskFingerprint("BOOKING confirmation"))
assert.equal(taskImportId("a","RRF-001"),taskImportId("a","RRF-001"))
assert.notEqual(taskImportId("a","RRF-001"),taskImportId("b","RRF-001"))
assert.equal(trackerMutationOriginAllowed(new Request("https://staging.example/api/task-tracker",{headers:{origin:"https://foreign.example"}})),false)
assert.equal(trackerMutationOriginAllowed(new Request("https://staging.example/api/task-tracker",{headers:{origin:"https://staging.example"}})),true)
const items=JSON.parse(readFileSync("scripts/fixtures/task-tracker-staging.json","utf8")) as TrackerImportItem[]
validateTrackerCatalog(items)
// Work imported as already finished carries its own completion date, outside the stored metadata.
const finished:TrackerImportItem={...items[0],status:"RESOLVED",completedAt:"2026-09-23T12:00:00.000Z"}
validateTrackerCatalog([finished])
assert.ok(!("completedAt" in studioTaskMeta(finished)))
assert.throws(()=>validateTrackerCatalog([{...finished,status:"OPEN"}]),/Completion date/)
assert.throws(()=>validateTrackerCatalog([{...finished,completedAt:"not a date"}]),/Completion date/)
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
// CURRENT picks the studio for a new request from every studio, by name, including studios with no items yet.
assert.deepEqual(trackerStudioOptions([{id:"s2",name:"Riverflow"},{id:"s3",name:"New Studio"}],[{studioId:"s1",studioName:"Reformed"},{studioId:"s2",studioName:"Old name"}]),[{id:"s3",name:"New Studio"},{id:"s1",name:"Reformed"},{id:"s2",name:"Riverflow"}])
assert.deepEqual(trackerStudioOptions(undefined,[{studioId:"s1",studioName:"Reformed"},{studioId:"s1",studioName:"Reformed"}]),[{id:"s1",name:"Reformed"}])
const trackerUi=readFileSync("src/components/issues/task-tracker.tsx","utf8")
assert.ok(!trackerUi.includes('placeholder="Studio ID"'))
assert.match(trackerUi,/<option value="">Choose a studio<\/option>/)
console.log("PASS: tenant scope, role restrictions, verification transitions, metadata, duplicate titles, import identity/link validation and HQ-only tracker visibility")
