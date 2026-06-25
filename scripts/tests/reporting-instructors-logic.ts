import assert from "node:assert/strict"
import {
  buildInstructorRows,
  buildPreviousClassCountByTeacherId,
  nextInstructorReportSort,
  sortInstructorReportRows,
  type InstructorReportSortField,
} from "../../src/lib/reporting/instructors"

const rows = buildInstructorRows({
  classSessions: [
    {
      teacherId: "t1",
      capacity: 10,
      bookings: [
        { status: "COMPLETED", clientId: "c1", paidAmount: 20, payment: { status: "SUCCEEDED" } },
        { status: "CONFIRMED", clientId: "c1", paidAmount: null, payment: null },
        { status: "NO_SHOW", clientId: "c2", paidAmount: 15, payment: { status: "SUCCEEDED" } },
        { status: "CANCELLED", clientId: "c3", paidAmount: 999, payment: { status: "SUCCEEDED" } },
      ],
      classType: { price: 25 },
      teacher: { user: { firstName: "Amelia", lastName: "Wilson" } },
    },
    {
      teacherId: "t2",
      capacity: 8,
      bookings: [{ status: "COMPLETED", clientId: "c4", paidAmount: 30, payment: { status: "SUCCEEDED" } }],
      classType: { price: 30 },
      teacher: { user: { firstName: "Grace", lastName: "Jones" } },
    },
  ],
  studioTeachers: [
    {
      id: "t1",
      isActive: true,
      specialties: ["Reformer"],
      user: { firstName: "Amelia", lastName: "Wilson" },
    },
    {
      id: "t2",
      isActive: true,
      specialties: ["Tower"],
      user: { firstName: "Grace", lastName: "Jones" },
    },
    {
      id: "t3",
      isActive: true,
      specialties: ["Prenatal"],
      user: { firstName: "Hannah", lastName: "Ewing" },
    },
  ],
  previousClassCountByTeacherId: new Map([
    ["t1", 0],
    ["t2", 2],
    ["t3", 0],
  ]),
})

assert.equal(rows.length, 3)
assert.equal(rows[0].id, "t1")
assert.equal(rows[0].classes, 1)
assert.equal(rows[0].avgFill, 30)
assert.equal(rows[0].revenue, 35)
assert.equal(rows[0].retention, 50)
assert.equal(rows[0].trend, "up")
assert.deepEqual(rows[0].specialties, ["Reformer"])

assert.equal(rows[1].id, "t2")
assert.equal(rows[1].trend, "down")
assert.equal(rows[1].revenue, 30)

assert.equal(rows[2].id, "t3")
assert.equal(rows[2].classes, 0)
assert.equal(rows[2].avgFill, 0)
assert.equal(rows[2].trend, "stable")

const previousClassCountByTeacherId = buildPreviousClassCountByTeacherId([
  { teacherId: "t1", _count: { teacherId: 3 } },
  { teacherId: "t2", _count: { teacherId: "invalid" } },
  { teacherId: "t3", _count: null },
])
assert.equal(previousClassCountByTeacherId.get("t1"), 3)
assert.equal(previousClassCountByTeacherId.get("t2"), 0)
assert.equal(previousClassCountByTeacherId.get("t3"), 0)

assert.deepEqual(
  nextInstructorReportSort({ field: "classes", direction: "desc" }, "classes"),
  { field: "classes", direction: "asc" }
)
assert.deepEqual(
  nextInstructorReportSort({ field: "classes", direction: "desc" }, "name"),
  { field: "name", direction: "asc" }
)
assert.deepEqual(
  nextInstructorReportSort({ field: "name", direction: "asc" }, "revenue"),
  { field: "revenue", direction: "desc" }
)

const sortableRows = [
  { ...rows[0], rating: 4.7, classes: 4, students: 8, attendance: 12, avgFill: 75, revenue: 120, retention: 50 },
  { ...rows[1], rating: null, classes: 2, students: 3, attendance: 4, avgFill: 25, revenue: 40, retention: 10 },
  { ...rows[2], rating: 4.9, classes: 3, students: 6, attendance: 7, avgFill: 80, revenue: 90, retention: 60 },
]

const descendingExpected: Record<InstructorReportSortField, string[]> = {
  name: ["t3", "t2", "t1"],
  classes: ["t1", "t3", "t2"],
  students: ["t1", "t3", "t2"],
  attendance: ["t1", "t3", "t2"],
  avgFill: ["t3", "t1", "t2"],
  revenue: ["t1", "t3", "t2"],
  rating: ["t3", "t1", "t2"],
  retention: ["t3", "t1", "t2"],
}

for (const [field, expectedIds] of Object.entries(descendingExpected) as Array<
  [InstructorReportSortField, string[]]
>) {
  assert.deepEqual(
    sortInstructorReportRows(sortableRows, { field, direction: "desc" }).map((row) => row.id),
    expectedIds
  )
}

assert.deepEqual(
  sortInstructorReportRows(sortableRows, { field: "name", direction: "asc" }).map((row) => row.id),
  ["t1", "t2", "t3"]
)
assert.deepEqual(
  sortInstructorReportRows(sortableRows, { field: "rating", direction: "asc" }).map((row) => row.id),
  ["t2", "t1", "t3"]
)

console.log("Reporting instructors logic passed")
