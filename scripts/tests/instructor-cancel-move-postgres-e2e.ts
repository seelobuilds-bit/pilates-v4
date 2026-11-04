import assert from "node:assert/strict"
import { NextRequest } from "next/server"
import { db } from "../../src/lib/db"
import { getClientCreditBalance } from "../../src/lib/location-scoped-credits"
import { applyManualCreditAdjustment, runSerializableManualCreditTransaction } from "../../src/lib/manual-credit-adjustment"
import { signMobileToken } from "../../src/lib/mobile-auth"
import { addStaffClassBooking } from "../../src/lib/staff-class-booking"
import {
  instructorBookingChangesAllowed,
  listStaffMoveTargets,
  moveStaffClassBooking,
} from "../../src/lib/staff-booking-move"
import { cancelStaffClassBooking } from "../../src/lib/staff-booking-cancellation"
import { DELETE as mobileCancelRoute } from "../../src/app/api/mobile/schedule/[sessionId]/bookings/[bookingId]/route"
import { POST as mobileMoveRoute, GET as mobileMoveTargetsRoute } from "../../src/app/api/mobile/schedule/[sessionId]/bookings/[bookingId]/move/route"

// Instructors cancel and move ("rebook") clients. Writes rows, so it only runs against a local
// throwaway database:
//   DATABASE_URL=postgresql://…@127.0.0.1/… DIRECT_URL=… JWT_SECRET=local pnpm test:instructor:cancel-move:postgres
// The point of every check: the client's credit is never lost and never doubled.

const runTag = Date.now().toString(36)
const HOUR = 60 * 60 * 1000
const ACTIVE = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] as const

function requireLocalDatabase() {
  const url = new URL(process.env.DATABASE_URL || "postgresql://missing")
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("Refusing to run: DATABASE_URL must point at a local throwaway database")
  }
}

async function setUp(locationScoped: boolean) {
  const tag = `${runTag}-${locationScoped ? "scoped" : "shared"}`
  const owner = await db.user.create({ data: { email: `owner-${tag}@move.test`, password: "x", firstName: "Owner", lastName: "Move" } })
  const studio = await db.studio.create({
    data: { name: `Move ${tag}`, subdomain: `move-${tag}`, ownerId: owner.id, locationScopedCreditsEnabled: locationScoped, stripeCurrency: "eur" },
  })
  const location = await db.location.create({
    data: { studioId: studio.id, name: "Main", address: "1 Main St", city: "Town", state: "", zipCode: "", timezone: "Europe/Dublin" },
  })
  const otherLocation = await db.location.create({
    data: { studioId: studio.id, name: "Other", address: "2 Side St", city: "Town", state: "", zipCode: "", timezone: "Europe/Dublin" },
  })
  const classType = await db.classType.create({ data: { studioId: studio.id, name: "Reformer", price: 17, capacity: 10 } })
  const makeTeacher = async (name: string) => {
    const user = await db.user.create({
      data: { email: `${name}-${tag}@move.test`, password: "x", firstName: name, lastName: "Teacher", role: "TEACHER" },
    })
    const teacher = await db.teacher.create({ data: { userId: user.id, studioId: studio.id } })
    return { user, teacher }
  }
  const tess = await makeTeacher("tess")
  const otto = await makeTeacher("otto")
  const makeClass = (teacherId: string, inHours: number, capacity = 5, locationId = location.id) =>
    db.classSession.create({
      data: {
        studioId: studio.id,
        classTypeId: classType.id,
        teacherId,
        locationId,
        startTime: new Date(Date.now() + inHours * HOUR),
        endTime: new Date(Date.now() + inHours * HOUR + HOUR),
        capacity,
      },
    })
  const makeClient = async (name: string, credits: number) => {
    const client = await db.client.create({
      data: { studioId: studio.id, email: `${name}-${tag}@move.test`, firstName: name, lastName: "Client" },
    })
    if (credits > 0) {
      await runSerializableManualCreditTransaction((tx) =>
        applyManualCreditAdjustment(tx, {
          studio: { id: studio.id, locationScopedCreditsEnabled: locationScoped },
          clientId: client.id,
          delta: credits,
          operationId: `move-${name}-${tag}`,
          source: "studio_manual_credit_adjustment",
          actor: { userId: owner.id, role: "OWNER" },
          location: locationScoped ? { id: location.id, name: location.name } : null,
        })
      )
    }
    return client
  }
  const balance = (clientId: string, locationId = location.id) =>
    getClientCreditBalance(db, { studio: { locationScopedCreditsEnabled: locationScoped }, studioId: studio.id, clientId, locationId })
  const bookWithCredit = async (clientId: string, classSessionId: string, teacherId: string) => {
    const result = await addStaffClassBooking({
      studioId: studio.id,
      actorUserId: owner.id,
      classSessionId,
      allowedTeacherId: teacherId,
      fixedClientId: clientId,
      body: { mode: "existing_credit" },
      allowedModes: ["existing_credit"],
      source: "teacher_schedule",
    })
    assert.equal(result.kind, "BOOKED", `credit booking made (${result.kind})`)
    return result.kind === "BOOKED" ? result.booking.id : ""
  }
  const activeBookings = (clientId: string) =>
    db.booking.findMany({ where: { clientId, status: { in: [...ACTIVE] } }, select: { id: true, classSessionId: true, status: true } })
  const ledgerTotal = async (clientId: string) =>
    (await db.clientCreditLedger.aggregate({ where: { clientId }, _sum: { delta: true } }))._sum.delta || 0
  const moveInput = (bookingId: string, from: string, to: string, teacherId = tess.teacher.id) => ({
    studioId: studio.id,
    actorUserId: tess.user.id,
    fromClassSessionId: from,
    bookingId,
    toClassSessionId: to,
    allowedTeacherId: teacherId,
    source: "teacher_schedule" as const,
  })
  return { studio, owner, location, otherLocation, tess, otto, makeClass, makeClient, balance, bookWithCredit, activeBookings, ledgerTotal, moveInput }
}

async function main() {
  requireLocalDatabase()
  if (!process.env.JWT_SECRET) throw new Error("Set JWT_SECRET (any throwaway value) so the app logins can be signed")
  delete process.env.RESEND_API_KEY
  delete process.env.STRIPE_SECRET_KEY

  const s = await setUp(false)
  const monday = await s.makeClass(s.tess.teacher.id, 24)
  const tuesday = await s.makeClass(s.tess.teacher.id, 48)
  const wednesday = await s.makeClass(s.tess.teacher.id, 72)
  const fullClass = await s.makeClass(s.tess.teacher.id, 96, 1)
  const ottoClass = await s.makeClass(s.otto.teacher.id, 50)

  // 1. A credit booking moves, and the credit count is exactly what it was.
  const ann = await s.makeClient("ann", 3)
  const annBooking = await s.bookWithCredit(ann.id, monday.id, s.tess.teacher.id)
  assert.equal(await s.balance(ann.id), 2, "booking used one credit")
  const moved = await moveStaffClassBooking(s.moveInput(annBooking, monday.id, tuesday.id))
  assert.equal(moved.kind, "MOVED", JSON.stringify(moved))
  assert.equal(await s.balance(ann.id), 2, "moving never adds or takes a credit")
  assert.equal(await s.ledgerTotal(ann.id), 2, "the ledger agrees with the balance")
  const annActive = await s.activeBookings(ann.id)
  assert.deepEqual(annActive.map((b) => b.classSessionId), [tuesday.id], "booked into Tuesday only")
  const oldBooking = await db.booking.findUniqueOrThrow({ where: { id: annBooking }, select: { status: true, notes: true } })
  assert.equal(oldBooking.status, "CANCELLED")
  assert.match(oldBooking.notes || "", /Moved to Reformer/)

  // 2. Moving the same (already moved) booking again changes nothing.
  const again = await moveStaffClassBooking(s.moveInput(annBooking, monday.id, wednesday.id))
  assert.equal(again.kind, "NOT_MOVABLE")
  assert.equal(await s.balance(ann.id), 2)
  assert.equal((await s.activeBookings(ann.id)).length, 1)

  // 3. Two taps at once: exactly one move happens, the credit is not doubled.
  const ben = await s.makeClient("ben", 1)
  const benBooking = await s.bookWithCredit(ben.id, monday.id, s.tess.teacher.id)
  assert.equal(await s.balance(ben.id), 0)
  const race = await Promise.all([
    moveStaffClassBooking(s.moveInput(benBooking, monday.id, tuesday.id)),
    moveStaffClassBooking(s.moveInput(benBooking, monday.id, wednesday.id)),
  ])
  assert.equal(race.filter((r) => r.kind === "MOVED").length, 1, `one move wins: ${race.map((r) => r.kind).join(", ")}`)
  assert.equal(await s.balance(ben.id), 0, "no credit appears or disappears in a race")
  assert.equal(await s.ledgerTotal(ben.id), 0)
  assert.equal((await s.activeBookings(ben.id)).length, 1, "exactly one place held")

  // 4. A place paid outside the app (a payment, not a credit) is refused before anything changes.
  const cara = await s.makeClient("cara", 2)
  const paid = await addStaffClassBooking({
    studioId: s.studio.id,
    actorUserId: s.owner.id,
    classSessionId: monday.id,
    allowedTeacherId: s.tess.teacher.id,
    fixedClientId: cara.id,
    body: { mode: "existing_external", amount: 17, currency: "eur" },
    allowedModes: ["existing_external"],
    source: "teacher_schedule",
  })
  assert.equal(paid.kind, "BOOKED")
  const paidId = paid.kind === "BOOKED" ? paid.booking.id : ""
  const paidMove = await moveStaffClassBooking(s.moveInput(paidId, monday.id, tuesday.id))
  assert.equal(paidMove.kind, "NOT_MOVABLE")
  assert.match("message" in paidMove ? paidMove.message : "", /paid for by card|paid with a credit/)
  assert.equal(await s.balance(cara.id), 2, "no credit spent on a paid place")
  assert.deepEqual((await s.activeBookings(cara.id)).map((b) => b.classSessionId), [monday.id])

  // 5. A full class or another instructor's class is refused before anything changes.
  const dan = await s.makeClient("dan", 2)
  const filler = await s.makeClient("filler", 1)
  await s.bookWithCredit(filler.id, fullClass.id, s.tess.teacher.id)
  const danBooking = await s.bookWithCredit(dan.id, monday.id, s.tess.teacher.id)
  const toFull = await moveStaffClassBooking(s.moveInput(danBooking, monday.id, fullClass.id))
  assert.equal(toFull.kind, "TARGET_UNAVAILABLE")
  const toOtto = await moveStaffClassBooking(s.moveInput(danBooking, monday.id, ottoClass.id))
  assert.equal(toOtto.kind, "TARGET_NOT_FOUND", "a teacher can only move into their own classes")
  const ottoMovingTess = await moveStaffClassBooking(s.moveInput(danBooking, monday.id, ottoClass.id, s.otto.teacher.id))
  assert.equal(ottoMovingTess.kind, "BOOKING_NOT_FOUND", "a teacher can't move someone out of another teacher's class")
  assert.equal(await s.balance(dan.id), 1)
  assert.deepEqual((await s.activeBookings(dan.id)).map((b) => b.classSessionId), [monday.id])

  // 6. The list of classes to move to: own, upcoming, with space, not the current one.
  const targets = await listStaffMoveTargets({
    studioId: s.studio.id,
    fromClassSessionId: monday.id,
    bookingId: danBooking,
    allowedTeacherId: s.tess.teacher.id,
  })
  assert.equal(targets.blocker, null)
  const targetIds = targets.targets.map((t) => t.id)
  assert.ok(targetIds.includes(tuesday.id) && targetIds.includes(wednesday.id))
  assert.ok(!targetIds.includes(monday.id) && !targetIds.includes(fullClass.id) && !targetIds.includes(ottoClass.id))

  // 7. If the new class refuses after the credit came back, the client goes straight back in.
  let addCalls = 0
  const putBack = await moveStaffClassBooking(s.moveInput(danBooking, monday.id, tuesday.id), {
    cancel: cancelStaffClassBooking,
    add: async (input) => {
      addCalls += 1
      if (addCalls === 1) return { kind: "FULL" as const }
      return addStaffClassBooking(input)
    },
  })
  assert.equal(putBack.kind, "PUT_BACK", JSON.stringify(putBack))
  assert.equal(await s.balance(dan.id), 1, "same credits after being put back")
  assert.equal(await s.ledgerTotal(dan.id), 1)
  assert.deepEqual((await s.activeBookings(dan.id)).map((b) => b.classSessionId), [monday.id], "back in Monday")

  // 8. If neither class can be booked, the credit stays on the account (never lost).
  const danNow = (await s.activeBookings(dan.id))[0].id
  const kept = await moveStaffClassBooking(s.moveInput(danNow, monday.id, tuesday.id), {
    cancel: cancelStaffClassBooking,
    add: async () => ({ kind: "FULL" as const }),
  })
  assert.equal(kept.kind, "CANCELLED_CREDIT_KEPT")
  assert.equal(await s.balance(dan.id), 2, "the credit is back on Dan's account")
  assert.equal(await s.ledgerTotal(dan.id), 2)
  assert.equal((await s.activeBookings(dan.id)).length, 0)

  // 9. Location credits: a move to another location is refused when credits belong to one location.
  const scoped = await setUp(true)
  const here = await scoped.makeClass(scoped.tess.teacher.id, 24)
  const there = await scoped.makeClass(scoped.tess.teacher.id, 48, 5, scoped.otherLocation.id)
  const hereLater = await scoped.makeClass(scoped.tess.teacher.id, 72)
  const eve = await scoped.makeClient("eve", 2)
  const eveBooking = await scoped.bookWithCredit(eve.id, here.id, scoped.tess.teacher.id)
  const crossLocation = await moveStaffClassBooking(scoped.moveInput(eveBooking, here.id, there.id))
  assert.equal(crossLocation.kind, "TARGET_UNAVAILABLE")
  const sameLocation = await moveStaffClassBooking(scoped.moveInput(eveBooking, here.id, hereLater.id))
  assert.equal(sameLocation.kind, "MOVED")
  assert.equal(await scoped.balance(eve.id), 1)

  // 10. The apps: cancel and move through the real mobile routes with a teacher's login.
  const teacherToken = signMobileToken({
    sub: s.tess.user.id,
    actorType: "USER",
    role: "TEACHER",
    studioId: s.studio.id,
    studioSubdomain: s.studio.subdomain,
    email: s.tess.user.email,
    firstName: "tess",
    lastName: "Teacher",
    teacherId: s.tess.teacher.id,
  })
  assert.ok(teacherToken)
  const headers = { authorization: `Bearer ${teacherToken}`, "content-type": "application/json" }
  const fay = await s.makeClient("fay", 2)
  const fayBooking = await s.bookWithCredit(fay.id, monday.id, s.tess.teacher.id)
  const targetsResponse = await mobileMoveTargetsRoute(
    new NextRequest(`http://localhost/api/mobile/schedule/${monday.id}/bookings/${fayBooking}/move`, { headers }),
    { params: Promise.resolve({ sessionId: monday.id, bookingId: fayBooking }) }
  )
  assert.equal(targetsResponse.status, 200)
  const moveResponse = await mobileMoveRoute(
    new NextRequest(`http://localhost/api/mobile/schedule/${monday.id}/bookings/${fayBooking}/move`, {
      method: "POST",
      headers,
      body: JSON.stringify({ toClassSessionId: wednesday.id }),
    }),
    { params: Promise.resolve({ sessionId: monday.id, bookingId: fayBooking }) }
  )
  const moveBody = await moveResponse.json()
  assert.equal(moveResponse.status, 200, JSON.stringify(moveBody))
  assert.equal(await s.balance(fay.id), 1)
  const cancelResponse = await mobileCancelRoute(
    new NextRequest(`http://localhost/api/mobile/schedule/${wednesday.id}/bookings/${moveBody.toBookingId}`, { method: "DELETE", headers }),
    { params: Promise.resolve({ sessionId: wednesday.id, bookingId: moveBody.toBookingId }) }
  )
  const cancelBody = await cancelResponse.json()
  assert.equal(cancelResponse.status, 200, JSON.stringify(cancelBody))
  assert.equal(cancelBody.restoredCredit, true)
  assert.equal(await s.balance(fay.id), 2, "cancelling gives the credit back")
  const cancelAgain = await mobileCancelRoute(
    new NextRequest(`http://localhost/api/mobile/schedule/${wednesday.id}/bookings/${moveBody.toBookingId}`, { method: "DELETE", headers }),
    { params: Promise.resolve({ sessionId: wednesday.id, bookingId: moveBody.toBookingId }) }
  )
  assert.equal(cancelAgain.status, 200)
  assert.equal(await s.balance(fay.id), 2, "cancelling twice does not give a second credit")

  // 11. The switch: on by default; off stops instructors (website and apps) but not the owner.
  assert.equal(await instructorBookingChangesAllowed(s.studio.id), true, "on by default")
  await db.studioFeatureSetting.create({
    data: { studioId: s.studio.id, key: "timetable.instructorBookingChanges", value: false, updatedById: s.owner.id },
  })
  assert.equal(await instructorBookingChangesAllowed(s.studio.id), false)
  const gay = await s.makeClient("gay", 1)
  const gayBooking = await s.bookWithCredit(gay.id, monday.id, s.tess.teacher.id)
  const blocked = await mobileCancelRoute(
    new NextRequest(`http://localhost/api/mobile/schedule/${monday.id}/bookings/${gayBooking}`, { method: "DELETE", headers }),
    { params: Promise.resolve({ sessionId: monday.id, bookingId: gayBooking }) }
  )
  assert.equal(blocked.status, 403)
  const ownerToken = signMobileToken({
    sub: s.owner.id,
    actorType: "USER",
    role: "OWNER",
    studioId: s.studio.id,
    studioSubdomain: s.studio.subdomain,
    email: s.owner.email,
    firstName: "Owner",
    lastName: "Move",
  })
  const ownerCancel = await mobileCancelRoute(
    new NextRequest(`http://localhost/api/mobile/schedule/${monday.id}/bookings/${gayBooking}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${ownerToken}` },
    }),
    { params: Promise.resolve({ sessionId: monday.id, bookingId: gayBooking }) }
  )
  assert.equal(ownerCancel.status, 200)
  assert.equal(await s.balance(gay.id), 1)

  console.log("instructor cancel and move (postgres): ok")
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
