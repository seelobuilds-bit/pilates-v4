import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { NextRequest } from "next/server"
import { db } from "../../src/lib/db"
import { createClientToken } from "../../src/lib/client-auth"
import { parseStudioBookingFlowConfig } from "../../src/lib/booking-flow-config"
import { formatPublicAvailability } from "../../src/lib/public-booking-availability"
import { getClientCreditBalance } from "../../src/lib/location-scoped-credits"
import { applyManualCreditAdjustment, runSerializableManualCreditTransaction } from "../../src/lib/manual-credit-adjustment"
import { POST as bookRoute } from "../../src/app/api/booking/[subdomain]/book/route"
import { DELETE as cancelRoute } from "../../src/app/api/booking/[subdomain]/my-bookings/[bookingId]/route"
import { GET as slotsRoute } from "../../src/app/api/booking/[subdomain]/slots/route"

// RRF-050 end to end: each studio's agreed rules through the real booking and cancellation
// routes, with the credit ledger checked just before and just after the cut-off, and a
// booking with more than one place. Writes rows, so it only runs against a local database:
//   DATABASE_URL=postgresql://…@localhost/… JWT_SECRET=… pnpm test:studio-rules:postgres
// The same rules are checked without a database in studio-agreed-rules-logic.ts (in CI).

const PROFILES = [
  { key: "reformed", display: "exact", threshold: 2, hours: 15, locationScoped: true, timezone: "Europe/London", currency: "gbp" },
  { key: "riverflow", display: "low_only", threshold: 2, hours: 12, locationScoped: false, timezone: "Europe/Dublin", currency: "eur" },
] as const

const runTag = Date.now().toString(36)
const HOUR = 60 * 60 * 1000
const MINUTE = 60 * 1000

type Profile = (typeof PROFILES)[number]

async function setUpStudio(profile: Profile) {
  const owner = await db.user.create({
    data: { email: `owner-${profile.key}-${runTag}@rules.test`, password: "x", firstName: "Owner", lastName: profile.key },
  })
  const studio = await db.studio.create({
    data: {
      name: `Rules ${profile.key}`,
      subdomain: `rules-${profile.key}-${runTag}`,
      ownerId: owner.id,
      nonRefundableCancellationHours: profile.hours,
      locationScopedCreditsEnabled: profile.locationScoped,
      timezone: profile.timezone,
      stripeCurrency: profile.currency,
      appConfig: {
        create: {
          bookingFlowConfig: {
            normal: {
              enabledModes: ["single"],
              defaultMode: "single",
              publicAvailabilityDisplay: profile.display,
              lowAvailabilityThreshold: profile.threshold,
            },
          },
        },
      },
    },
    select: { id: true, subdomain: true, locationScopedCreditsEnabled: true, appConfig: { select: { bookingFlowConfig: true } } },
  })
  const location = await db.location.create({
    data: { studioId: studio.id, name: `${profile.key} studio`, address: "1 Main St", city: "Town", state: "", zipCode: "", timezone: profile.timezone },
  })
  const classType = await db.classType.create({ data: { studioId: studio.id, name: "Reformer", price: 17, capacity: 10 } })
  const teacherUser = await db.user.create({
    data: { email: `teacher-${profile.key}-${runTag}@rules.test`, password: "x", firstName: "Tess", lastName: "Teacher", role: "TEACHER" },
  })
  const teacher = await db.teacher.create({ data: { userId: teacherUser.id, studioId: studio.id } })
  const makeClass = (startsInMs: number, capacity: number) =>
    db.classSession.create({
      data: {
        studioId: studio.id,
        classTypeId: classType.id,
        teacherId: teacher.id,
        locationId: location.id,
        startTime: new Date(Date.now() + startsInMs),
        endTime: new Date(Date.now() + startsInMs + 50 * MINUTE),
        capacity,
        timezone: profile.timezone,
      },
    })
  const makeClient = async (name: string, credits: number) => {
    const client = await db.client.create({
      data: { studioId: studio.id, email: `${name}-${profile.key}-${runTag}@rules.test`, firstName: name, lastName: "Customer" },
    })
    await runSerializableManualCreditTransaction((tx) =>
      applyManualCreditAdjustment(tx, {
        studio: { id: studio.id, locationScopedCreditsEnabled: studio.locationScopedCreditsEnabled },
        clientId: client.id,
        delta: credits,
        operationId: `rules-${name}-${runTag}`,
        source: "studio_manual_credit_adjustment",
        actor: { userId: owner.id, role: "OWNER" },
        location: profile.locationScoped ? { id: location.id, name: location.name } : null,
      })
    )
    const token = createClientToken({ clientId: client.id, studioId: studio.id, email: client.email })
    assert.ok(token, "JWT_SECRET must be set")
    return { client, token: token! }
  }
  const flow = parseStudioBookingFlowConfig(studio.appConfig?.bookingFlowConfig).normal
  return { studio, location, makeClass, makeClient, flow }
}

type Setup = Awaited<ReturnType<typeof setUpStudio>>

async function book(setup: Setup, token: string, classSessionId: string, quantity = 1) {
  const request = new NextRequest(`http://localhost/api/booking/${setup.studio.subdomain}/book`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ classSessionId, bookingType: "single", useCredit: true, quantity }),
  })
  const response = await bookRoute(request, { params: Promise.resolve({ subdomain: setup.studio.subdomain }) })
  return { status: response.status, body: await response.json() }
}

async function cancel(setup: Setup, token: string, bookingId: string) {
  const request = new NextRequest(`http://localhost/api/booking/${setup.studio.subdomain}/my-bookings/${bookingId}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}` },
  })
  const response = await cancelRoute(request, { params: Promise.resolve({ subdomain: setup.studio.subdomain, bookingId }) })
  return { status: response.status, body: await response.json() }
}

async function availability(setup: Setup, token: string, classSessionId: string) {
  const request = new NextRequest(`http://localhost/api/booking/${setup.studio.subdomain}/slots?classSessionId=${classSessionId}`, {
    headers: { authorization: `Bearer ${token}` },
  })
  const response = await slotsRoute(request, { params: Promise.resolve({ subdomain: setup.studio.subdomain }) })
  const [slot] = (await response.json()) as Array<{ spotsLeft: number; capacity: number; isFull: boolean }>
  return formatPublicAvailability({
    isFull: slot.isFull,
    spotsLeft: slot.spotsLeft,
    capacity: slot.capacity,
    display: setup.flow.publicAvailabilityDisplay,
    lowAvailabilityThreshold: setup.flow.lowAvailabilityThreshold,
  })
}

async function balance(setup: Setup, clientId: string) {
  return getClientCreditBalance(db, {
    studio: { locationScopedCreditsEnabled: setup.studio.locationScopedCreditsEnabled },
    studioId: setup.studio.id,
    clientId,
    locationId: setup.location.id,
  })
}

async function bookingIdsFor(clientId: string, classSessionId: string) {
  const bookings = await db.booking.findMany({
    where: { clientId, classSessionId, status: "CONFIRMED" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  })
  return bookings.map((booking) => booking.id)
}

async function ledgerFor(bookingId: string) {
  return db.clientCreditLedger.findMany({
    where: { bookingId },
    orderBy: { createdAt: "asc" },
    select: { delta: true, reason: true },
  })
}

async function checkStudio(profile: Profile) {
  const setup = await setUpStudio(profile)
  const label = `${profile.key} (${profile.hours}h)`

  // --- Cancelling one minute inside the free window: the credit comes back.
  const inTimeClass = await setup.makeClass(profile.hours * HOUR + 5 * MINUTE, 10)
  const ann = await setup.makeClient("ann", 10)
  assert.equal(await balance(setup, ann.client.id), 10)
  const bookedInTime = await book(setup, ann.token, inTimeClass.id)
  assert.equal(bookedInTime.status, 200, `${label}: book with a credit: ${JSON.stringify(bookedInTime.body)}`)
  assert.equal(await balance(setup, ann.client.id), 9)
  const [inTimeBooking] = await bookingIdsFor(ann.client.id, inTimeClass.id)
  const cancelledInTime = await cancel(setup, ann.token, inTimeBooking)
  assert.equal(cancelledInTime.status, 200, `${label}: cancel in time: ${JSON.stringify(cancelledInTime.body)}`)
  assert.equal(cancelledInTime.body.cancellationPolicy?.type ?? cancelledInTime.body.cancellationType ?? "FREE", "FREE")
  assert.equal(await balance(setup, ann.client.id), 10, `${label}: cancelled 5 minutes before the cut-off, the credit is back`)
  assert.deepEqual(
    (await ledgerFor(inTimeBooking)).map((row) => row.delta),
    [-1, 1],
    `${label}: the ledger shows the credit used and returned`
  )

  // --- Cancelling one minute after the cut-off: the credit is used.
  const lateClass = await setup.makeClass(profile.hours * HOUR - 5 * MINUTE, 10)
  const bookedLate = await book(setup, ann.token, lateClass.id)
  assert.equal(bookedLate.status, 200, `${label}: book a class inside the cut-off: ${JSON.stringify(bookedLate.body)}`)
  assert.equal(await balance(setup, ann.client.id), 9)
  const [lateBooking] = await bookingIdsFor(ann.client.id, lateClass.id)
  const cancelledLate = await cancel(setup, ann.token, lateBooking)
  assert.equal(cancelledLate.status, 200, `${label}: a late cancel still cancels: ${JSON.stringify(cancelledLate.body)}`)
  assert.equal(await balance(setup, ann.client.id), 9, `${label}: cancelled 5 minutes after the cut-off, the credit is used`)
  const lateLedger = await ledgerFor(lateBooking)
  assert.equal(lateLedger.filter((row) => row.delta > 0).length, 0, `${label}: no credit returned after the cut-off`)
  assert.equal((await db.booking.findUnique({ where: { id: lateBooking }, select: { status: true } }))?.status, "CANCELLED")

  // --- A booking with three places in a class of four.
  const groupClass = await setup.makeClass(profile.hours * HOUR + 3 * HOUR, 4)
  assert.equal(await availability(setup, ann.token, groupClass.id), profile.display === "exact" ? "4/4 spots left" : "Available")
  const bookedThree = await book(setup, ann.token, groupClass.id, 3)
  assert.equal(bookedThree.status, 200, `${label}: book 3 places: ${JSON.stringify(bookedThree.body)}`)
  const threeBookings = await bookingIdsFor(ann.client.id, groupClass.id)
  assert.equal(threeBookings.length, 3, `${label}: each place is its own booking`)
  assert.equal(await balance(setup, ann.client.id), 6, `${label}: 3 places take 3 credits`)
  assert.equal(await availability(setup, ann.token, groupClass.id), profile.display === "exact" ? "1/4 spots left" : "1 spot remaining")

  const bob = await setup.makeClient("bob", 5)
  const tooMany = await book(setup, bob.token, groupClass.id, 2)
  assert.notEqual(tooMany.status, 200, `${label}: 2 places when 1 is left is refused`)
  assert.equal(await balance(setup, bob.client.id), 5, `${label}: a refused booking takes no credit`)
  const lastPlace = await book(setup, bob.token, groupClass.id, 1)
  assert.equal(lastPlace.status, 200, `${label}: the last place: ${JSON.stringify(lastPlace.body)}`)
  assert.equal(await availability(setup, ann.token, groupClass.id), "Class full")

  // Cancelling one of the three places in time returns one credit and frees one place.
  const cancelledOne = await cancel(setup, ann.token, threeBookings[1])
  assert.equal(cancelledOne.status, 200, `${label}: cancel one of three places: ${JSON.stringify(cancelledOne.body)}`)
  assert.equal(await balance(setup, ann.client.id), 7, `${label}: one place cancelled, one credit back`)
  assert.equal((await bookingIdsFor(ann.client.id, groupClass.id)).length, 2, `${label}: the other two places stay booked`)
  assert.equal(await availability(setup, ann.token, groupClass.id), profile.display === "exact" ? "1/4 spots left" : "1 spot remaining")

  console.log(`PASS ${label}: in-time and late cancellations, 3-place booking, places shown as ${profile.display}`)
}

async function main() {
  const url = new URL(process.env.DATABASE_URL || "postgresql://missing")
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("Refusing to run: DATABASE_URL must point at a local throwaway database")
  }
  if (!process.env.JWT_SECRET) throw new Error("Set JWT_SECRET (any throwaway value)")
  if (process.env.RESEND_API_KEY || process.env.STRIPE_SECRET_KEY) {
    throw new Error("Refusing to run with RESEND_API_KEY or STRIPE_SECRET_KEY set: nothing here may reach real customers")
  }
  for (const profile of PROFILES) await checkStudio(profile)
  console.log(`Studio agreed rules end-to-end passed (run ${runTag}, ${randomUUID().slice(0, 8)})`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
