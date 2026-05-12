import { Prisma, PrismaClient } from "@prisma/client"

const WAITLIST_HOLD_HOURS = 2

type DbLike = PrismaClient | Prisma.TransactionClient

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
  const now = options?.now ?? new Date()

  return dbClient.waitlist.count({
    where: {
      classSessionId,
      status: "NOTIFIED",
      expiresAt: { gt: now },
      ...(options?.ignoreWaitlistId
        ? {
            id: {
              not: options.ignoreWaitlistId,
            },
          }
        : {}),
    },
  })
}

export async function getClassAvailabilityWithWaitlist(
  dbClient: DbLike,
  classSessionId: string,
  options?: { ignoreWaitlistId?: string | null; now?: Date }
) {
  const classSession = await dbClient.classSession.findUnique({
    where: { id: classSessionId },
    select: { id: true, capacity: true },
  })

  if (!classSession) {
    return null
  }

  const [activeBookingsCount, activeHoldCount] = await Promise.all([
    dbClient.booking.count({
      where: {
        classSessionId,
        status: { in: ["CONFIRMED", "PENDING"] },
      },
    }),
    countActiveWaitlistHolds(dbClient, classSessionId, options),
  ])

  const spotsLeft = Math.max(0, classSession.capacity - activeBookingsCount - activeHoldCount)

  return {
    capacity: classSession.capacity,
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

  const activeHoldCount = await countActiveWaitlistHolds(dbClient, args.classSessionId, { now })
  if (activeHoldCount > 0) {
    return null
  }

  const availability = await getClassAvailabilityWithWaitlist(dbClient, args.classSessionId, { now })
  if (!availability || availability.spotsLeft <= 0) {
    return null
  }

  const studio = await dbClient.studio.findUnique({
    where: { id: args.studioId },
    select: {
      appConfig: {
        select: {
          waitlistEmailEnabled: true,
          waitlistSmsEnabled: true,
          waitlistChatEnabled: true,
        },
      },
    },
  })

  const waitingEntries = await dbClient.waitlist.findMany({
    where: {
      classSessionId: args.classSessionId,
      studioId: args.studioId,
      status: "WAITING",
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    take: 10,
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

  let nextEntry = null as (typeof waitingEntries)[number] | null
  for (const entry of waitingEntries) {
    if (canReachWaitlistClient(studio?.appConfig, entry.client)) {
      nextEntry = entry
      break
    }

    await dbClient.waitlist.update({
      where: { id: entry.id },
      data: {
        status: "EXPIRED",
        notifiedAt: now,
        expiresAt: now,
      },
    })
  }

  if (!nextEntry) {
    return null
  }

  const expiresAt = new Date(now.getTime() + WAITLIST_HOLD_HOURS * 60 * 60 * 1000)
  return dbClient.waitlist.update({
    where: { id: nextEntry.id },
    data: {
      status: "NOTIFIED",
      notifiedAt: now,
      expiresAt,
    },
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
  const promoted = await promoteNextWaitlistEntry(dbClient, args)
  return { promoted }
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
  const now = args.now ?? new Date()
  return dbClient.waitlist.findFirst({
    where: {
      id: args.waitlistId,
      clientId: args.clientId,
      studioId: args.studioId,
      status: "NOTIFIED",
      expiresAt: { gt: now },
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
