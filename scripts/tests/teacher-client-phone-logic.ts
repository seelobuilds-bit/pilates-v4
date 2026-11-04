import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { phoneLinkTarget, teacherVisibleClientPhone } from "../../src/lib/teacher-client-contact"
import { phoneLinkTarget as mobilePhoneLinkTarget } from "../../mobile/src/lib/phone-links"

// Instructors see the phone number of clients booked into their own classes, inbox on or off.

const repoRoot = process.cwd()
const readSource = (path: string) => readFileSync(join(repoRoot, path), "utf8")

// Who sees the number.
assert.equal(teacherVisibleClientPhone("087 123 4567", { teacherInboxEnabled: false, bookedWithTeacher: true }), "087 123 4567")
assert.equal(teacherVisibleClientPhone("087 123 4567", { teacherInboxEnabled: true, bookedWithTeacher: true }), "087 123 4567")
assert.equal(
  teacherVisibleClientPhone("087 123 4567", { teacherInboxEnabled: false, bookedWithTeacher: false }),
  null,
  "a client the instructor has never taught keeps the old rule (hidden while the inbox is off)"
)
assert.equal(
  teacherVisibleClientPhone("087 123 4567", { teacherInboxEnabled: true, bookedWithTeacher: false }),
  "087 123 4567",
  "with the inbox on nothing changes"
)
assert.equal(teacherVisibleClientPhone("   ", { teacherInboxEnabled: true, bookedWithTeacher: true }), null)
assert.equal(teacherVisibleClientPhone(null, { teacherInboxEnabled: true, bookedWithTeacher: true }), null)

// Call and text links.
for (const linkTarget of [phoneLinkTarget, mobilePhoneLinkTarget]) {
  assert.equal(linkTarget("+353 87 123 4567"), "+353871234567")
  assert.equal(linkTarget("(087) 123-4567"), "0871234567")
  assert.equal(linkTarget("07700 900+123"), "07700900123", "only a leading + is kept")
  assert.equal(linkTarget("n/a"), null)
  assert.equal(linkTarget("123"), null, "too short to ring")
  assert.equal(linkTarget(""), null)
}

// Every instructor surface uses the shared rule instead of the old inbox-only check.
const teacherRoutes = [
  "src/app/api/teacher/schedule/[classId]/route.ts",
  "src/app/api/teacher/clients/route.ts",
  "src/app/api/teacher/clients/[clientId]/route.ts",
  "src/app/api/mobile/schedule/[sessionId]/route.ts",
  "src/app/api/mobile/clients/route.ts",
  "src/app/api/mobile/clients/[clientId]/route.ts",
]
for (const path of teacherRoutes) {
  const source = readSource(path)
  assert.match(source, /teacherVisibleClientPhone\(/, `${path} uses the shared phone rule`)
  assert.doesNotMatch(source, /teacherInboxEnabled \? (booking\.)?client\.phone/, `${path} no longer hides phones behind the inbox alone`)
}

// The roster only treats the instructor's own class as "booked with them".
assert.match(
  readSource("src/app/api/teacher/schedule/[classId]/route.ts"),
  /bookedWithTeacher: canManageClass/,
  "another instructor's roster keeps the old rule"
)

// The studio-wide client search (used to add someone to a class) is unchanged: it is not limited to the instructor's clients.
assert.match(
  readSource("src/app/api/teacher/clients/search/route.ts"),
  /phone: moduleAccess\.teacherInboxEnabled \? client\.phone : null/
)

// The mobile roster sends the client id and phone; the apps show them.
const mobileDetail = readSource("src/app/api/mobile/schedule/[sessionId]/route.ts")
assert.match(mobileDetail, /id: booking\.clientId/)
assert.match(readSource("mobile/app/(app)/schedule/[sessionId].tsx"), /<ClientPhoneActions/)
assert.match(readSource("mobile/app/(app)/people/[clientId].tsx"), /<ClientPhoneActions/)
assert.match(
  readSource("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveRootScreens.swift"),
  /NativeClientPhoneRow\(/
)

console.log("teacher client phone logic: ok")
