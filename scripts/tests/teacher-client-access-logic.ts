import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  DEFAULT_INSTRUCTOR_MESSAGING_SCOPE,
  canTeacherAccessClient,
  normalizeInstructorMessagingScope,
  selectStaffRecipientUserIds,
  staffSenderName,
  teacherInboxClientFilter,
  type TeacherClientAccessStore,
} from "../../src/lib/teacher-client-access-logic"
import { getStudioFeatureDefinition, validateStudioFeatureRegistry } from "../../src/lib/studio-features/registry"

// Two studios. Sarah teaches at Reformed and taught Ada. Ben is a Riverflow customer.
// Tom is a deactivated Reformed teacher.
const teachers: Record<string, { studioId: string; isActive: boolean }> = {
  t_sarah: { studioId: "s_reformed", isActive: true },
  t_jo: { studioId: "s_reformed", isActive: true },
  t_tom: { studioId: "s_reformed", isActive: false },
  t_rf: { studioId: "s_riverflow", isActive: true },
}
const clients: Record<string, string> = {
  c_ada: "s_reformed",
  c_new: "s_reformed",
  c_ben: "s_riverflow",
}
const bookings = [
  { studioId: "s_reformed", teacherId: "t_sarah", clientId: "c_ada" },
  // A booking row that claims Sarah taught Ben (should never happen, but must not open Ben).
  { studioId: "s_riverflow", teacherId: "t_sarah", clientId: "c_ben" },
]

const store: TeacherClientAccessStore = {
  async findActiveTeacherStudioId(teacherId) {
    const teacher = teachers[teacherId]
    return teacher?.isActive ? teacher.studioId : null
  },
  async findClientStudioId(clientId) {
    return clients[clientId] ?? null
  },
  async teacherHasTaughtClient({ studioId, teacherId, clientId }) {
    return bookings.some((b) => b.studioId === studioId && b.teacherId === teacherId && b.clientId === clientId)
  },
}

async function access(teacherId: string, clientId: string, studioId: string, scope: "allClients" | "bookedClients") {
  return canTeacherAccessClient(store, { studioId, teacherId, clientId, scope })
}

async function run() {
  // The setting
  assert.equal(DEFAULT_INSTRUCTOR_MESSAGING_SCOPE, "allClients", "instructors reach every customer of their studio by default")
  assert.equal(normalizeInstructorMessagingScope("bookedClients"), "bookedClients")
  assert.equal(normalizeInstructorMessagingScope("allClients"), "allClients")
  assert.equal(normalizeInstructorMessagingScope(undefined), "allClients")
  assert.equal(normalizeInstructorMessagingScope("everyone-everywhere"), "allClients")
  validateStudioFeatureRegistry()
  const feature = getStudioFeatureDefinition("staff.instructorMessaging")
  assert.ok(feature && feature.type === "choice", "the per-studio choice is registered")
  assert.equal(feature.type === "choice" && feature.default, "allClients")
  assert.deepEqual(feature.type === "choice" && feature.options.map((o) => o.value), ["allClients", "bookedClients"])

  // Full access: any customer of the teacher's own studio.
  assert.equal(await access("t_sarah", "c_ada", "s_reformed", "allClients"), true)
  assert.equal(await access("t_sarah", "c_new", "s_reformed", "allClients"), true, "full access includes customers who never booked her")
  assert.equal(await access("t_jo", "c_ada", "s_reformed", "allClients"), true)

  // Booked only: customers who booked this teacher's classes at this studio.
  assert.equal(await access("t_sarah", "c_ada", "s_reformed", "bookedClients"), true)
  assert.equal(await access("t_sarah", "c_new", "s_reformed", "bookedClients"), false)
  assert.equal(await access("t_jo", "c_ada", "s_reformed", "bookedClients"), false)

  // Never across studios, whatever the choice.
  for (const scope of ["allClients", "bookedClients"] as const) {
    assert.equal(await access("t_sarah", "c_ben", "s_reformed", scope), false, `${scope}: a Reformed teacher can't reach a Riverflow customer`)
    assert.equal(await access("t_sarah", "c_ben", "s_riverflow", scope), false, `${scope}: a Reformed teacher can't sign in as Riverflow staff`)
    assert.equal(await access("t_rf", "c_ada", "s_reformed", scope), false, `${scope}: a Riverflow teacher can't use a Reformed session`)
    assert.equal(await access("t_rf", "c_ada", "s_riverflow", scope), false, `${scope}: a Riverflow teacher can't reach a Reformed customer`)
    assert.equal(await access("t_tom", "c_ada", "s_reformed", scope), false, `${scope}: a deactivated teacher has no access`)
    assert.equal(await access("t_sarah", "c_missing", "s_reformed", scope), false, `${scope}: unknown customer`)
    assert.equal(await access("t_missing", "c_ada", "s_reformed", scope), false, `${scope}: unknown teacher`)
    assert.equal(await canTeacherAccessClient(store, { studioId: "", teacherId: "t_sarah", clientId: "c_ada", scope }), false)
    assert.equal(await canTeacherAccessClient(store, { studioId: "s_reformed", teacherId: null, clientId: "c_ada", scope }), false)
    assert.equal(await canTeacherAccessClient(store, { studioId: "s_reformed", teacherId: "t_sarah", clientId: undefined, scope }), false)
  }

  // Inbox list filter: null = whole studio; booked = only those ids, and an empty list stays empty.
  assert.equal(teacherInboxClientFilter("allClients", ["c_ada"]), null)
  assert.deepEqual(teacherInboxClientFilter("bookedClients", ["c_ada", "c_ada", ""]), ["c_ada"])
  assert.deepEqual(teacherInboxClientFilter("bookedClients", []), [])

  // Who hears about a customer's message.
  const teacherRows = [
    { userId: "u_sarah", hasTaughtClient: true },
    { userId: "u_jo", hasTaughtClient: false },
    { userId: null, hasTaughtClient: true },
  ]
  assert.deepEqual(
    selectStaffRecipientUserIds({ ownerUserId: "u_tommy", teacherInboxEnabled: true, scope: "allClients", teachers: teacherRows }).sort(),
    ["u_jo", "u_sarah", "u_tommy"]
  )
  assert.deepEqual(
    selectStaffRecipientUserIds({ ownerUserId: "u_tommy", teacherInboxEnabled: true, scope: "bookedClients", teachers: teacherRows }).sort(),
    ["u_sarah", "u_tommy"]
  )
  assert.deepEqual(
    selectStaffRecipientUserIds({ ownerUserId: "u_tommy", teacherInboxEnabled: false, scope: "allClients", teachers: teacherRows }),
    ["u_tommy"],
    "no instructor notifications while the teacher inbox is off"
  )
  assert.deepEqual(
    selectStaffRecipientUserIds({ ownerUserId: "u_sarah", teacherInboxEnabled: true, scope: "allClients", teachers: teacherRows }).sort(),
    ["u_jo", "u_sarah"],
    "no duplicate when the owner also teaches"
  )

  // The name a customer sees.
  assert.equal(staffSenderName({ firstName: " Sarah ", lastName: "Byrne" }, "Reformed"), "Sarah Byrne")
  assert.equal(staffSenderName({ firstName: "Sarah", lastName: "" }, "Reformed"), "Sarah")
  assert.equal(staffSenderName({ firstName: "", lastName: null }, "Reformed"), "Reformed")
  assert.equal(staffSenderName(null, "Your Teacher"), "Your Teacher")

  // Every teacher route goes through the shared rule, and none keeps its own booking check.
  const routes = [
    "src/app/api/teacher/inbox/route.ts",
    "src/app/api/teacher/communicate/route.ts",
    "src/app/api/mobile/inbox/thread/route.ts",
    "src/app/api/mobile/inbox/send/route.ts",
  ]
  for (const path of routes) {
    const source = readFileSync(path, "utf8")
    assert.match(source, /teacherCanAccessClient\(\{/, `${path} checks the shared access rule`)
    assert.doesNotMatch(source, /const hasBooking = /, `${path} has no separate booking check`)
  }
  for (const path of ["src/app/api/teacher/inbox/route.ts", "src/app/api/mobile/inbox/route.ts"]) {
    assert.match(readFileSync(path, "utf8"), /loadTeacherInboxClientFilter\(\{/, `${path} lists conversations through the shared rule`)
  }
  const searchRoute = readFileSync("src/app/api/mobile/inbox/clients/route.ts", "utf8")
  assert.match(searchRoute, /studioId: studio\.id,\s*isGuest: false/, "app client search stays inside the signed-in studio")
  assert.match(searchRoute, /=== "bookedClients"\) \{\s*where\.bookings = /, "app client search honours booked-only")
  for (const path of ["src/app/api/mobile/inbox/send/route.ts", "src/app/api/booking/[subdomain]/inbox/route.ts"]) {
    assert.match(readFileSync(path, "utf8"), /loadStaffRecipientUserIdsForClient\(\{/, `${path} notifies only staff who can open the chat`)
  }

  // Staff names on app messages (no more "Your teacher" / studio name for a person's reply).
  const sendRoute = readFileSync("src/app/api/mobile/inbox/send/route.ts", "utf8")
  assert.doesNotMatch(sendRoute, /"Your teacher"/)
  assert.match(sendRoute, /fromName: senderName,/)
  assert.match(sendRoute, /title: `New message from \$\{senderName\}`/)

  // The cross-studio guard is in the database side too.
  const dbSide = readFileSync("src/lib/teacher-client-access.ts", "utf8")
  assert.match(dbSide, /classSession: \{ studioId, teacherId \}/, "a taught-client booking must be in a class at the same studio")
  assert.match(dbSide, /where: \{ id: teacherId, isActive: true \}/)

  console.log("Teacher client access logic passed")
}

run().catch((error) => {
  console.error(error)
  process.exit(1)
})
