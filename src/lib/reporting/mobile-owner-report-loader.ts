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

function standalonePaymentDateWindow(startDate: Date, endDate: Date) {
  return {
    createdAt: {
      gte: startDate,
      lt: endDate,
    },
  }
}

function standalonePaymentSelect() {
  return {
    id: true,
    amount: true,
    currency: true,
    status: true,
    refundedAmount: true,
    description: true,
    createdAt: true,
  } as const
}

export async function loadMobileOwnerReportData(args: {
  studioId: string
  currentStart: Date
  previousStart: Date
  periodEnd: Date
  displayCurrency?: string
  locationId?: string
  currency?: string
}) {
  const { studioId, currentStart, previousStart, periodEnd, locationId, currency } = args
  const selectedLocation = locationId
    ? await db.location.findFirst({
        where: { id: locationId, studioId },
        select: { id: true, name: true },
      })
    : null
  const connectedAccountIds = locationId
    ? (
        await db.studioStripeAccount.findMany({
          where: { studioId, locationId, disabledAt: null, status: { not: "DISABLED" } },
          select: { stripeAccountId: true },
        })
      ).map((account) => account.stripeAccountId)
    : []
  const classSessionScope = {
    ...(locationId ? { locationId } : {}),
    startTime: {
      gte: currentStart,
      lt: periodEnd,
    },
  }
  const previousClassSessionScope = {
    ...(locationId ? { locationId } : {}),
    startTime: {
      gte: previousStart,
      lt: currentStart,
    },
  }
  const bookingPaymentCurrencyScope = currency ? { payment: { currency } } : {}
  const standaloneLocationScope = locationId
    ? {
        OR: [
          {
            bookings: {
              some: {
                classSession: {
                  locationId,
                },
              },
            },
          },
          ...(selectedLocation?.name
            ? [
                {
                  bookings: { none: {} },
                  description: {
                    contains: `(${selectedLocation.name})`,
                    mode: "insensitive" as const,
                  },
                },
              ]
            : []),
        ],
      }
    : {}

  const [baseRows, previousSessions, studio, locations] = await Promise.all([
    runDbQueries([
      () =>
        db.booking.findMany({
          where: {
            studioId,
            ...bookingPaymentCurrencyScope,
            classSession: classSessionScope,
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
            ...bookingPaymentCurrencyScope,
            classSession: previousClassSessionScope,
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
            ...classSessionScope,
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
            ...(locationId
              ? {
                  bookings: {
                    some: {
                      classSession: {
                        locationId,
                      },
                    },
                  },
                }
              : {}),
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
            ...(locationId
              ? {
                  bookings: {
                    some: {
                      classSession: {
                        locationId,
                      },
                    },
                  },
                }
              : {}),
          },
        }),
      () =>
        locationId && connectedAccountIds.length === 0
          ? Promise.resolve([])
          : db.merchOrder.findMany({
              where: {
                store: { studioId },
                paymentStatus: "paid",
                OR: paidStoreOrderDateWindow(currentStart, periodEnd),
                ...(currency || locationId
                  ? {
                      payment: {
                        ...(currency ? { currency } : {}),
                        ...(locationId ? { stripeConnectedAccountId: { in: connectedAccountIds } } : {}),
                      },
                    }
                  : {}),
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
        locationId && connectedAccountIds.length === 0
          ? Promise.resolve([])
          : db.merchOrder.findMany({
              where: {
                store: { studioId },
                paymentStatus: "paid",
                OR: paidStoreOrderDateWindow(previousStart, currentStart),
                ...(currency || locationId
                  ? {
                      payment: {
                        ...(currency ? { currency } : {}),
                        ...(locationId ? { stripeConnectedAccountId: { in: connectedAccountIds } } : {}),
                      },
                    }
                  : {}),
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
            ...(currency ? { currency } : {}),
            status: { notIn: ["FAILED", "PENDING", "PROCESSING"] },
            ...standalonePaymentDateWindow(currentStart, periodEnd),
            merchOrder: null,
            ...standaloneLocationScope,
          },
          select: standalonePaymentSelect(),
        }),
      () =>
        db.payment.findMany({
          where: {
            studioId,
            ...(currency ? { currency } : {}),
            status: { notIn: ["FAILED", "PENDING", "PROCESSING"] },
            ...standalonePaymentDateWindow(previousStart, currentStart),
            merchOrder: null,
            ...standaloneLocationScope,
          },
          select: standalonePaymentSelect(),
        }),
    ]),
    fetchStudioReportClassSessionsWindow({
      studioId,
      startDate: previousStart,
      endDate: currentStart,
      locationId,
      currency,
    }),
    db.studio.findUnique({
      where: { id: studioId },
      select: {
        stripeCurrency: true,
        stripeAccounts: {
          where: { disabledAt: null, status: { not: "DISABLED" } },
          select: { currency: true },
        },
      },
    }),
    db.location.findMany({
      where: { studioId, isActive: true },
      select: { id: true, name: true, isActive: true },
      orderBy: { name: "asc" },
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
    standalonePayments,
    previousStandalonePayments,
  ] = baseRows

  const currentBase = {
    bookings,
    previousBookings,
    storeOrders,
    previousStoreOrders,
    standalonePayments,
    previousStandalonePayments,
    classSessions,
    studioClients: currentClientRows,
    newClients: currentClientRows.length,
    previousNewClients,
  }

  const currencySet = new Set<string>()
  if (studio?.stripeCurrency) currencySet.add(studio.stripeCurrency.toLowerCase())
  for (const account of studio?.stripeAccounts || []) {
    if (account.currency) currencySet.add(account.currency.toLowerCase())
  }
  for (const booking of [...bookings, ...previousBookings]) {
    const currency = booking.payment?.currency
    if (currency) currencySet.add(currency.toLowerCase())
  }
  for (const order of [...storeOrders, ...previousStoreOrders]) {
    const currency = order.payment?.currency
    if (currency) currencySet.add(currency.toLowerCase())
  }
  for (const payment of [...standalonePayments, ...previousStandalonePayments]) {
    if (payment.currency) currencySet.add(payment.currency.toLowerCase())
  }
  if (args.displayCurrency) currencySet.add(args.displayCurrency.toLowerCase())

  return {
    currentBase,
    previousSessions,
    availableCurrencies: Array.from(currencySet).sort(),
    selectedLocationId: selectedLocation?.id ?? null,
    locations,
  }
}
