import assert from "node:assert/strict"
import { join } from "node:path"

const root = process.cwd()

// src/lib/segments.ts uses the Next.js "@/" alias and imports the Prisma client
// wrapper. This focused test runs directly under ts-node, so resolve the alias
// and swap "@/lib/db" for an in-memory stub BEFORE loading the production
// module. No database is opened: the stub serves fixture rows to the real
// evaluateSegmentRulesForStudio path.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(
  request: string,
  parent: unknown,
  isMain: boolean,
  options?: unknown
) {
  const resolvedRequest = request.startsWith("@/") ? join(root, "src", request.slice(2)) : request
  return originalResolveFilename.call(this, resolvedRequest, parent, isMain, options)
}

type FixtureBooking = {
  id: string
  createdAt: Date
  classSession: {
    startTime: Date
    locationId: string
    location: { name: string }
    classTypeId: string
    classType: { name: string }
  }
}

type FixtureClient = {
  id: string
  firstName: string
  lastName: string
  email: string
  phone: string | null
  credits: number
  isActive: boolean
  createdAt: Date
  birthday: Date | null
  bookings: FixtureBooking[]
  messages: { openedAt: Date | null; createdAt: Date }[]
}

// segments.ts reads the clients' bookings as one flat query; serve it from the fixture clients.
type NestedFixtureBooking = {
  createdAt: Date
  classSession: { startTime: Date; locationId: string; location: { name: string }; classTypeId: string; classType: { name: string } }
}
const flatSegmentBookings = (clients: unknown[]) =>
  (clients as Array<{ id: string; bookings?: NestedFixtureBooking[] }>).flatMap((client) =>
    (client.bookings || []).map((booking) => ({
      clientId: client.id,
      createdAt: booking.createdAt,
      startTime: booking.classSession.startTime,
      locationId: booking.classSession.locationId,
      locationName: booking.classSession.location.name,
      classTypeId: booking.classSession.classTypeId,
      classTypeName: booking.classSession.classType.name,
    }))
  )
const isSegmentBookingsQuery = (strings: TemplateStringsArray) => strings.join("").includes('FROM "Booking" b')

let fixtureClients: FixtureClient[] = []
const dbStub = {
  client: { findMany: async () => fixtureClients },
  // No studio row => evaluateSegmentRulesForStudio skips the credit summary lookup.
  studio: { findUnique: async () => null },
  $queryRaw: async (strings: TemplateStringsArray) => (isSegmentBookingsQuery(strings) ? flatSegmentBookings(fixtureClients) : []),
}
const dbModulePath = require.resolve(join(root, "src", "lib", "db"))
require.cache[dbModulePath] = {
  id: dbModulePath,
  filename: dbModulePath,
  loaded: true,
  exports: { db: dbStub },
} as unknown as NodeJS.Module

const {
  SEGMENT_ANY_CLASS_TYPE_VALUE,
  buildAttendedClassTypeSets,
  coerceSegmentRules,
  describeSegmentCondition,
  evaluateSegmentRulesForStudio,
  matchesClassTypeCondition,
  serializeSegmentRules,
  // eslint-disable-next-line @typescript-eslint/no-require-imports
} = require("../../src/lib/segments") as typeof import("../../src/lib/segments")

const DAY_MS = 24 * 60 * 60 * 1000
const now = new Date()
const daysFromNow = (days: number) => new Date(now.getTime() + days * DAY_MS)

// Ids deliberately contain uppercase characters: id matching must not rely on lowercasing.
const REFORMER = { id: "ct_Reformer_01", name: "Reformer Flow" }
const MAT = { id: "ct_Mat_02", name: "Mat Pilates" }
const BARRE = { id: "ct_Barre_03", name: "Barre" }

function attendance(...entries: Array<[classType: { id: string; name: string }, startTime: Date]>) {
  return buildAttendedClassTypeSets(
    entries.map(([classType, startTime]) => ({ classTypeId: classType.id, classTypeName: classType.name, startTime })),
    now
  )
}

const reformerOnly = attendance([REFORMER, daysFromNow(-10)], [REFORMER, daysFromNow(-3)])
const reformerAndMat = attendance([REFORMER, daysFromNow(-10)], [MAT, daysFromNow(-2)])
const matOnly = attendance([MAT, daysFromNow(-2)])
const nothing = attendance()

// --- buildAttendedClassTypeSets: only classes that have started count ---
{
  const sets = attendance([REFORMER, daysFromNow(-1)], [MAT, daysFromNow(7)])
  assert.deepEqual([...sets.attendedClassTypeIds], [REFORMER.id], "a future confirmed booking is not attendance (ids)")
  assert.deepEqual([...sets.attendedClassTypeNames], ["reformer flow"], "a future confirmed booking is not attendance (names)")

  const startingNow = attendance([BARRE, now])
  assert.ok(startingNow.attendedClassTypeIds.has(BARRE.id), "a class starting exactly now counts as started")

  const futureOnly = attendance([MAT, daysFromNow(1)])
  assert.equal(futureOnly.attendedClassTypeIds.size, 0, "only-future bookings leave the id set empty")
  assert.equal(futureOnly.attendedClassTypeNames.size, 0, "only-future bookings leave the name set empty")

  const missingStart = buildAttendedClassTypeSets(
    [{ classTypeId: MAT.id, classTypeName: MAT.name, startTime: null }],
    now
  )
  assert.equal(missingStart.attendedClassTypeIds.size, 0, "a booking without a start time cannot prove attendance")

  assert.ok(reformerOnly.attendedClassTypeIds.has(REFORMER.id), "ids are kept raw, not lowercased")
  assert.ok(!reformerOnly.attendedClassTypeIds.has(REFORMER.id.toLowerCase()), "lowercased ids are not added")
}

// --- attended / not_attended / only_attended by id ---
assert.equal(matchesClassTypeCondition(reformerOnly, "attended", REFORMER.id), true, "attended X by id")
assert.equal(matchesClassTypeCondition(matOnly, "attended", REFORMER.id), false, "attended X is false for another type")
assert.equal(matchesClassTypeCondition(nothing, "attended", REFORMER.id), false, "attended X is false with no history")
assert.equal(matchesClassTypeCondition(reformerOnly, "attended", REFORMER.id.toLowerCase()), false, "id matching is case-sensitive")
assert.equal(matchesClassTypeCondition(reformerOnly, "attended", `  ${REFORMER.id}  `), true, "surrounding whitespace is ignored")

assert.equal(matchesClassTypeCondition(matOnly, "not_attended", REFORMER.id), true, "not_attended X by id")
assert.equal(matchesClassTypeCondition(nothing, "not_attended", REFORMER.id), true, "not_attended X is true with no history")
assert.equal(matchesClassTypeCondition(reformerAndMat, "not_attended", REFORMER.id), false, "not_attended X is false once attended")

assert.equal(matchesClassTypeCondition(reformerOnly, "only_attended", REFORMER.id), true, "only_attended X when X is the whole history")
assert.equal(matchesClassTypeCondition(reformerAndMat, "only_attended", REFORMER.id), false, "only_attended X fails when another type was attended")
assert.equal(matchesClassTypeCondition(matOnly, "only_attended", REFORMER.id), false, "only_attended X fails when X was never attended")
assert.equal(matchesClassTypeCondition(nothing, "only_attended", REFORMER.id), false, "only_attended X fails with no history")
assert.equal(
  matchesClassTypeCondition(attendance([REFORMER, daysFromNow(-5)], [MAT, daysFromNow(5)]), "only_attended", REFORMER.id),
  true,
  "a merely-booked future class of another type does not break only_attended"
)

// --- legacy free-text names, case-insensitive exact match ---
assert.equal(matchesClassTypeCondition(reformerOnly, "attended", "REFORMER flow"), true, "legacy name matches case-insensitively")
assert.equal(matchesClassTypeCondition(reformerOnly, "attended", "Reformer"), false, "legacy name must match the whole name")
assert.equal(matchesClassTypeCondition(matOnly, "not_attended", "reformer flow"), true, "legacy name works for not_attended")
assert.equal(matchesClassTypeCondition(reformerAndMat, "not_attended", "Reformer Flow"), false, "legacy not_attended is false once attended")
assert.equal(matchesClassTypeCondition(reformerOnly, "only_attended", "reformer FLOW"), true, "legacy name works for only_attended")
assert.equal(matchesClassTypeCondition(reformerAndMat, "only_attended", "Reformer Flow"), false, "legacy only_attended fails with other types")

// --- __any__ ---
assert.equal(SEGMENT_ANY_CLASS_TYPE_VALUE, "__any__", "the any-class sentinel is stable (the builder UI stores it)")
assert.equal(matchesClassTypeCondition(reformerAndMat, "attended", "__any__"), true, "attended any: has some history")
assert.equal(matchesClassTypeCondition(nothing, "attended", "__any__"), false, "attended any: no history")
assert.equal(matchesClassTypeCondition(nothing, "not_attended", "__any__"), true, "not_attended any: never attended anything")
assert.equal(matchesClassTypeCondition(matOnly, "not_attended", "__any__"), false, "not_attended any: has history")
assert.equal(matchesClassTypeCondition(reformerAndMat, "only_attended", "__any__"), true, "only_attended any behaves like attended any")
assert.equal(matchesClassTypeCondition(nothing, "only_attended", "__any__"), false, "only_attended any: no history")
assert.equal(
  matchesClassTypeCondition(attendance([MAT, daysFromNow(3)]), "not_attended", "__any__"),
  true,
  "someone only booked into a future class has still never attended anything"
)

// --- empty value never matches, unknown operators never match ---
for (const operator of ["attended", "not_attended", "only_attended"]) {
  for (const emptyValue of ["", "   ", null, undefined]) {
    assert.equal(
      matchesClassTypeCondition(nothing, operator, emptyValue),
      false,
      `${operator} with an empty value must not match a client with no history`
    )
    assert.equal(
      matchesClassTypeCondition(reformerAndMat, operator, emptyValue),
      false,
      `${operator} with an empty value must not match a client with history`
    )
  }
}
assert.equal(matchesClassTypeCondition(reformerOnly, "eq", REFORMER.id), false, "unknown operators never match")

// --- coerceSegmentRules keeps valueLabel; describeSegmentCondition prints it ---
{
  const coerced = coerceSegmentRules({
    operator: "AND",
    conditions: [
      { field: "class_type", operator: "attended", value: REFORMER.id, valueLabel: `  ${REFORMER.name}  `, junk: true },
      { field: "class_type", operator: "not_attended", value: MAT.id, valueLabel: "x".repeat(300) },
      { field: "class_type", operator: "attended", value: BARRE.id, valueLabel: 42 },
      { field: "total_bookings", operator: "gte", value: 5 },
    ],
  })
  assert.deepEqual(
    coerced.conditions[0],
    { field: "class_type", operator: "attended", value: REFORMER.id, valueLabel: REFORMER.name },
    "valueLabel is preserved and trimmed; unknown keys are dropped"
  )
  assert.equal(coerced.conditions[1].valueLabel?.length, 120, "valueLabel is capped at 120 characters")
  assert.equal("valueLabel" in coerced.conditions[2], false, "a non-string valueLabel is dropped")
  assert.deepEqual(coerced.conditions[3], { field: "total_bookings", operator: "gte", value: 5 }, "other rules are unchanged")

  const roundTripped = coerceSegmentRules(serializeSegmentRules(coerced))
  assert.deepEqual(roundTripped, coerced, "valueLabel survives serialise -> parse")

  assert.equal(
    describeSegmentCondition(coerced.conditions[0]),
    "Class type has attended Reformer Flow",
    "descriptions show the class type name, not the id"
  )
  assert.equal(
    describeSegmentCondition({ field: "class_type", operator: "only_attended", value: MAT.id, valueLabel: MAT.name }),
    "Class type has only attended Mat Pilates",
    "only_attended has a readable label"
  )
  assert.equal(
    describeSegmentCondition({ field: "class_type", operator: "not_attended", value: "__any__" }),
    "Class type has not attended any class",
    "the any-class sentinel is never shown raw"
  )
  assert.equal(
    describeSegmentCondition({ field: "class_type", operator: "attended", value: "Reformer" }),
    "Class type has attended Reformer",
    "legacy free-text rules still describe themselves by value"
  )
  assert.equal(
    describeSegmentCondition({ field: "total_bookings", operator: "gte", value: 5 }),
    "Total bookings is at least 5",
    "other fields are described as before"
  )
}

// --- stacking through the real evaluation path (in-memory db stub) ---
function booking(id: string, classType: { id: string; name: string }, startTime: Date): FixtureBooking {
  return {
    id,
    createdAt: daysFromNow(-30),
    classSession: {
      startTime,
      locationId: "loc_1",
      location: { name: "Main Studio" },
      classTypeId: classType.id,
      classType: { name: classType.name },
    },
  }
}

function client(id: string, bookings: FixtureBooking[]): FixtureClient {
  return {
    id,
    firstName: id,
    lastName: "Test",
    email: `${id}@example.test`,
    phone: null,
    credits: 0,
    isActive: true,
    createdAt: daysFromNow(-90),
    birthday: null,
    bookings,
    messages: [],
  }
}

async function matchingIds(rules: unknown) {
  const result = await evaluateSegmentRulesForStudio("studio_test", rules)
  return result.clients.map((row) => row.id).sort()
}

async function main() {
  fixtureClients = [
    client("reformer_only", [booking("b1", REFORMER, daysFromNow(-8))]),
    client("reformer_and_mat", [booking("b2", REFORMER, daysFromNow(-8)), booking("b3", MAT, daysFromNow(-4))]),
    client("mat_only", [booking("b4", MAT, daysFromNow(-4))]),
    client("reformer_past_mat_future", [booking("b5", REFORMER, daysFromNow(-8)), booking("b6", MAT, daysFromNow(6))]),
    client("future_only", [booking("b7", REFORMER, daysFromNow(2))]),
    client("no_bookings", []),
  ]

  const attendedReformer = { field: "class_type", operator: "attended", value: REFORMER.id, valueLabel: REFORMER.name }
  const notAttendedMat = { field: "class_type", operator: "not_attended", value: MAT.id, valueLabel: MAT.name }

  assert.deepEqual(
    await matchingIds({ operator: "AND", conditions: [attendedReformer, notAttendedMat] }),
    ["reformer_only", "reformer_past_mat_future"],
    "AND: attended X and not attended Y are evaluated independently per rule"
  )
  assert.deepEqual(
    await matchingIds({ operator: "OR", conditions: [attendedReformer, notAttendedMat] }),
    ["future_only", "no_bookings", "reformer_and_mat", "reformer_only", "reformer_past_mat_future"],
    "OR: either rule is enough"
  )
  assert.deepEqual(
    await matchingIds({ operator: "AND", conditions: [{ field: "class_type", operator: "only_attended", value: REFORMER.id }] }),
    ["reformer_only", "reformer_past_mat_future"],
    "only_attended X through the real path ignores future bookings of other types"
  )
  assert.deepEqual(
    await matchingIds({ operator: "AND", conditions: [{ field: "class_type", operator: "not_attended", value: "__any__" }] }),
    ["future_only", "no_bookings"],
    "not_attended any: clients who have never actually been to a class"
  )
  assert.deepEqual(
    await matchingIds({ operator: "AND", conditions: [{ field: "class_type", operator: "attended", value: "mat PILATES" }] }),
    ["mat_only", "reformer_and_mat"],
    "legacy free-text names keep working through the real path"
  )
  assert.deepEqual(
    await matchingIds({ operator: "AND", conditions: [{ field: "class_type", operator: "not_attended", value: "" }] }),
    [],
    "an empty class type value never widens the audience"
  )

  // Other snapshot fields are untouched by the attendance rule: future bookings still count as bookings.
  assert.deepEqual(
    await matchingIds({ operator: "AND", conditions: [{ field: "total_bookings", operator: "gte", value: 1 }] }),
    ["future_only", "mat_only", "reformer_and_mat", "reformer_only", "reformer_past_mat_future"],
    "total_bookings still counts future confirmed bookings"
  )
  assert.deepEqual(
    await matchingIds({
      operator: "AND",
      conditions: [
        { field: "total_bookings", operator: "gte", value: 2 },
        attendedReformer,
        notAttendedMat,
      ],
    }),
    ["reformer_past_mat_future"],
    "class type rules stack with other fields"
  )

  console.log("Segment class type logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
