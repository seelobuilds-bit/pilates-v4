import { Prisma, PrismaClient } from "@prisma/client"
import { isCancelledByStudio, PLACE_HOLDING_BOOKING_STATUSES } from "./class-capacity"

type DbLike = PrismaClient | Prisma.TransactionClient

// A freed-up spot is only worth announcing while the class can still be booked:
// once it has started (or the studio has cancelled it), nobody is told.
export function canAnnounceOpenSpot(
  classSession: { startTime: Date | string; notes?: string | null },
  now = new Date()
) {
  return new Date(classSession.startTime).getTime() > now.getTime() && !isCancelledByStudio(classSession.notes)
}

export function canReachWaitlistClient(
  appConfig: {
    waitlistEmailEnabled?: boolean | null
    waitlistSmsEnabled?: boolean | null
    waitlistChatEnabled?: boolean | null
  } | null | undefined,
  client: { email: string; phone?: string | null }
) {
  return (
    (appConfig?.waitlistEmailEnabled !== false && client.email.trim().length > 0) ||
    (appConfig?.waitlistSmsEnabled === true && Boolean(client.phone?.trim())) ||
    appConfig?.waitlistChatEnabled === true
  )
}

export async function normalizeWaitingPositions(dbClient: DbLike, classSessionId: string) {
  const waitingEntries = await dbClient.waitlist.findMany({
    where: {
      classSessionId,
      status: "WAITING",
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { id: true, position: true },
  })

  await Promise.all(
    waitingEntries.map((entry, index) => {
      const nextPosition = index + 1
      if (entry.position === nextPosition) return Promise.resolve()
      return dbClient.waitlist.update({
        where: { id: entry.id },
        data: { position: nextPosition },
      })
    })
  )
}

export async function expireWaitlistHolds(dbClient: DbLike, classSessionId: string, now = new Date()) {
  const expired = await dbClient.waitlist.findMany({
    where: {
      classSessionId,
      status: "NOTIFIED",
      expiresAt: { lte: now },
    },
    select: { id: true },
  })

  if (expired.length === 0) {
    return 0
  }

  await dbClient.waitlist.updateMany({
    where: {
      id: { in: expired.map((entry) => entry.id) },
    },
    data: {
      status: "EXPIRED",
    },
  })

  return expired.length
}

export async function countActiveWaitlistHolds(
  dbClient: DbLike,
  classSessionId: string,
  options?: { ignoreWaitlistId?: string | null; now?: Date }
) {
  void dbClient
  void classSessionId
  void options
  return 0
}

export async function getClassAvailabilityWithWaitlist(
  dbClient: DbLike,
  classSessionId: string,
  options?: { ignoreWaitlistId?: string | null; now?: Date }
) {
  const classSession = await dbClient.classSession.findUnique({
    where: { id: classSessionId },
    select: { id: true, capacity: true, startTime: true, notes: true },
  })

  if (!classSession) {
    return null
  }

  const [activeBookingsCount, activeHoldCount] = await Promise.all([
    dbClient.booking.count({
      where: {
        classSessionId,
        status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] },
      },
    }),
    countActiveWaitlistHolds(dbClient, classSessionId, options),
  ])

  const spotsLeft = Math.max(0, classSession.capacity - activeBookingsCount - activeHoldCount)

  return {
    capacity: classSession.capacity,
    startTime: classSession.startTime,
    notes: classSession.notes,
    activeBookingsCount,
    activeHoldCount,
    spotsLeft,
    isFull: spotsLeft <= 0,
  }
}

export async function promoteNextWaitlistEntry(
  dbClient: DbLike,
  args: { classSessionId: string; studioId: string; now?: Date }
) {
  const now = args.now ?? new Date()

  await normalizeWaitingPositions(dbClient, args.classSessionId)

  const availability = await getClassAvailabilityWithWaitlist(dbClient, args.classSessionId, { now })
  if (!availability || availability.spotsLeft <= 0 || !canAnnounceOpenSpot(availability, now)) {
    return null
  }

  // Everyone waiting is told when a spot opens. People told about an earlier opening
  // are told again only when another booking has been cancelled since, so a second
  // freed-up spot is announced but reloading the waitlist never re-sends anything.
  const latestCancellation = await dbClient.booking.findFirst({
    where: { classSessionId: args.classSessionId, status: "CANCELLED", cancelledAt: { not: null } },
    orderBy: { cancelledAt: "desc" },
    select: { cancelledAt: true },
  })

  const waitingEntries = await dbClient.waitlist.findMany({
    where: {
      classSessionId: args.classSessionId,
      studioId: args.studioId,
      OR: [
        { status: "WAITING" },
        ...(latestCancellation?.cancelledAt
          ? [
              {
                status: "NOTIFIED" as const,
                notifiedAt: { lt: latestCancellation.cancelledAt },
                client: {
                  bookings: {
                    none: {
                      classSessionId: args.classSessionId,
                      status: { in: ["CONFIRMED" as const, "PENDING" as const] },
                    },
                  },
                },
              },
            ]
          : []),
      ],
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    include: {
      client: true,
      classSession: {
        include: {
          classType: true,
          teacher: { include: { user: true } },
          location: true,
        },
      },
    },
  })

  if (waitingEntries.length === 0) {
    return null
  }

  await dbClient.waitlist.updateMany({
    where: {
      id: { in: waitingEntries.map((entry) => entry.id) },
    },
    data: {
      status: "NOTIFIED",
      notifiedAt: now,
      expiresAt: null,
    },
  })

  return dbClient.waitlist.findMany({
    where: {
      id: { in: waitingEntries.map((entry) => entry.id) },
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    include: {
      client: true,
      classSession: {
        include: {
          classType: true,
          teacher: { include: { user: true } },
          location: true,
        },
      },
    },
  })
}

export async function processWaitlistQueue(
  dbClient: DbLike,
  args: { classSessionId: string; studioId: string; now?: Date }
) {
  const now = args.now ?? new Date()
  await expireWaitlistHolds(dbClient, args.classSessionId, now)
  const notified = (await promoteNextWaitlistEntry(dbClient, args)) || []
  return { promoted: notified[0] || null, notified }
}

export async function getValidWaitlistClaim(
  dbClient: DbLike,
  args: {
    waitlistId: string
    clientId: string
    studioId: string
    classSessionId?: string
    now?: Date
  }
) {
  return dbClient.waitlist.findFirst({
    where: {
      id: args.waitlistId,
      clientId: args.clientId,
      studioId: args.studioId,
      status: { in: ["WAITING", "NOTIFIED"] },
      ...(args.classSessionId ? { classSessionId: args.classSessionId } : {}),
    },
    include: {
      classSession: {
        include: {
          classType: true,
          teacher: { include: { user: true } },
          location: true,
        },
      },
    },
  })
}
