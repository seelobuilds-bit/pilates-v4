import type { BookingStatus } from "@prisma/client"
import { db } from "@/lib/db"
import { bookingMoveBlocker, moveTargetProblem } from "@/lib/staff-booking-move-rules"
import { usesLocationScopedCredits } from "@/lib/location-scoped-credits"
import { cancelStaffClassBooking } from "@/lib/staff-booking-cancellation"
import { addStaffClassBooking } from "@/lib/staff-class-booking"
import { isStudioFeatureOn } from "@/lib/studio-features/store"

// Moving a client from one class to another ("rebook"), for instructors and staff.
//
// No new credit rules: a move is exactly what staff do by hand, done in one go and checked first.
//   1. the studio's own staff removal (cancelStaffClassBooking) gives the class credit back, then
//   2. the studio's own staff booking (addStaffClassBooking, "use client credit") spends one credit
//      on the new class.
// Each step is its own locked database transaction that writes its own credit ledger line, so the
// client always ends up with the same number of credits: never one lost, never one extra.
// If the new class cannot be booked after the credit came back, the client is put straight back
// into the original class with that credit. If even that fails, the credit stays on their account.
//
// Only credit-paid places move. A place paid by card, a free place, a group of places or a booking
// waiting on a membership renewal is refused before anything changes (the studio handles those),
// because moving them with a credit would charge the client twice or make the class free.

export { bookingMoveBlocker, moveTargetProblem }

export const INSTRUCTOR_BOOKING_CHANGES_FEATURE = "timetable.instructorBookingChanges" as const

const OCCUPIED_BOOKING_STATUSES: BookingStatus[] = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"]
const MOVE_TARGET_DAYS = 28
const MOVE_TARGET_LIMIT = 60

export async function instructorBookingChangesAllowed(studioId: string) {
  return isStudioFeatureOn(studioId, INSTRUCTOR_BOOKING_CHANGES_FEATURE)
}

export const INSTRUCTOR_BOOKING_CHANGES_OFF_MESSAGE =
  "The studio has not turned on cancelling and moving clients for instructors."

type MoveSource = "teacher_schedule" | "studio_schedule"

export type MoveStaffBookingInput = {
  studioId: string
  actorUserId: string
  fromClassSessionId: string
  bookingId: string
  toClassSessionId: string
  /** Teachers may only move bookings in, and into, their own classes. */
  allowedTeacherId?: string
  source: MoveSource
}

export type MoveStaffBookingResult =
  | { kind: "MOVED"; fromBookingId: string; toBookingId: string; clientId: string }
  | {
      kind:
        | "BOOKING_NOT_FOUND"
        | "NOT_MOVABLE"
        | "TARGET_NOT_FOUND"
        | "TARGET_UNAVAILABLE"
        | "CANCEL_FAILED"
        /** Cancelled, the new class refused, and the client was put back into the original class. */
        | "PUT_BACK"
        /** Cancelled with the credit returned, but neither class could be booked: the credit stays on the account. */
        | "CANCELLED_CREDIT_KEPT"
        /** Cancelled but no credit came back (for example it had already been moved), so nothing was booked. */
        | "CANCELLED_NO_CREDIT"
      message: string
      clientId?: string
    }

type MoveDeps = {
  cancel: typeof cancelStaffClassBooking
  add: typeof addStaffClassBooking
}

const DEFAULT_DEPS: MoveDeps = { cancel: cancelStaffClassBooking, add: addStaffClassBooking }

function classLabel(session: { startTime: Date; classType: { name: string } }) {
  return `${session.classType.name} on ${session.startTime.toISOString().slice(0, 16).replace("T", " ")} UTC`
}

async function loadMovableBooking(input: MoveStaffBookingInput) {
  return db.booking.findFirst({
    where: {
      id: input.bookingId,
      studioId: input.studioId,
      classSessionId: input.fromClassSessionId,
      ...(input.allowedTeacherId ? { classSession: { teacherId: input.allowedTeacherId } } : {}),
    },
    select: {
      id: true,
      clientId: true,
      status: true,
      notes: true,
      paymentId: true,
      paidAmount: true,
      bookingGroupId: true,
      payment: { select: { id: true } },
      creditLedger: {
        // Same lines the staff removal reads, so "can move" and "credit comes back" always agree.
        where: { OR: [{ delta: { lt: 0 } }, { reason: "membership_future_booking" }] },
        select: { id: true, delta: true, reason: true },
      },
      client: { select: { firstName: true, lastName: true } },
      classSession: {
        select: { id: true, startTime: true, locationId: true, classType: { select: { name: true } } },
      },
    },
  })
}

export async function moveStaffClassBooking(
  input: MoveStaffBookingInput,
  deps: MoveDeps = DEFAULT_DEPS
): Promise<MoveStaffBookingResult> {
  if (input.fromClassSessionId === input.toClassSessionId) {
    return { kind: "TARGET_UNAVAILABLE", message: "Choose a different class to move them to." }
  }

  const [booking, studio] = await Promise.all([
    loadMovableBooking(input),
    db.studio.findUnique({ where: { id: input.studioId }, select: { id: true, locationScopedCreditsEnabled: true } }),
  ])
  if (!booking || !studio) return { kind: "BOOKING_NOT_FOUND", message: "Booking not found" }

  const groupSize = booking.bookingGroupId
    ? await db.booking.count({
        where: { bookingGroupId: booking.bookingGroupId, status: { in: OCCUPIED_BOOKING_STATUSES } },
      })
    : 1
  const blocker = bookingMoveBlocker({
    status: booking.status,
    paymentId: booking.paymentId,
    paidAmount: booking.paidAmount,
    bookingGroupId: booking.bookingGroupId,
    groupSize,
    hasPaymentRecord: Boolean(booking.payment),
    creditLedger: booking.creditLedger,
    classStartsAt: booking.classSession.startTime,
  })
  if (blocker) return { kind: "NOT_MOVABLE", message: blocker, clientId: booking.clientId }

  const target = await db.classSession.findFirst({
    where: {
      id: input.toClassSessionId,
      studioId: input.studioId,
      ...(input.allowedTeacherId ? { teacherId: input.allowedTeacherId } : {}),
    },
    select: {
      id: true,
      startTime: true,
      capacity: true,
      locationId: true,
      classType: { select: { name: true, bookingFlowConfig: true } },
      _count: { select: { bookings: { where: { status: { in: OCCUPIED_BOOKING_STATUSES } } } } },
      bookings: {
        where: { clientId: booking.clientId, status: { in: OCCUPIED_BOOKING_STATUSES } },
        select: { id: true },
        take: 1,
      },
    },
  })
  if (!target) return { kind: "TARGET_NOT_FOUND", message: "Class not found" }

  const targetProblem = moveTargetProblem({
    startTime: target.startTime,
    capacity: target.capacity,
    bookedCount: target._count.bookings,
    clientAlreadyBooked: target.bookings.length > 0,
    bookingFlowConfig: target.classType.bookingFlowConfig,
    differentLocation: target.locationId !== booking.classSession.locationId,
    locationScopedCredits: usesLocationScopedCredits(studio),
  })
  if (targetProblem) return { kind: "TARGET_UNAVAILABLE", message: targetProblem, clientId: booking.clientId }

  const clientName = `${booking.client.firstName} ${booking.client.lastName}`.trim() || "The client"

  // Step 1: the studio's own staff removal. It gives the credit back under the class lock.
  const cancelled = await deps.cancel({
    studioId: input.studioId,
    actorUserId: input.actorUserId,
    classSessionId: input.fromClassSessionId,
    bookingId: booking.id,
    allowedTeacherId: input.allowedTeacherId,
    source: input.source,
  })
  if (cancelled.kind !== "CANCELLED") {
    return {
      kind: "CANCEL_FAILED",
      message: cancelled.message || "The booking could not be cancelled, so nothing was changed.",
      clientId: booking.clientId,
    }
  }
  if (!cancelled.restoredCredit) {
    // Someone else cancelled or moved it a moment ago, or the credit could not come back: spending
    // another credit now would charge the client twice, so stop here.
    return {
      kind: "CANCELLED_NO_CREDIT",
      message: `${clientName}'s booking is cancelled, but no credit came back for it, so they were not booked into the new class. Refresh: it may already have been moved.`,
      clientId: booking.clientId,
    }
  }

  // Step 2: the studio's own staff booking with the client's credit.
  const bookCredit = (classSessionId: string, skipPassRules = false) =>
    deps.add({
      studioId: input.studioId,
      actorUserId: input.actorUserId,
      classSessionId,
      allowedTeacherId: input.allowedTeacherId,
      fixedClientId: booking.clientId,
      body: { mode: "existing_credit", quantity: 1 },
      allowedModes: ["existing_credit"],
      source: input.source,
      ...(skipPassRules ? { skipOneClassADay: true } : {}),
    })

  const moved = await bookCredit(target.id)
  if (moved.kind === "BOOKED") {
    await noteMove(booking.id, moved.booking.id, booking.classSession, target).catch((error) => {
      console.error("Booking moved, but the move note could not be saved:", error)
    })
    return { kind: "MOVED", fromBookingId: booking.id, toBookingId: moved.booking.id, clientId: booking.clientId }
  }

  // The pass message is a full sentence for the booking dialog; here it sits inside a sentence.
  const reason =
    moved.kind === "ONE_CLASS_A_DAY" ? moveFailureReason(moved.kind) : moved.message || moveFailureReason(moved.kind)
  // Back into the original class, under the usual rules so an unlimited pass is spent in the
  // usual order. A place booked before those rules (two on one day) can only go back past them.
  let putBack = await bookCredit(booking.classSession.id)
  if (putBack.kind === "ONE_CLASS_A_DAY") putBack = await bookCredit(booking.classSession.id, true)
  if (putBack.kind === "BOOKED") {
    return {
      kind: "PUT_BACK",
      message: `${clientName} couldn't be moved (${reason}), so they are still booked into the original class with the same credit.`,
      clientId: booking.clientId,
    }
  }
  return {
    kind: "CANCELLED_CREDIT_KEPT",
    message: `${clientName} was taken out of the class and their credit is back on their account, but they couldn't be booked into the new class (${reason}). Book them in again.`,
    clientId: booking.clientId,
  }
}

function moveFailureReason(kind: string) {
  switch (kind) {
    case "FULL":
      return "the class is full"
    case "NO_CREDITS":
      return "no class credit was available"
    case "ONE_CLASS_A_DAY":
      return "their unlimited pass can't pay for a class that day"
    case "DUPLICATE":
      return "they are already booked into it"
    case "EVENT_NO_CREDITS":
      return "class credits can't pay for that event"
    case "PAST_CLASS":
      return "the class has started"
    default:
      return "the booking was refused"
  }
}

async function noteMove(
  fromBookingId: string,
  toBookingId: string,
  from: { startTime: Date; classType: { name: string } },
  to: { startTime: Date; classType: { name: string } }
) {
  const stamp = new Date().toISOString()
  await db.$transaction(async (tx) => {
    const [oldBooking, newBooking] = await Promise.all([
      tx.booking.findUnique({ where: { id: fromBookingId }, select: { notes: true } }),
      tx.booking.findUnique({ where: { id: toBookingId }, select: { notes: true } }),
    ])
    const toLine = `[${stamp}] Moved to ${classLabel(to)} (booking ${toBookingId})`
    const fromLine = `[${stamp}] Moved here from ${classLabel(from)} (booking ${fromBookingId})`
    await tx.booking.update({
      where: { id: fromBookingId },
      data: { notes: oldBooking?.notes ? `${oldBooking.notes}\n${toLine}` : toLine },
    })
    await tx.booking.update({
      where: { id: toBookingId },
      data: { notes: newBooking?.notes ? `${newBooking.notes}\n${fromLine}` : fromLine },
    })
  })
}

export type MoveTargetClass = {
  id: string
  startTime: string
  endTime: string
  className: string
  teacherName: string
  locationName: string
  spotsLeft: number
}

/** Upcoming classes this booking can move to: own classes for a teacher, with space, credits allowed. */
export async function listStaffMoveTargets(input: {
  studioId: string
  fromClassSessionId: string
  bookingId: string
  allowedTeacherId?: string
  now?: Date
}): Promise<{ blocker: string | null; targets: MoveTargetClass[] }> {
  const now = input.now || new Date()
  const [booking, studio] = await Promise.all([
    loadMovableBooking({
      studioId: input.studioId,
      actorUserId: "",
      fromClassSessionId: input.fromClassSessionId,
      bookingId: input.bookingId,
      toClassSessionId: "",
      allowedTeacherId: input.allowedTeacherId,
      source: "teacher_schedule",
    }),
    db.studio.findUnique({ where: { id: input.studioId }, select: { id: true, locationScopedCreditsEnabled: true } }),
  ])
  if (!booking || !studio) return { blocker: "Booking not found", targets: [] }

  const groupSize = booking.bookingGroupId
    ? await db.booking.count({
        where: { bookingGroupId: booking.bookingGroupId, status: { in: OCCUPIED_BOOKING_STATUSES } },
      })
    : 1
  const blocker = bookingMoveBlocker({
    status: booking.status,
    paymentId: booking.paymentId,
    paidAmount: booking.paidAmount,
    bookingGroupId: booking.bookingGroupId,
    groupSize,
    hasPaymentRecord: Boolean(booking.payment),
    creditLedger: booking.creditLedger,
    classStartsAt: booking.classSession.startTime,
    now,
  })
  if (blocker) return { blocker, targets: [] }

  const locationScoped = usesLocationScopedCredits(studio)
  const sessions = await db.classSession.findMany({
    where: {
      studioId: input.studioId,
      id: { not: input.fromClassSessionId },
      startTime: { gt: now, lt: new Date(now.getTime() + MOVE_TARGET_DAYS * 24 * 60 * 60 * 1000) },
      ...(input.allowedTeacherId ? { teacherId: input.allowedTeacherId } : {}),
      ...(locationScoped ? { locationId: booking.classSession.locationId } : {}),
    },
    orderBy: { startTime: "asc" },
    take: MOVE_TARGET_LIMIT * 2,
    select: {
      id: true,
      startTime: true,
      endTime: true,
      capacity: true,
      locationId: true,
      classType: { select: { name: true, bookingFlowConfig: true } },
      location: { select: { name: true } },
      teacher: { select: { user: { select: { firstName: true, lastName: true } } } },
      _count: { select: { bookings: { where: { status: { in: OCCUPIED_BOOKING_STATUSES } } } } },
      bookings: {
        where: { clientId: booking.clientId, status: { in: OCCUPIED_BOOKING_STATUSES } },
        select: { id: true },
        take: 1,
      },
    },
  })

  const targets = sessions
    .filter(
      (session) =>
        moveTargetProblem({
          startTime: session.startTime,
          capacity: session.capacity,
          bookedCount: session._count.bookings,
          clientAlreadyBooked: session.bookings.length > 0,
          bookingFlowConfig: session.classType.bookingFlowConfig,
          differentLocation: session.locationId !== booking.classSession.locationId,
          locationScopedCredits: locationScoped,
          now,
        }) === null
    )
    .slice(0, MOVE_TARGET_LIMIT)
    .map((session) => ({
      id: session.id,
      startTime: session.startTime.toISOString(),
      endTime: session.endTime.toISOString(),
      className: session.classType.name,
      teacherName: `${session.teacher.user.firstName} ${session.teacher.user.lastName}`.trim(),
      locationName: session.location.name,
      spotsLeft: Math.max(0, session.capacity - session._count.bookings),
    }))

  return { blocker: null, targets }
}

export function moveResultStatus(result: Exclude<MoveStaffBookingResult, { kind: "MOVED" }>) {
  switch (result.kind) {
    case "BOOKING_NOT_FOUND":
    case "TARGET_NOT_FOUND":
      return 404
    case "NOT_MOVABLE":
    case "TARGET_UNAVAILABLE":
      return 400
    default:
      return 409
  }
}
