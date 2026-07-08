import { db } from "@/lib/db"

export type TeacherPerformanceSessionRow = {
  startTime: Date
  capacity: number
  classType: {
    name: string
  } | null
  bookings: Array<{
    status: string
  }>
}

export type TeacherPerformanceBookingRow = {
  status: string
  clientId: string
  paidAmount: number | null
  payment: {
    status: string
  } | null
  classSession: {
    startTime: Date
    classType: {
      price: number
    }
  }
}

export async function fetchTeacherPerformanceWindow(args: {
  studioId: string
  teacherId: string
  startDate: Date
  endDate: Date
  locationId?: string
  currency?: string
}) {
  const { studioId, teacherId, startDate, endDate, locationId, currency } = args

  const [sessions, bookings] = await Promise.all([
    db.classSession.findMany({
      where: {
        studioId,
        teacherId,
        ...(locationId ? { locationId } : {}),
        startTime: {
          gte: startDate,
          lt: endDate,
        },
      },
      select: {
        startTime: true,
        capacity: true,
        classType: {
          select: {
            name: true,
          },
        },
        bookings: {
          select: {
            status: true,
          },
        },
      },
    }),
    db.booking.findMany({
      where: {
        studioId,
        ...(currency ? { payment: { currency } } : {}),
        classSession: {
          teacherId,
          studioId,
          ...(locationId ? { locationId } : {}),
          startTime: {
            gte: startDate,
            lt: endDate,
          },
        },
      },
      select: {
        status: true,
        clientId: true,
        paidAmount: true,
        payment: {
          select: {
            status: true,
          },
        },
        classSession: {
          select: {
            startTime: true,
            classType: {
              select: {
                price: true,
              },
            },
          },
        },
      },
    }),
  ])

  return { sessions, bookings }
}
