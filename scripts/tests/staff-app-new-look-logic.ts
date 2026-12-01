import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { STUDIO_FEATURES } from "../../src/lib/studio-features/registry"
import { staffClassPhoto } from "../../src/lib/staff-app-photo"

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

// --- The switch: off by default, in the phone apps area ------------------------------------
const feature = STUDIO_FEATURES.find((entry) => entry.key === "apps.staffNewLook")
assert.ok(feature, "apps.staffNewLook is registered")
assert.equal(feature!.type, "boolean")
assert.equal(feature!.default, false, "owners and instructors keep today's screens until it is switched on")
assert.equal(feature!.area, "apps")

// --- Start-up data: owners and instructors get staffApp, members don't -----------------------
const bootstrap = read("src/app/api/mobile/bootstrap/route.ts")
const ownerBlock = bootstrap.slice(bootstrap.indexOf('role: "OWNER"'), bootstrap.indexOf('decoded.role === "TEACHER"'))
const teacherBlock = bootstrap.slice(bootstrap.indexOf('role: "TEACHER"'), bootstrap.indexOf('role: "CLIENT"'))
const clientBlock = bootstrap.slice(bootstrap.indexOf('role: "CLIENT"'))
assert.match(ownerBlock, /staffApp,/, "owners get the team look switch")
assert.match(teacherBlock, /staffApp,/, "instructors get the team look switch")
assert.doesNotMatch(clientBlock, /staffApp/, "members never get it")

// --- Schedule: the extra counts are only added while the switch is on ------------------------
const schedule = read("src/app/api/mobile/schedule/route.ts")
assert.match(schedule, /isStudioFeatureOn\(studio\.id, "apps\.staffNewLook"\)\)\s*\n?\s*\? await loadStaffSessionCounts/, "counts are read only when the switch is on")
assert.match(schedule, /if \(!staffCounts\) return item/, "switch off = the same items as before")

// --- Class photos: https only ----------------------------------------------------------------
assert.equal(staffClassPhoto("https://example.com/a.jpg"), "https://example.com/a.jpg")
assert.equal(staffClassPhoto(" https://example.com/a.jpg "), "https://example.com/a.jpg")
assert.equal(staffClassPhoto("http://example.com/a.jpg"), null)
assert.equal(staffClassPhoto("data:image/png;base64,AAAA"), null)
assert.equal(staffClassPhoto(null), null)
assert.equal(staffClassPhoto(undefined), null)

console.log("staff app new look logic: ok")
