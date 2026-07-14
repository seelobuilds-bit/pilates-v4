import { db } from "@/lib/db"
import { runDbQueries } from "@/lib/db-query-mode"
import { resolveProviderDefaultCurrency } from "@/lib/provider-default-currency"
import { mapClientSummaryCountResults } from "./client-summary-counts"
import { buildClientSummaryCountQueries } from "./client-summary-query"
import { storeOrderPaymentMatchesReportLocation } from "./store-order-location"
import { standalonePaymentLocationShare } from "./standalone-payments"

const LOCATION_CURRENCY_CONTEXT_TTL_MS = 10 * 60_000
const locationCurrencyContextCache = new Map<string, { expiresAt: number; data: Map<string, string> }>()

type StudioReportProviderContext = {
  paymentProvider: "STRIPE" | "RYFT"
  studioCurrency: string
  paymentCurrencies: string[]
  locationAccountScopesById: Map<string, string[]>
  locationAccountCurrenciesById: Map<string, string[]>
}

function addLocationAccountValue(target: Map<string, string[]>, locationId: string | null, value: string) {
  if (!locationId) return
  const values = target.get(locationId) || []
  if (!values.includes(value)) values.push(value)
  target.set(locationId, values)
}

async function fetchStudioReportProviderContext(studioId: string): Promise<StudioReportProviderContext> {
  const [studio, paymentCurrencyRows] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: {
        stripeCurrency: true,
        country: true,
        paymentProvider: true,
        paymentAccounts: {
          where: {
            provider: "RYFT",
            providerAccountId: { startsWith: "ac_" },
            status: "ACTIVE",
            chargesEnabled: true,
            payoutsEnabled: true,
            onboardingComplete: true,
            disabledAt: null,
          },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            providerAccountId: true,
            locationId: true,
            currency: true,
            isDefault: true,
            status: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            onboardingComplete: true,
            disabledAt: true,
          },
        },
        stripeAccounts: {
          where: { disabledAt: null, status: { not: "DISABLED" } },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            stripeAccountId: true,
            locationId: true,
            currency: true,
          },
        },
      },
    }),
    db.payment.findMany({
      where: { studioId },
      distinct: ["currency"],
      select: { currency: true },
    }),
  ])

  const paymentProvider = studio?.paymentProvider === "RYFT" ? "RYFT" : "STRIPE"
  const studioCurrency = paymentProvider === "RYFT" && studio
    ? resolveProviderDefaultCurrency(studio)
    : (studio?.stripeCurrency || "usd").toLowerCase()
  const locationAccountScopesById = new Map<string, string[]>()
  const locationAccountCurrenciesById = new Map<string, string[]>()

  if (paymentProvider === "RYFT") {
    for (const account of studio?.paymentAccounts || []) {
      addLocationAccountValue(locationAccountScopesById, account.locationId, account.providerAccountId)
      addLocationAccountValue(locationAccountCurrenciesById, account.locationId, account.currency.toLowerCase())
    }
  } else {
    for (const account of studio?.stripeAccounts || []) {
      addLocationAccountValue(locationAccountScopesById, account.locationId, account.stripeAccountId)
      addLocationAccountValue(locationAccountCurrenciesById, account.locationId, account.currency.toLowerCase())
    }
  }

  const configuredCurrencies = paymentProvider === "RYFT"
    ? (studio?.paymentAccounts || []).map((account) => account.currency.toLowerCase())
    : (studio?.stripeAccounts || []).map((account) => account.currency.toLowerCase())

  return {
    paymentProvider,
    studioCurrency,
    paymentCurrencies: Array.from(new Set([
      studioCurrency,
      ...paymentCurrencyRows.map((row) => row.currency.toLowerCase()),
      ...configuredCurrencies,
    ])).sort(),
    locationAccountScopesById,
    locationAccountCurrenciesById,
  }
}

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

function resolveClassSessionLocationFilter(args: { locationId?: string; currencyLocationIds?: string[] }) {
  const { locationId, currencyLocationIds } = args
  if (locationId && currencyLocationIds && currencyLocationIds.length > 0 && !currencyLocationIds.includes(locationId)) {
    return { locationId: "__no_matching_location__" }
  }
  if (locationId) return { locationId }
  if (currencyLocationIds && currencyLocationIds.length > 0) return { locationId: { in: currencyLocationIds } }
  return {}
}

async function fetchLocationCurrencyContext(
  studioId: string,
  providerContext: StudioReportProviderContext
) {
  const accountCurrencySignature = Array.from(providerContext.locationAccountCurrenciesById.entries())
    .flatMap(([locationId, currencies]) => currencies.map((currency) => `${locationId}:${currency}`))
    .sort()
    .join(",")
  const cacheKey = `${studioId}:${providerContext.paymentProvider}:${accountCurrencySignature}`
  const cached = locationCurrencyContextCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.data

  const locations = await db.location.findMany({
    where: { studioId },
    select: { id: true, name: true },
  })

  const countsByLocation = new Map<string, Map<string, number>>()
  for (const location of locations) {
    countsByLocation.set(location.id, new Map())
  }

  for (const [locationId, currencies] of providerContext.locationAccountCurrenciesById.entries()) {
    const counts = countsByLocation.get(locationId)
    for (const currency of currencies) {
      counts?.set(currency, (counts.get(currency) || 0) + 100000)
    }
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

  locationCurrencyContextCache.set(cacheKey, {
    expiresAt: Date.now() + LOCATION_CURRENCY_CONTEXT_TTL_MS,
    data: locationCurrencyById,
  })
  return locationCurrencyById
}

async function fetchPaidStoreOrdersWindow(args: {
  studioId: string
  startDate: Date
  endDate: Date
  locationId?: string
  currency?: string
  providerContext: StudioReportProviderContext
}) {
  const { studioId, startDate, endDate, locationId, currency, providerContext } = args
  const locationAccountScopeIds = locationId
    ? providerContext.locationAccountScopesById.get(locationId) || []
    : []

  if (
    locationId &&
    providerContext.paymentProvider === "STRIPE" &&
    locationAccountScopeIds.length === 0
  ) {
    return []
  }

  const locationPaymentFilter = locationId
    ? providerContext.paymentProvider === "RYFT"
      ? {
          provider: "RYFT" as const,
          OR: [
            {
              checkoutContext: {
                path: ["locationId"],
                equals: locationId,
              },
            },
            ...(locationAccountScopeIds.length > 0
              ? [{ providerAccountScopeId: { in: locationAccountScopeIds } }]
              : []),
          ],
        }
      : {
          provider: "STRIPE" as const,
          stripeConnectedAccountId: { in: locationAccountScopeIds },
        }
    : {}

  const orders = await db.merchOrder.findMany({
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
              ...locationPaymentFilter,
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
          provider: true,
          providerAccountScopeId: true,
          stripeConnectedAccountId: true,
          checkoutContext: true,
        },
      },
    },
  })

  if (!locationId) return orders

  return orders.filter((order) =>
    storeOrderPaymentMatchesReportLocation({
      paymentProvider: providerContext.paymentProvider,
      locationId,
      locationAccountScopeIds,
      payment: order.payment,
    })
  )
}

async function fetchStandalonePaymentsWindow(args: {
  studioId: string
  startDate: Date
  endDate: Date
  locationId?: string
  currency?: string
}) {
  const { studioId, startDate, endDate, locationId, currency } = args
  const location = locationId
    ? await db.location.findFirst({
        where: { id: locationId, studioId },
        select: { name: true },
      })
    : null

  const payments = await db.payment.findMany({
    where: {
      studioId,
      ...(currency ? { currency } : {}),
      status: { notIn: ["FAILED", "PENDING", "PROCESSING"] },
      createdAt: {
        gte: startDate,
        lt: endDate,
      },
      merchOrder: null,
      ...(locationId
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
      refundedAmount: true,
      description: true,
      createdAt: true,
      bookings: {
        select: {
          cashPaidAmountMinor: true,
          classSession: {
            select: {
              classType: {
                select: {
                  name: true,
                },
              },
              location: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          },
        },
      },
    },
  })

  if (!locationId) return payments

  return payments.flatMap((payment) => {
    const allocationShare = standalonePaymentLocationShare(payment, locationId)
    // A payment-only import matched by its legacy location description belongs
    // wholly to that location. Linked multi-location payments need exact seat
    // allocations and are omitted when the split is unknowable.
    const reportingAllocationShare = allocationShare === null ? 1 : allocationShare
    if (reportingAllocationShare <= 0) return []
    return [{
      ...payment,
      reportingAllocationShare,
      reportingLocationId: locationId,
      reportingLocationName: location?.name,
    }]
  })
}

function fetchStudioPaymentCurrencies(
  providerContext: StudioReportProviderContext,
  locationCurrencyById: Map<string, string>
) {
  return Array.from(
    new Set([
      ...providerContext.paymentCurrencies,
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

  const providerContext = await fetchStudioReportProviderContext(studioId)
  const locationCurrencyById = await fetchLocationCurrencyContext(studioId, providerContext)
  const currencyLocationIds = currency
    ? Array.from(locationCurrencyById.entries())
        .filter(([, locationCurrency]) => locationCurrency === currency)
        .map(([id]) => id)
    : undefined
  const classSessionLocationFilter = resolveClassSessionLocationFilter({ locationId, currencyLocationIds })
  const fallbackPaymentCurrencyFilter = currency && (!currencyLocationIds || currencyLocationIds.length === 0)
    ? { payment: { currency } }
    : {}

  const [locations, previousBookings, monthlyBookings, classSessions] = await runDbQueries([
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
  ] = await Promise.all([
    fetchPaidStoreOrdersWindow({
      studioId,
      startDate,
      endDate: reportEndDate,
      locationId,
      currency,
      providerContext,
    }),
    fetchPaidStoreOrdersWindow({
      studioId,
      startDate: previousStartDate,
      endDate: startDate,
      locationId,
      currency,
      providerContext,
    }),
    fetchPaidStoreOrdersWindow({
      studioId,
      startDate: monthWindowStart,
      endDate: reportEndDate,
      locationId,
      currency,
      providerContext,
    }),
    fetchStandalonePaymentsWindow({
      studioId,
      startDate,
      endDate: reportEndDate,
      locationId,
      currency,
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
  ])
  const paymentCurrencies = fetchStudioPaymentCurrencies(providerContext, locationCurrencyById)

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
  ])

  const clientCounts = mapClientSummaryCountResults({
    totalClients,
    activeClients,
    churnedClients,
    newClients,
  })

  return {
    studioCurrency: providerContext.studioCurrency,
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
    studioClients,
    cancelledBookingsInPeriod,
  }
}
