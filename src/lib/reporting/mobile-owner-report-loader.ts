import { runDbQueries } from "@/lib/db-query-mode"
import { db } from "@/lib/db"
import { fetchStudioReportClassSessionsWindow } from "./studio-report-base-query"

function paidStoreOrderDateWindow(startDate: Date, endDate: Date) {
  return [
    {
      paidAt: {
        gte: startDate,
        lt: endDate,
      },
    },
    {
      paidAt: null,
      createdAt: {
        gte: startDate,
        lt: endDate,
      },
    },
  ]
}

export async function loadMobileOwnerReportData(args: {
  studioId: string
  currentStart: Date
  previousStart: Date
  periodEnd: Date
}) {
  const { studioId, currentStart, previousStart, periodEnd } = args

  const [baseRows, previousSessions] = await Promise.all([
    runDbQueries([
      () =>
        db.booking.findMany({
          where: {
            studioId,
            classSession: {
              startTime: {
                gte: currentStart,
                lt: periodEnd,
              },
            },
          },
          select: {
            status: true,
            paidAmount: true,
            payment: {
              select: {
                status: true,
                refundedAmount: true,
                currency: true,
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
      () =>
        db.booking.findMany({
          where: {
            studioId,
            classSession: {
              startTime: {
                gte: previousStart,
                lt: currentStart,
              },
            },
          },
          select: {
            status: true,
            paidAmount: true,
            payment: {
              select: {
                status: true,
                refundedAmount: true,
                currency: true,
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
      () =>
        db.classSession.findMany({
          where: {
            studioId,
            startTime: {
              gte: currentStart,
              lt: periodEnd,
            },
          },
          select: {
            startTime: true,
            capacity: true,
            classType: { select: { name: true } },
            bookings: {
              select: {
                status: true,
              },
            },
          },
        }),
      () =>
        db.client.findMany({
          where: {
            studioId,
            createdAt: {
              gte: currentStart,
              lt: periodEnd,
            },
          },
          select: {
            createdAt: true,
          },
        }),
      () =>
        db.client.count({
          where: {
            studioId,
            createdAt: {
              gte: previousStart,
              lt: currentStart,
            },
          },
        }),
      () =>
        db.merchOrder.findMany({
          where: {
            store: { studioId },
            paymentStatus: "paid",
            OR: paidStoreOrderDateWindow(currentStart, periodEnd),
          },
          select: {
            id: true,
            orderNumber: true,
            paymentStatus: true,
            total: true,
            studioEarnings: true,
            paidAt: true,
            createdAt: true,
            store: {
              select: {
                storeName: true,
              },
            },
            payment: {
              select: {
                status: true,
                refundedAmount: true,
                currency: true,
                stripeConnectedAccountId: true,
              },
            },
          },
        }),
      () =>
        db.merchOrder.findMany({
          where: {
            store: { studioId },
            paymentStatus: "paid",
            OR: paidStoreOrderDateWindow(previousStart, currentStart),
          },
          select: {
            id: true,
            orderNumber: true,
            paymentStatus: true,
            total: true,
            studioEarnings: true,
            paidAt: true,
            createdAt: true,
            store: {
              select: {
                storeName: true,
              },
            },
            payment: {
              select: {
                status: true,
                refundedAmount: true,
                currency: true,
                stripeConnectedAccountId: true,
              },
            },
          },
        }),
      () =>
        db.payment.findMany({
          where: {
            studioId,
            status: { notIn: ["FAILED", "PENDING", "PROCESSING"] },
            createdAt: { gte: currentStart, lt: periodEnd },
            merchOrder: null,
          },
          select: {
            id: true,
            amount: true,
            currency: true,
            status: true,
            refundedAmount: true,
            description: true,
            createdAt: true,
          },
        }),
      () =>
        db.payment.findMany({
          where: {
            studioId,
            status: { notIn: ["FAILED", "PENDING", "PROCESSING"] },
            createdAt: { gte: previousStart, lt: currentStart },
            merchOrder: null,
          },
          select: {
            id: true,
            amount: true,
            currency: true,
            status: true,
            refundedAmount: true,
            description: true,
            createdAt: true,
          },
        }),
    ]),
    fetchStudioReportClassSessionsWindow({
      studioId,
      startDate: previousStart,
      endDate: currentStart,
    }),
  ])

  const [
    bookings,
    previousBookings,
    classSessions,
    currentClientRows,
    previousNewClients,
    storeOrders,
    previousStoreOrders,
    payments,
    previousPayments,
  ] = baseRows

  const currentBase = {
    bookings,
    previousBookings,
    storeOrders,
    previousStoreOrders,
    payments,
    previousPayments,
    classSessions,
    studioClients: currentClientRows,
    newClients: currentClientRows.length,
    previousNewClients,
  }

  return {
    currentBase,
    previousSessions,
  }
}
