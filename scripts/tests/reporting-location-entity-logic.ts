import assert from "node:assert/strict"
import { buildLocationEntityStats } from "../../src/lib/reporting/location-entity"

const classSessions = [
  {
    startTime: new Date("2026-03-01T09:00:00.000Z"),
    teacher: { user: { firstName: "Ada", lastName: "Bell" } },
  },
  {
    startTime: new Date("2026-03-02T09:00:00.000Z"),
    teacher: { user: { firstName: "Leo", lastName: "Hart" } },
  },
]

const bookings = [
  {
    clientId: "c1",
    status: "COMPLETED",
    paidAmount: null,
    payment: null,
    createdAt: new Date("2026-03-01T12:00:00.000Z"),
    client: { firstName: "Mia", lastName: "Lopez", isActive: true },
    classSession: {
      startTime: new Date("2026-03-01T09:00:00.000Z"),
      classType: { name: "Reformer", price: 40 },
    },
  },
  {
    clientId: "c2",
    status: "CONFIRMED",
    paidAmount: 35,
    createdAt: new Date("2026-03-02T12:00:00.000Z"),
    client: { firstName: "Nia", lastName: "Stone", isActive: false },
    classSession: {
      startTime: new Date("2026-03-02T09:00:00.000Z"),
      classType: { name: "Mat", price: 30 },
    },
    payment: { status: "SUCCEEDED", currency: "gbp" },
  },
  {
    clientId: "c3",
    status: "CANCELLED",
    paidAmount: null,
    payment: null,
    createdAt: new Date("2026-03-03T12:00:00.000Z"),
    client: { firstName: "Ola", lastName: "Price", isActive: true },
    classSession: {
      startTime: new Date("2026-03-03T09:00:00.000Z"),
      classType: { name: "Mat", price: 30 },
    },
  },
]

const stats = buildLocationEntityStats({
  classSessions,
  bookings,
  standalonePayments: [
    {
      id: "p1",
      amount: 12000,
      currency: "gbp",
      status: "SUCCEEDED",
      refundedAmount: null,
      description: "LegitFit Package: 5 Credits (Northern Ireland)",
      createdAt: new Date("2026-03-04T12:00:00.000Z"),
    },
  ],
  endDate: new Date("2026-03-15T00:00:00.000Z"),
  displayCurrency: "gbp",
})

assert.equal(stats.totalBookings, 2)
assert.equal(stats.currency, "gbp")
assert.equal(stats.totalRevenue, 155)
assert.equal(stats.activeClients, 1)
assert.equal(stats.avgClassSize, 1)
assert.equal(stats.topClasses[0]?.name, "Reformer")
assert.equal(stats.topTeachers.length, 2)
assert.equal(stats.monthlyRevenue.length, 6)
assert.equal(stats.recentBookings.length, 2)

console.log("Reporting location entity logic passed")
