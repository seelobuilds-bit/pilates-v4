import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { PrismaClient } from "@prisma/client"
import {
  CLASS_CANCELLED_BY_STUDIO_MARKER,
  NOT_CANCELLED_BY_STUDIO,
  PLACE_HOLDING_BOOKING_STATUSES,
  bookingHoldsPlace,
  isCancelledByStudio,
  placesLeft,
} from "../../src/lib/class-capacity"
import { lockClassSession } from "../../src/lib/db-locks"
import { getClassAvailabilityWithWaitlist } from "../../src/lib/waitlist"

// 28 Aug 2026: a 6-place class took a 7th booking. The "is it full?" check at payment
// counted only PENDING and CONFIRMED bookings, so people already ticked as attended or
// no-show stopped taking a place. Every check now counts every booking except cancelled
// ones, and runs after the class lock in the same transaction as the insert.

const CLASS_ID = "session_capacity_test"

function read(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

type FakeBooking = { id: string; classSessionId: string; status: string }

// A tiny stand-in for the database: one class, its bookings, and a row lock that
// behaves like SELECT ... FOR UPDATE (the next holder waits for the current one).
function createFakeStudio(capacity: number, statuses: string[]) {
  const bookings: FakeBooking[] = statuses.map((status, index) => ({ id: `b${index}`, classSessionId: CLASS_ID, status }))
  let lockChain: Promise<void> = Promise.resolve()
  const tx = {
    classSession: {
      findUnique: async ({ where }: { where: { id: string } }) => (where.id === CLASS_ID ? { id: CLASS_ID, capacity } : null),
    },
    booking: {
      count: async ({ where }: { where: { classSessionId: string; status: { in: string[] } } }) =>
        bookings.filter((booking) => booking.classSessionId === where.classSessionId && where.status.in.includes(booking.status)).length,
    },
  }
  async function withClassLock<T>(work: () => Promise<T>) {
    const previous = lockChain
    let release!: () => void
    lockChain = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous
    try {
      return await work()
    } finally {
      release()
    }
  }
  return { bookings, tx, withClassLock }
}

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, Math.random() * 5))

async function tryToBook(studio: ReturnType<typeof createFakeStudio>, clientId: string, useLock: boolean) {
  const attempt = async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const availability = await getClassAvailabilityWithWaitlist(studio.tx as any, CLASS_ID)
    await pause() // the gap between counting and inserting, where a race happens
    if (!availability || availability.spotsLeft < 1) return false
    studio.bookings.push({ id: `new_${clientId}`, classSessionId: CLASS_ID, status: "CONFIRMED" })
    return true
  }
  return useLock ? studio.withClassLock(attempt) : attempt()
}

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return listSourceFiles(path)
    return /\.(ts|tsx)$/.test(name) ? [path] : []
  })
}

async function runRealDatabaseRace() {
  const url = process.env.CAPACITY_RACE_DATABASE_URL
  if (!url) {
    console.log("class capacity: real-database race skipped (set CAPACITY_RACE_DATABASE_URL to a throwaway local database)")
    return
  }
  const host = new URL(url).hostname
  assert.ok(host === "localhost" || host === "127.0.0.1", "the real-database race only runs against a local throwaway database")
  const prisma = new PrismaClient({ datasources: { db: { url } } })
  const createdIds: string[] = []
  let restore: (() => Promise<unknown>) | null = null
  try {
    const target = await prisma.classSession.findFirst({
      where: {
        startTime: { gt: new Date(Date.now() + 24 * 60 * 60 * 1000) },
        capacity: { gte: 2 },
        bookings: { some: { status: "CONFIRMED" } },
      },
      include: { bookings: { where: { status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } }, select: { id: true, clientId: true, status: true } } },
      orderBy: { startTime: "asc" },
    })
    assert.ok(target, "the local database needs a future class with a booking (run pnpm seed:demo:studio)")
    const bookedClientIds = new Set(target.bookings.map((booking) => booking.clientId))
    const clients = (await prisma.client.findMany({ where: { studioId: target.studioId }, select: { id: true }, take: 60 }))
      .filter((client) => !bookedClientIds.has(client.id))
      .slice(0, 10)
    assert.equal(clients.length, 10, "the local database needs 10 more clients in that studio")

    // One of the people already booked is ticked as attended early, and exactly one place is left.
    const earlyCheckIn = target.bookings.find((booking) => booking.status === "CONFIRMED")!
    const originalCapacity = target.capacity
    await prisma.booking.update({ where: { id: earlyCheckIn.id }, data: { status: "COMPLETED" } })
    await prisma.classSession.update({ where: { id: target.id }, data: { capacity: target.bookings.length + 1 } })
    restore = () =>
      prisma.$transaction([
        prisma.booking.deleteMany({ where: { id: { in: createdIds } } }),
        prisma.booking.update({ where: { id: earlyCheckIn.id }, data: { status: earlyCheckIn.status } }),
        prisma.classSession.update({ where: { id: target.id }, data: { capacity: originalCapacity } }),
      ])

    const results = await Promise.all(
      clients.map((client) =>
        prisma.$transaction(async (tx) => {
          await lockClassSession(tx, target.id)
          const availability = await getClassAvailabilityWithWaitlist(tx, target.id)
          if (!availability || availability.spotsLeft < 1) return null
          const booking = await tx.booking.create({
            data: { studioId: target.studioId, clientId: client.id, classSessionId: target.id, status: "CONFIRMED" },
            select: { id: true },
          })
          createdIds.push(booking.id)
          return booking.id
        })
      )
    )
    assert.equal(results.filter(Boolean).length, 1, "10 people at once for the last place: exactly one gets it")
    const placesTaken = await prisma.booking.count({
      where: { classSessionId: target.id, status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } },
    })
    assert.equal(placesTaken, target.bookings.length + 1, "the class is exactly full, never over")
    console.log("class capacity: real-database race ok (1 of 10 got the last place)")
  } finally {
    if (restore) await restore()
    await prisma.$disconnect()
  }
}

async function run() {
  // --- Who takes a place ----------------------------------------------------------------
  assert.deepEqual([...PLACE_HOLDING_BOOKING_STATUSES].sort(), ["COMPLETED", "CONFIRMED", "NO_SHOW", "PENDING"])
  assert.equal(bookingHoldsPlace("COMPLETED"), true, "someone ticked as attended early still has their place")
  assert.equal(bookingHoldsPlace("NO_SHOW"), true)
  assert.equal(bookingHoldsPlace("CANCELLED"), false, "only a cancelled booking frees a place")
  assert.equal(placesLeft(6, 7), 0)
  assert.equal(placesLeft(6, 4), 2)

  // --- The 28 Aug class: 6 places, some already ticked attended or no-show ----------------
  const augustClass = createFakeStudio(6, ["CONFIRMED", "CONFIRMED", "CONFIRMED", "CONFIRMED", "COMPLETED", "NO_SHOW"])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const availability = await getClassAvailabilityWithWaitlist(augustClass.tx as any, CLASS_ID)
  assert.equal(availability?.spotsLeft, 0, "a class whose 6 places include attended and no-show people is full")
  assert.equal(availability?.isFull, true)
  const augustAttempts = await Promise.all(
    Array.from({ length: 10 }, (_, index) => tryToBook(augustClass, `client_${index}`, true))
  )
  assert.equal(augustAttempts.filter(Boolean).length, 0, "nobody gets into a full class")

  // --- Ten people, one place left --------------------------------------------------------
  const lastPlace = createFakeStudio(6, ["CONFIRMED", "PENDING", "COMPLETED", "CONFIRMED", "NO_SHOW"])
  const lastPlaceAttempts = await Promise.all(
    Array.from({ length: 10 }, (_, index) => tryToBook(lastPlace, `client_${index}`, true))
  )
  assert.equal(lastPlaceAttempts.filter(Boolean).length, 1, "with the class lock, exactly one person gets the last place")
  assert.equal(lastPlace.bookings.filter((booking) => bookingHoldsPlace(booking.status)).length, 6)

  // Without the lock the same race overbooks: this is what the lock is for.
  const unlocked = createFakeStudio(6, ["CONFIRMED", "PENDING", "COMPLETED", "CONFIRMED", "NO_SHOW"])
  const unlockedAttempts = await Promise.all(
    Array.from({ length: 10 }, (_, index) => tryToBook(unlocked, `client_${index}`, false))
  )
  assert.ok(unlockedAttempts.filter(Boolean).length > 1, "the race test would notice a missing lock")

  // --- Every booking route counts the same way, after taking the class lock ----------------
  const waitlist = read("src/lib/waitlist.ts")
  assert.match(waitlist, /status: \{ in: \[\.\.\.PLACE_HOLDING_BOOKING_STATUSES\] \}/)
  const webhook = read("src/app/api/webhooks/stripe/route.ts")
  assert.equal((webhook.match(/status: \{ in: \[\.\.\.PLACE_HOLDING_BOOKING_STATUSES\] \}/g) || []).length, 3)
  assert.match(webhook, /select: \{ capacity: true \},[\s\S]{0,200}activeBookingsCount >= lockedSession\.capacity/)
  const mobileBook = read("src/app/api/mobile/schedule/book/route.ts")
  assert.equal((mobileBook.match(/activeBookingCount >= lockedSession\.capacity/g) || []).length, 2)
  assert.match(read("src/app/api/mobile/schedule/confirm-payment/route.ts"), /status: \{ in: \[\.\.\.PLACE_HOLDING_BOOKING_STATUSES\] \}/)
  const staff = read("src/lib/staff-class-booking.ts")
  assert.match(staff, /OCCUPIED_BOOKING_STATUSES: BookingStatus\[\] = \["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"\]/)
  assert.match(staff, /await lockClassSession\(tx, classSession\.id\)[\s\S]{0,600}activeBookings \+ seatQuantity > lockedSession\.capacity/)
  assert.match(staff, /status: "PENDING" \},\s*data: \{ status: "CONFIRMED" \}/, "a card payment only confirms places still held for it")
  const classRoute = read("src/app/api/studio/schedule/[classId]/route.ts")
  assert.match(classRoute, /await lockClassSession\(tx, classId\)[\s\S]{0,400}capacity < placesTaken/, "lowering a class size recounts under the lock")
  assert.match(read("src/app/api/booking/[subdomain]/slots/route.ts"), /PLACE_HOLDING_BOOKING_STATUSES/, "the booking page shows full when staff screens do")
  assert.match(read("src/lib/booking-payment-settlement.ts"), /await lockClassSession\(tx, classSessionId\)[\s\S]*getClassAvailabilityWithWaitlist\(tx, classSessionId/)

  // Nothing compares a count of only booked-and-pending people with a class size any more.
  const offenders: string[] = []
  for (const file of [...listSourceFiles("src/app/api"), ...listSourceFiles("src/lib")]) {
    const source = readFileSync(file, "utf8")
    let index = source.indexOf("booking.count(")
    while (index !== -1) {
      const call = source.slice(index, index + 260)
      const after = source.slice(index, index + 700)
      const countsActiveOnly = /\["(CONFIRMED|PENDING)", "(CONFIRMED|PENDING)"\]/.test(call) && !/COMPLETED/.test(call)
      if (countsActiveOnly && /capacity/.test(after)) offenders.push(`${file}:${source.slice(0, index).split("\n").length}`)
      index = source.indexOf("booking.count(", index + 1)
    }
  }
  assert.deepEqual(offenders, [], "count every place-holding booking before comparing with the class size")

  // --- Classes the studio cancelled are hidden from customers ------------------------------
  // A cancelled class that had any booking stays in the history with 0 places. It must not
  // look "full" on the booking page or in the app, and nobody can join its waitlist.
  assert.equal(CLASS_CANCELLED_BY_STUDIO_MARKER, "Class cancelled by studio")
  assert.equal(read("src/lib/class-session-cancellation.ts").includes(`"${CLASS_CANCELLED_BY_STUDIO_MARKER}"`), true, "the marker is the one cancellations write")
  assert.equal(isCancelledByStudio("[2026-09-25T09:00:00.000Z] Class cancelled by studio; actorUserId=u1"), true)
  assert.equal(isCancelledByStudio("Imported from LegitFit timetable (ie)."), false)
  assert.equal(isCancelledByStudio(null), false)
  assert.deepEqual(NOT_CANCELLED_BY_STUDIO, {
    OR: [{ notes: null }, { NOT: { notes: { contains: "Class cancelled by studio" } } }],
  })
  const slots = read("src/app/api/booking/[subdomain]/slots/route.ts")
  assert.equal((slots.match(/\.\.\.NOT_CANCELLED_BY_STUDIO,/g) || []).length, 2, "the booking page lists (by date and by class) hide cancelled classes")
  assert.equal((read("src/app/api/mobile/schedule/route.ts").match(/\.\.\.NOT_CANCELLED_BY_STUDIO,/g) || []).length, 3, "the app schedule hides cancelled classes")
  assert.match(read("src/app/api/public/v1/sessions/route.ts"), /\.\.\.NOT_CANCELLED_BY_STUDIO,/)
  assert.match(webhook, /startTime: \{ gte: now \},\s*\.\.\.NOT_CANCELLED_BY_STUDIO,/, "class subscriptions never auto-book a cancelled class")
  const waitlistRoute = read("src/app/api/booking/[subdomain]/waitlist/route.ts")
  assert.match(waitlistRoute, /if \(isCancelledByStudio\(classSession\.notes\)\) return \{ kind: "CANCELLED" as const \}/, "no waitlist on a cancelled class (web and app)")
  assert.match(read("src/app/api/mobile/schedule/waitlist/route.ts"), /booking\/\[subdomain\]\/waitlist\/route/, "the app waitlist goes through the same check")

  // --- A class cancelled while a staff card payment is taken ------------------------------
  assert.match(
    staff,
    /const confirmed = await tx\.booking\.updateMany\(\{[\s\S]{0,200}if \(confirmed\.count === bookingIds\.length\) return \{ kind: "CONFIRMED" as const \}[\s\S]{0,900}reservePaymentRefundAttempt\(tx,/,
    "a place lost during the charge is refunded instead of being reported as booked"
  )
  assert.match(staff, /await lockClassSession\(tx, classSession\.id\)\s*await tx\.\$queryRaw\(Prisma\.sql`SELECT id FROM "Payment" WHERE id = \$\{paidPayment\.id\} FOR UPDATE`\)/)
  assert.match(staff, /executeReservedPaymentRefund\(cancelledDuringPaymentRefundId\)/)

  await runRealDatabaseRace()
  console.log("class capacity logic: ok")
}

run().catch((error) => {
  console.error(error)
  process.exit(1)
})
