import { db } from "@/lib/db"
import { runDbQueries } from "@/lib/db-query-mode"
import { mapClientSummaryCountResults } from "./client-summary-counts"
import { buildClientSummaryCountQueries } from "./client-summary-query"
import { resolveDescriptionLinkedPaymentLocation } from "./standalone-payments"
import {
  getClientCreditSummaries,
  type ClientCreditSummary,
} from "@/lib/location-scoped-credits"

const LOCATION_CURRENCY_CONTEXT_TTL_MS = 10 * 60_000
const locationCurrencyContextCache = new Map<string, { expiresAt: number; data: Map<string, string> }>()

export async function fetchStudioReportClassSessionsWindow(args: {
  studioId: string
  startDate: Date
  endDate: Date
  locationId?: string
  currency?: string
  currencyLocationIds?: string[]
  locationCurrencyById?: Map<string, string>
}) {
  const { studioId, startDate, endDate, locationId, currencyLocationIds, locationCurrencyById } = args
  const locationFilter = resolveClassSessionLocationFilter({ locationId, currencyLocationIds })
  return db.classSession.findMany({
    where: {
      studioId,
      ...locationFilter,
      startTime: {
        gte: startDate,
        lt: endDate,
      },
    },
    select: {
      id: true,
      studioId: true,
      teacherId: true,
      classTypeId: true,
      capacity: true,
      startTime: true,
      timezone: true,
      classType: {
        select: {
          name: true,
          price: true,
        },
      },
      location: {
        select: {
          id: true,
          name: true,
          timezone: true,
        },
      },
      teacher: {
        select: {
          user: {
            select: {
              firstName: true,
              lastName: true,
            },
          },
        },
      },
      bookings: {
        select: {
          status: true,
          paidAmount: true,
          clientId: true,
          payment: {
            select: {
              status: true,
              refundedAmount: true,
              currency: true,
            },
          },
        },
      },
      _count: {
        select: { waitlists: true },
      },
    },
  }).then((sessions) =>
    sessions.map((session) => ({
      ...session,
      bookings: session.bookings.map((booking) => ({
        ...booking,
        inferredCurrency: booking.payment?.currency || locationCurrencyById?.get(session.location.id) || null,
      })),
    }))
  )
}

/**
 * One small row per class (when, how big, how many places taken) for fill-rate
 * comparisons with an earlier period, without loading every booking.
 */
export async function fetchClassFillRows(args: {
  studioId: string
  startDate: Date
  endDate: Date
  locationFilter: ReturnType<typeof resolveClassSessionLocationFilter>
}) {
  const sessions = await db.classSession.findMany({
    where: {
      studioId: args.studioId,
      ...args.locationFilter,
      startTime: {
        gte: args.startDate,
        lt: args.endDate,
      },
    },
    select: {
      id: true,
      startTime: true,
      capacity: true,
      timezone: true,
      location: { select: { timezone: true } },
    },
  })
  if (sessions.length === 0) return []

  // Counted for these classes only, on the (classSessionId, status) index. A
  // relation `_count` here makes Prisma group every booking in the database
  // before joining, on every report.
  const counts = await db.booking.groupBy({
    by: ["classSessionId"],
    where: {
      classSessionId: { in: sessions.map((session) => session.id) },
      status: { in: ["CONFIRMED", "COMPLETED", "NO_SHOW"] },
    },
    _count: { _all: true },
  })
  const attendedBySession = new Map(counts.map((row) => [row.classSessionId, row._count._all]))

  return sessions.map((session) => ({
    startTime: session.startTime,
    capacity: session.capacity,
    attended: attendedBySession.get(session.id) ?? 0,
    timezone: session.timezone,
    locationTimezone: session.location?.timezone ?? null,
  }))
}

function flattenStudioReportBookings(
  classSessions: Awaited<ReturnType<typeof fetchStudioReportClassSessionsWindow>>
) {
  return classSessions.flatMap((session) =>
    session.bookings.map((booking) => ({
      status: booking.status,
      clientId: booking.clientId,
      paidAmount: booking.paidAmount,
      currency: booking.inferredCurrency,
      payment: booking.payment,
      classSession: {
        startTime: session.startTime,
        teacherId: session.teacherId,
        classType: {
          name: session.classType.name,
          price: session.classType.price,
        },
        location: {
          id: session.location.id,
          name: session.location.name,
        },
      },
    }))
  )
}

export function resolveClassSessionLocationFilter(args: { locationId?: string; currencyLocationIds?: string[] }) {
  const { locationId, currencyLocationIds } = args
  if (locationId && currencyLocationIds && currencyLocationIds.length > 0 && !currencyLocationIds.includes(locationId)) {
    return { locationId: "__no_matching_location__" }
  }
  if (locationId) return { locationId }
  if (currencyLocationIds && currencyLocationIds.length > 0) return { locationId: { in: currencyLocationIds } }
  return {}
}

async function fetchLocationCurrencyContext(studioId: string) {
  const cached = locationCurrencyContextCache.get(studioId)
  if (cached && cached.expiresAt > Date.now()) return cached.data

  const [locations, accounts] = await Promise.all([
    db.location.findMany({
      where: { studioId },
      select: { id: true, name: true },
    }),
    db.studioStripeAccount.findMany({
      where: { studioId, disabledAt: null, status: { not: "DISABLED" } },
      select: { locationId: true, currency: true },
    }),
  ])

  const countsByLocation = new Map<string, Map<string, number>>()
  for (const location of locations) {
    countsByLocation.set(location.id, new Map())
  }

  for (const account of accounts) {
    if (!account.locationId || !account.currency) continue
    const counts = countsByLocation.get(account.locationId)
    counts?.set(account.currency.toLowerCase(), (counts.get(account.currency.toLowerCase()) || 0) + 100000)
  }

  const paymentCurrencyCountsByLocation = await Promise.all(
    locations.map(async (location) => ({
      locationId: location.id,
      rows: await db.payment.groupBy({
        by: ["currency"],
        where: {
          studioId,
          description: {
            contains: `(${location.name})`,
            mode: "insensitive",
          },
        },
        _count: { currency: true },
      }),
    }))
  )

  for (const { locationId, rows } of paymentCurrencyCountsByLocation) {
    const counts = countsByLocation.get(locationId)
    for (const row of rows) {
      const currency = row.currency?.toLowerCase()
      if (!currency) continue
      counts?.set(currency, (counts.get(currency) || 0) + row._count.currency)
    }
  }

  const locationCurrencyById = new Map<string, string>()
  for (const [locationId, counts] of countsByLocation.entries()) {
    const bestMatch = Array.from(counts.entries()).sort((left, right) => right[1] - left[1])[0]
    if (bestMatch) {
      locationCurrencyById.set(locationId, bestMatch[0])
    }
  }

  locationCurrencyContextCache.set(studioId, {
    expiresAt: Date.now() + LOCATION_CURRENCY_CONTEXT_TTL_MS,
    data: locationCurrencyById,
  })
  return locationCurrencyById
}

export async function fetchPaidStoreOrdersWindow(args: {
  studioId: string
  startDate: Date
  endDate: Date
  locationId?: string
  currency?: string
}) {
  const { studioId, startDate, endDate, locationId, currency } = args
  const connectedAccountIds = locationId
    ? (
        await db.studioStripeAccount.findMany({
          where: {
            studioId,
            locationId,
            disabledAt: null,
            status: { not: "DISABLED" },
          },
          select: { stripeAccountId: true },
        })
      ).map((account) => account.stripeAccountId)
    : []

  if (locationId && connectedAccountIds.length === 0) return []

  return db.merchOrder.findMany({
    where: {
      store: { studioId },
      paymentStatus: "paid",
      OR: [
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
      ],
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
  })
}

type PaymentSaleDetailRow = {
  id: string
  bookingType: string | null
  purchaseKind: string | null
  planKind: string | null
  name: string | null
}

/**
 * The few purchase-plan fields "Revenue by source" needs (intro offer, class
 * pack or membership, and the offer's name). Read as text so the whole plan,
 * with its seat list, is never loaded for a report.
 */
async function fetchPaymentSaleDetails(paymentIds: string[]) {
  if (paymentIds.length === 0) return new Map<string, PaymentSaleDetailRow>()
  const rows = await db.$queryRaw<PaymentSaleDetailRow[]>`
    SELECT
      p."id",
      p."bookingSettlementPlan"->>'bookingType' AS "bookingType",
      p."bookingSettlementPlan"->>'purchaseKind' AS "purchaseKind",
      p."bookingSettlementPlan"->>'kind' AS "planKind",
      COALESCE(
        p."bookingSettlementPlan"->'benefit'->>'title',
        p."bookingSettlementPlan"->>'offerLabel'
      ) AS "name"
    FROM "Payment" p
    WHERE p."id" = ANY(${paymentIds})
      AND p."bookingSettlementPlan" IS NOT NULL
  `
  return new Map(rows.map((row) => [row.id, row]))
}

export async function fetchStandalonePaymentsWindow(args: {
  studioId: string
  startDate: Date
  endDate: Date
  locationId?: string
  currency?: string
  /** Also load what each payment sold (for "Revenue by source"). */
  withSaleDetails?: boolean
}) {
  const { studioId, startDate, endDate, locationId, currency, withSaleDetails = false } = args
  const locations = await db.location.findMany({
    where: { studioId },
    select: { id: true, name: true },
  })
  const location = locationId
    ? locations.find((candidate) => candidate.id === locationId) || null
    : null

  const payments = await db.payment.findMany({
    where: {
      studioId,
      ...(currency ? { currency } : {}),
      status: { notIn: ["FAILED", "PENDING", "PROCESSING"] },
      merchOrder: null,
      AND: [
        {
          OR: [
            { settledAt: { gte: startDate, lt: endDate } },
            {
              settledAt: null,
              createdAt: { gte: startDate, lt: endDate },
            },
          ],
        },
      ],
      ...(locationId
        ? {
            OR: [
              { locationId },
              {
                bookings: {
                  some: {
                    classSession: {
                      locationId,
                    },
                  },
                },
              },
              {
                creditGrants: {
                  some: {
                    locationId,
                  },
                },
              },
              ...(location?.name
                ? [
                    {
                      bookings: { none: {} },
                      description: {
                        contains: `(${location.name})`,
                        mode: "insensitive" as const,
                      },
                    },
                  ]
                : []),
            ],
          }
        : {}),
    },
    select: {
      id: true,
      amount: true,
      currency: true,
      status: true,
      origin: true,
      refundedAmount: true,
      bookingCashAllocations: true,
      locationId: true,
      providerLocation: { select: { id: true, name: true } },
      refunds: {
        select: {
          amountMinor: true,
          status: true,
          bookingId: true,
        },
      },
      bookings: {
        select: {
          id: true,
          status: true,
          paidAmount: true,
          cashPaidAmountMinor: true,
          classSessionId: true,
          seatNumber: true,
          classSession: {
            select: {
              classType: { select: { name: true } },
              location: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: [{ classSessionId: "asc" }, { seatNumber: "asc" }, { id: "asc" }],
      },
      creditGrants: {
        select: {
          id: true,
          kind: true,
          title: true,
          totalCredits: true,
          locationId: true,
          location: { select: { id: true, name: true } },
        },
        orderBy: { id: "asc" },
      },
      description: true,
      createdAt: true,
      settledAt: true,
    },
  })

  // Only sales of a product, or payments without a class, need their plan: a
  // class paid for on its own is a drop-in whatever its plan says.
  const saleDetails = withSaleDetails
    ? await fetchPaymentSaleDetails(
        payments
          .filter(
            (payment) =>
              payment.bookings.length === 0 ||
              payment.creditGrants.some((grant) => grant.kind === "PACK" || grant.kind === "MEMBERSHIP")
          )
          .map((payment) => payment.id)
      )
    : null

  return payments.map((payment) => {
    const sale = saleDetails?.get(payment.id)
    return {
      ...payment,
      ...(sale
        ? {
            saleBookingType: sale.bookingType,
            salePurchaseKind: sale.purchaseKind,
            salePlanKind: sale.planKind,
            saleName: sale.name,
          }
        : {}),
      reportingLocationFallback:
        payment.providerLocation ||
        (payment.bookings.length === 0 &&
        payment.creditGrants.every((grant) => !grant.locationId)
          ? resolveDescriptionLinkedPaymentLocation(payment.description, locations)
          : null),
    }
  })
}

async function fetchStudioPaymentCurrencies(studioId: string) {
  const [
    studio,
    paymentRows,
    accountRows,
    providerAccountRows,
    locationCurrencyById,
  ] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: { stripeCurrency: true },
    }),
    db.payment.findMany({
      where: { studioId },
      distinct: ["currency"],
      select: { currency: true },
    }),
    db.studioStripeAccount.findMany({
      where: { studioId, disabledAt: null, status: { not: "DISABLED" } },
      distinct: ["currency"],
      select: { currency: true },
    }),
    db.paymentProviderAccount.findMany({
      where: { studioId, status: { notIn: ["DISABLED", "REVOKED"] } },
      select: { defaultCurrency: true, supportedCurrencies: true },
    }),
    fetchLocationCurrencyContext(studioId),
  ])
  return Array.from(
    new Set([
      studio?.stripeCurrency?.toLowerCase() || "usd",
      ...paymentRows.map((row) => row.currency?.toLowerCase()).filter(Boolean),
      ...accountRows.map((row) => row.currency?.toLowerCase()).filter(Boolean),
      ...providerAccountRows.flatMap((row) => [
        ...(row.defaultCurrency ? [row.defaultCurrency.toLowerCase()] : []),
        ...row.supportedCurrencies.map((currency) => currency.toLowerCase()),
      ]),
      ...Array.from(locationCurrencyById.values()).map((currency) => currency.toLowerCase()),
    ])
  ).sort()
}

export async function fetchStudioReportBaseData(args: {
  studioId: string
  startDate: Date
  reportEndDate: Date
  previousStartDate: Date
  locationId?: string
  currency?: string
}) {
  const { studioId, startDate, reportEndDate, previousStartDate, locationId, currency } = args

  const monthWindowStart = new Date(reportEndDate)
  monthWindowStart.setMonth(monthWindowStart.getMonth() - 5)
  monthWindowStart.setDate(1)
  monthWindowStart.setHours(0, 0, 0, 0)

  const locationClientFilter = locationId
    ? {
        bookings: {
          some: {
            classSession: {
              locationId,
            },
          },
        },
      }
    : {}

  const locationCurrencyById = await fetchLocationCurrencyContext(studioId)
  const currencyLocationIds = currency
    ? Array.from(locationCurrencyById.entries())
        .filter(([, locationCurrency]) => locationCurrency === currency)
        .map(([id]) => id)
    : undefined
  const classSessionLocationFilter = resolveClassSessionLocationFilter({ locationId, currencyLocationIds })
  const fallbackPaymentCurrencyFilter = currency && (!currencyLocationIds || currencyLocationIds.length === 0)
    ? { payment: { currency } }
    : {}

  const [studio, locations, previousBookings, monthlyBookings, classSessions] = await runDbQueries([
    () =>
      db.studio.findUnique({
        where: { id: studioId },
        select: { stripeCurrency: true, locationScopedCreditsEnabled: true },
      }),
    () =>
      db.location.findMany({
        where: {
          studioId,
          isActive: true,
        },
        select: {
          id: true,
          name: true,
          isActive: true,
        },
        orderBy: [{ name: "asc" }],
      }),
    () =>
      db.booking.findMany({
        where: {
          studioId,
          ...fallbackPaymentCurrencyFilter,
          classSession: {
            ...classSessionLocationFilter,
            startTime: {
              gte: previousStartDate,
              lt: startDate,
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
              teacherId: true,
              locationId: true,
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
          ...fallbackPaymentCurrencyFilter,
          classSession: {
            ...classSessionLocationFilter,
            startTime: {
              gte: monthWindowStart,
              lt: reportEndDate,
            },
          },
        },
        select: {
          status: true,
          classSession: {
            select: {
              startTime: true,
              locationId: true,
              classType: {
                select: {
                  price: true,
                },
              },
            },
          },
          paidAmount: true,
          payment: {
            select: {
              status: true,
              refundedAmount: true,
              currency: true,
            },
          },
        },
      }),
    () =>
      fetchStudioReportClassSessionsWindow({
        studioId,
        startDate,
        endDate: reportEndDate,
        locationId,
        currency,
        currencyLocationIds,
        locationCurrencyById,
      }),
  ])
  const bookings = flattenStudioReportBookings(classSessions)
  const previousBookingsWithCurrency = previousBookings.map((booking) => ({
    ...booking,
    currency: booking.payment?.currency || locationCurrencyById.get(booking.classSession.locationId) || null,
  }))
  const monthlyBookingsWithCurrency = monthlyBookings.map((booking) => ({
    ...booking,
    currency: booking.payment?.currency || locationCurrencyById.get(booking.classSession.locationId) || null,
  }))
  const [
    storeOrders,
    previousStoreOrders,
    monthlyStoreOrders,
    standalonePayments,
    previousStandalonePayments,
    monthlyStandalonePayments,
    paymentCurrencies,
  ] = await Promise.all([
    fetchPaidStoreOrdersWindow({
      studioId,
      startDate,
      endDate: reportEndDate,
      locationId,
      currency,
    }),
    fetchPaidStoreOrdersWindow({
      studioId,
      startDate: previousStartDate,
      endDate: startDate,
      locationId,
      currency,
    }),
    fetchPaidStoreOrdersWindow({
      studioId,
      startDate: monthWindowStart,
      endDate: reportEndDate,
      locationId,
      currency,
    }),
    fetchStandalonePaymentsWindow({
      studioId,
      startDate,
      endDate: reportEndDate,
      locationId,
      currency,
      withSaleDetails: true,
    }),
    fetchStandalonePaymentsWindow({
      studioId,
      startDate: previousStartDate,
      endDate: startDate,
      locationId,
      currency,
    }),
    fetchStandalonePaymentsWindow({
      studioId,
      startDate: monthWindowStart,
      endDate: reportEndDate,
      locationId,
      currency,
    }),
    fetchStudioPaymentCurrencies(studioId),
  ])

  const clientCountQueries = buildClientSummaryCountQueries({
    studioId,
    startDate,
    endDate: reportEndDate,
    locationId,
  })

  const [
    totalClients,
    activeClients,
    churnedClients,
    newClients,
    previousClassCounts,
    studioTeachers,
    studioClients,
    cancelledBookingsInPeriod,
    previousClassFillRows,
  ] = await runDbQueries([
    ...clientCountQueries,
    () =>
      db.classSession.groupBy({
        by: ["teacherId"] as const,
        where: {
          studioId,
          ...classSessionLocationFilter,
          startTime: {
            gte: previousStartDate,
            lt: startDate,
          },
        },
        _count: {
          teacherId: true,
        },
        orderBy: {
          teacherId: "asc",
        },
      }),
    () =>
      db.teacher.findMany({
        where: {
          studioId,
        },
        select: {
          id: true,
          isActive: true,
          specialties: true,
          user: {
            select: {
              firstName: true,
              lastName: true,
            },
          },
        },
      }),
    () =>
      db.client.findMany({
        where: {
          studioId,
          ...locationClientFilter,
        },
        select: {
          id: true,
          isActive: true,
          credits: true,
          createdAt: true,
        },
      }),
    () =>
      db.booking.findMany({
        where: {
          studioId,
          status: "CANCELLED",
          ...fallbackPaymentCurrencyFilter,
          classSession: {
            ...classSessionLocationFilter,
            startTime: {
              gte: startDate,
              lt: reportEndDate,
            },
          },
        },
        select: {
          clientId: true,
          cancellationReason: true,
          paidAmount: true,
          classSession: {
            select: {
              startTime: true,
              capacity: true,
            },
          },
          payment: {
            select: {
              refundedAmount: true,
            },
          },
        },
      }),
    () =>
      fetchClassFillRows({
        studioId,
        startDate: previousStartDate,
        endDate: startDate,
        locationFilter: classSessionLocationFilter,
      }),
  ])

  const clientCounts = mapClientSummaryCountResults({
    totalClients,
    activeClients,
    churnedClients,
    newClients,
  })
  const creditSummaries: Map<string, ClientCreditSummary> = studio
    ? await getClientCreditSummaries(db, {
        studio,
        studioId,
        clientIds: studioClients.map((client) => client.id),
      })
    : new Map<string, ClientCreditSummary>()
  const visibleStudioClients = studioClients.map((client) => {
    const summary = creditSummaries.get(client.id)
    const visibleCredits =
      summary && locationId && summary.locationScoped
        ? summary.balances.find((balance) => balance.locationId === locationId)?.credits || 0
        : summary?.total ?? client.credits
    return visibleCredits === client.credits
      ? client
      : { ...client, credits: visibleCredits }
  })

  return {
    studioCurrency: studio?.stripeCurrency || "usd",
    locations,
    bookings,
    storeOrders,
    previousBookings: previousBookingsWithCurrency,
    previousStoreOrders,
    monthlyBookings: monthlyBookingsWithCurrency,
    monthlyStoreOrders,
    standalonePayments,
    previousStandalonePayments,
    monthlyStandalonePayments,
    paymentCurrencies,
    classSessions,
    totalClients: clientCounts.totalClients,
    newClients: clientCounts.newClients,
    activeClients: clientCounts.activeClients,
    churnedClients: clientCounts.churnedClients,
    previousClassCounts,
    studioTeachers,
    studioClients: visibleStudioClients,
    cancelledBookingsInPeriod,
    previousClassFillRows,
  }
}
