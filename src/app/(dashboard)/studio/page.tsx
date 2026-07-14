import { redirect } from "next/navigation"
import { db } from "@/lib/db"
import { runDbQueries } from "@/lib/db-query-mode"
import { getSession } from "@/lib/session"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import { DashboardView } from "@/components/studio"
import type { DashboardData } from "@/components/studio"
import { unstable_cache } from "next/cache"
import { convertReportCurrency } from "@/lib/reporting/currency-conversion"
import { standalonePaymentRevenue } from "@/lib/reporting/standalone-payments"
import { resolveStudioReportTimeZone } from "@/lib/reporting/studio-report-timezone"
import { resolveProviderDefaultCurrency } from "@/lib/provider-default-currency"
import { getDatePartsInTimeZone, normalizeTimeZone, zonedDateTimeToUtc } from "@/lib/timezone"
import type { BookingStatus } from "@prisma/client"

const DAY_IN_MS = 1000 * 60 * 60 * 24
const DEFAULT_DASHBOARD_PERIOD = "30"
const OCCUPIED_BOOKING_STATUSES: BookingStatus[] = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"]

type DashboardPeriod = "today" | "this_month" | "7" | "30" | "90" | "365" | "custom"

type ResolvedRange = {
  key: DashboardPeriod
  label: string
  compareLabel: string
  startDate: Date
  endDate: Date
  currentDayStart: Date
  currentDayEnd: Date
  startDateISO: string
  endDateISO: string
}

type CachedDashboardSnapshot = Omit<DashboardData, "greeting" | "currentDate" | "selectedRange" | "currency" | "timezone"> & {
  studioCurrency: string
  currencyOptions: Array<{ value: string; label: string }>
  locationOptions: Array<{ id: string; name: string }>
  studioTimezone: string | null
}

function shiftDateOnly(value: string, days: number) {
  const [year, month, day] = value.split("-").map(Number)
  const shifted = new Date(Date.UTC(year, month - 1, day + days, 12, 0, 0, 0))
  return `${shifted.getUTCFullYear()}-${(shifted.getUTCMonth() + 1)
    .toString()
    .padStart(2, "0")}-${shifted.getUTCDate().toString().padStart(2, "0")}`
}

function zonedDayStartUtc(date: string, timeZone: string) {
  return zonedDateTimeToUtc({ date, time: "00:00", timeZone })
}

function zonedExclusiveDayEndUtc(date: string, timeZone: string) {
  return zonedDayStartUtc(shiftDateOnly(date, 1), timeZone)
}

function monthStartDateOnly(value: string) {
  return `${value.slice(0, 7)}-01`
}

function parseDateInput(value?: string) {
  if (!value) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const parsed = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed
}

function resolveDashboardRange(
  now: Date,
  rawSearchParams: Record<string, string | string[] | undefined>,
  requestedTimeZone?: string | null
): ResolvedRange {
  const timeZone = normalizeTimeZone(requestedTimeZone) || "UTC"
  const periodRaw = rawSearchParams.period
  const period = (Array.isArray(periodRaw) ? periodRaw[0] : periodRaw) || DEFAULT_DASHBOARD_PERIOD
  const periodKey: DashboardPeriod = ["today", "this_month", "7", "30", "90", "365", "custom"].includes(period)
    ? (period as DashboardPeriod)
    : DEFAULT_DASHBOARD_PERIOD

  const customStartRaw = rawSearchParams.startDate
  const customEndRaw = rawSearchParams.endDate
  const customStartDate = parseDateInput(Array.isArray(customStartRaw) ? customStartRaw[0] : customStartRaw)
  const customEndDate = parseDateInput(Array.isArray(customEndRaw) ? customEndRaw[0] : customEndRaw)
  const customStartDateOnly = Array.isArray(customStartRaw) ? customStartRaw[0] : customStartRaw
  const customEndDateOnly = Array.isArray(customEndRaw) ? customEndRaw[0] : customEndRaw

  const todayDateOnly = getDatePartsInTimeZone(now, timeZone).date
  const currentDayStart = zonedDayStartUtc(todayDateOnly, timeZone)
  const currentDayEnd = zonedExclusiveDayEndUtc(todayDateOnly, timeZone)

  if (
    periodKey === "custom" &&
    customStartDate &&
    customEndDate &&
    customStartDate <= customEndDate &&
    customStartDateOnly &&
    customEndDateOnly
  ) {
    const startDate = zonedDayStartUtc(customStartDateOnly, timeZone)
    const endDate = zonedExclusiveDayEndUtc(customEndDateOnly, timeZone)
    return {
      key: "custom",
      label: `${customStartDateOnly} - ${customEndDateOnly}`,
      compareLabel: "previous period",
      startDate,
      endDate,
      currentDayStart,
      currentDayEnd,
      startDateISO: customStartDateOnly,
      endDateISO: customEndDateOnly,
    }
  }

  if (periodKey === "today") {
    return {
      key: "today",
      label: "Today",
      compareLabel: "yesterday",
      startDate: currentDayStart,
      endDate: currentDayEnd,
      currentDayStart,
      currentDayEnd,
      startDateISO: todayDateOnly,
      endDateISO: todayDateOnly,
    }
  }

  if (periodKey === "this_month") {
    const startDateOnly = monthStartDateOnly(todayDateOnly)
    return {
      key: "this_month",
      label: "This month",
      compareLabel: "same period last month",
      startDate: zonedDayStartUtc(startDateOnly, timeZone),
      endDate: currentDayEnd,
      currentDayStart,
      currentDayEnd,
      startDateISO: startDateOnly,
      endDateISO: todayDateOnly,
    }
  }

  const days = Number.parseInt(periodKey, 10)
  const resolvedDays = Number.isFinite(days) && days > 0 ? days : 30
  const startDateOnly = shiftDateOnly(todayDateOnly, -(resolvedDays - 1))
  return {
    key: periodKey,
    label: `Last ${resolvedDays} days`,
    compareLabel: `previous ${resolvedDays} days`,
    startDate: zonedDayStartUtc(startDateOnly, timeZone),
    endDate: currentDayEnd,
    currentDayStart,
    currentDayEnd,
    startDateISO: startDateOnly,
    endDateISO: todayDateOnly,
  }
}

function searchParamsRecordToUrlSearchParams(rawSearchParams: Record<string, string | string[] | undefined>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(rawSearchParams)) {
    if (Array.isArray(value)) {
      value.forEach((item) => params.append(key, item))
    } else if (typeof value === "string") {
      params.set(key, value)
    }
  }
  return params
}

function resolveDashboardCurrency(rawSearchParams: Record<string, string | string[] | undefined>) {
  const rawCurrency = rawSearchParams.currency
  const currency = (Array.isArray(rawCurrency) ? rawCurrency[0] : rawCurrency || "").toLowerCase()
  return currency && /^[a-z]{3}$/.test(currency) ? currency : undefined
}

function resolveDashboardLocation(rawSearchParams: Record<string, string | string[] | undefined>) {
  const rawLocation = rawSearchParams.locationId
  const locationId = Array.isArray(rawLocation) ? rawLocation[0] : rawLocation
  return locationId && locationId !== "all" ? locationId : undefined
}

const getCachedStudioDashboardSnapshot = unstable_cache(
  async (
    studioId: string,
    selectedRangeKey: DashboardPeriod,
    selectedRangeStartISO: string,
    selectedRangeEndISO: string,
    currentDayStartISO: string,
    currentDayEndISO: string,
    dashboardTimeZone: string,
    selectedCurrency: string | undefined,
    selectedLocationId: string | undefined
  ): Promise<CachedDashboardSnapshot> => {
    const now = new Date()
    const selectedRangeStart = new Date(selectedRangeStartISO)
    const selectedRangeEnd = new Date(selectedRangeEndISO)

    const studio = await db.studio.findUnique({
      where: { id: studioId },
      select: {
        stripeCurrency: true,
        country: true,
        paymentProvider: true,
        timezone: true,
        multiStripeAccountsAllowed: true,
        multiStripeAccountsEnabled: true,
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
            currency: true,
            locationId: true,
            isDefault: true,
            status: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            onboardingComplete: true,
            disabledAt: true,
          },
        },
        stripeAccounts: {
          where: {
            disabledAt: null,
            status: { not: "DISABLED" },
          },
          select: {
            currency: true,
            chargesEnabled: true,
            onboardingComplete: true,
          },
        },
      },
    })

    const studioCurrency = studio?.paymentProvider === "RYFT"
      ? resolveProviderDefaultCurrency(studio)
      : (studio?.stripeCurrency || "usd").toLowerCase()
    const studioTimezone = dashboardTimeZone || studio?.timezone || null
    const [paymentCurrencyRows, locationOptions, selectedLocation] = await runDbQueries([
      () => db.payment.findMany({
        where: { studioId },
        distinct: ["currency"],
        select: { currency: true },
      }),
      () => db.location.findMany({
        where: { studioId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      () => selectedLocationId
        ? db.location.findFirst({
            where: { id: selectedLocationId, studioId },
            select: { id: true, name: true },
          })
        : Promise.resolve(null),
    ])
    const detectedCurrencies = Array.from(
      new Set([
        studioCurrency,
        ...paymentCurrencyRows.map((row) => row.currency?.toLowerCase()).filter(Boolean),
        ...(
          studio?.paymentProvider === "RYFT"
            ? studio.paymentAccounts.map((account) => account.currency.toLowerCase())
            : studio?.multiStripeAccountsAllowed && studio.multiStripeAccountsEnabled
            ? studio.stripeAccounts
                .filter((account) => account.chargesEnabled && account.onboardingComplete)
                .map((account) => account.currency?.toLowerCase())
                .filter(Boolean)
            : []
        ),
      ])
    ).sort()
    const currencyOptions = detectedCurrencies.map((value) => ({ value, label: value.toUpperCase() }))
    const displayCurrency = selectedCurrency || studioCurrency
    const classSessionLocationFilter = selectedLocation ? { locationId: selectedLocation.id } : {}
    const standaloneLocationDescriptionFilter = selectedLocation
      ? { description: { contains: `(${selectedLocation.name})`, mode: "insensitive" as const } }
      : {}
    const paymentLocationFilter = selectedLocation
      ? {
          OR: [
            { bookings: { some: { classSession: classSessionLocationFilter } } },
            { bookings: { none: {} }, ...standaloneLocationDescriptionFilter },
          ],
        }
      : {}
    const startOfToday = new Date(currentDayStartISO)
    const endOfToday = new Date(currentDayEndISO)
    const thirtyDaysAgo = new Date(now.getTime() - 30 * DAY_IN_MS)
    const atRiskWindowStart = new Date(now.getTime() - 21 * DAY_IN_MS)

    const [
      clientCount,
      totalClients,
      bookingCount,
      periodBookings,
      todayBookings,
      newClientsInPeriod,
      locationsCount,
      teachersCount,
      classTypesCount,
    ] = await runDbQueries([
      () => db.client.count({ where: { studioId, isActive: true } }),
      () => db.client.count({ where: { studioId } }),
      () => db.booking.count({ where: { studioId } }),
      () =>
        db.booking.count({
          where: {
            studioId,
            status: { not: "CANCELLED" },
            classSession: {
              ...classSessionLocationFilter,
              startTime: {
                gte: selectedRangeStart,
                lt: selectedRangeEnd,
              },
            },
          },
        }),
      () =>
        db.booking.count({
          where: {
            studioId,
            status: { in: OCCUPIED_BOOKING_STATUSES },
            createdAt: { gte: startOfToday, lt: endOfToday },
            ...(selectedLocation ? { classSession: classSessionLocationFilter } : {}),
          },
        }),
      () =>
        db.client.count({
          where: {
            studioId,
            createdAt: {
              gte: selectedRangeStart,
              lt: selectedRangeEnd,
            },
          },
        }),
      () => db.location.count({ where: { studioId, isActive: true } }),
      () => db.teacher.count({ where: { studioId, isActive: true } }),
      () => db.classType.count({ where: { studioId } }),
    ])

    const [
      upcomingClasses,
      todayClasses,
      recentBookings,
      classSessionPeriodAggregate,
      churnBookedClientRows,
    ] = await runDbQueries([
      () =>
        db.classSession.findMany({
          where: {
            studioId,
            ...classSessionLocationFilter,
            startTime: { gte: now },
          },
          select: {
            id: true,
            startTime: true,
            endTime: true,
            capacity: true,
            classType: { select: { id: true, name: true } },
            teacher: { select: { user: { select: { firstName: true, lastName: true } } } },
            location: { select: { id: true, name: true } },
            _count: {
              select: {
                bookings: {
                  where: { status: { in: OCCUPIED_BOOKING_STATUSES } },
                },
              },
            },
          },
          orderBy: { startTime: "asc" },
          take: 5,
        }),
      () =>
        db.classSession.findMany({
          where: {
            studioId,
            ...classSessionLocationFilter,
            startTime: { gte: startOfToday, lt: endOfToday },
          },
          select: {
            id: true,
            startTime: true,
            endTime: true,
            capacity: true,
            classType: { select: { id: true, name: true } },
            teacher: { select: { user: { select: { firstName: true, lastName: true } } } },
            location: { select: { id: true, name: true } },
            _count: {
              select: {
                bookings: {
                  where: { status: { in: OCCUPIED_BOOKING_STATUSES } },
                },
              },
            },
          },
          orderBy: { startTime: "asc" },
        }),
      () =>
        db.booking.findMany({
          where: {
            studioId,
            ...(selectedLocation ? { classSession: classSessionLocationFilter } : {}),
          },
          select: {
            id: true,
            status: true,
            createdAt: true,
            client: { select: { id: true, firstName: true, lastName: true } },
            classSession: {
              select: {
                id: true,
                startTime: true,
                classType: { select: { name: true } },
                location: { select: { name: true } },
              },
            },
          },
          orderBy: { createdAt: "desc" },
          take: 8,
        }),
      () =>
        db.classSession.aggregate({
          where: {
            studioId,
            ...classSessionLocationFilter,
            startTime: {
              gte: selectedRangeStart,
              lt: selectedRangeEnd,
            },
          },
          _count: { _all: true },
          _sum: { capacity: true },
        }),
      () =>
        db.booking.findMany({
          where: {
            studioId,
            status: { not: "CANCELLED" },
            classSession: {
              ...classSessionLocationFilter,
              startTime: { gte: thirtyDaysAgo },
            },
          },
          distinct: ["clientId"],
          select: { clientId: true },
        }),
    ])

    const activeClientsWithRecentBookings = churnBookedClientRows.length
    const churnRate =
      totalClients > 0 ? ((totalClients - activeClientsWithRecentBookings) / totalClients * 100).toFixed(1) : "0.0"

    const todayTotalCapacity = todayClasses.reduce((sum, c) => sum + c.capacity, 0)
    const todayTotalBookings = todayClasses.reduce((sum, c) => sum + c._count.bookings, 0)
    const todayFillRate = todayTotalCapacity > 0 ? Math.round((todayTotalBookings / todayTotalCapacity) * 100) : 0

    const reportPeriodCapacity = classSessionPeriodAggregate._sum.capacity ?? 0
    const reportPeriodBookings = periodBookings
    const reportPeriodFillRate = reportPeriodCapacity > 0 ? Math.round((reportPeriodBookings / reportPeriodCapacity) * 100) : 0

    const periodDuration = selectedRangeEnd.getTime() - selectedRangeStart.getTime()
    const previousPeriodStart = new Date(selectedRangeStart.getTime() - periodDuration)
    const previousPeriodEnd = selectedRangeStart
    const atRiskClientWhere = {
      studioId,
      isActive: true,
      bookings: {
        some: {
          status: { not: "CANCELLED" as const },
          ...(selectedLocation ? { classSession: classSessionLocationFilter } : {}),
        },
        none: {
          status: { not: "CANCELLED" as const },
          classSession: {
            ...classSessionLocationFilter,
            startTime: { gte: atRiskWindowStart },
          },
        },
      },
    }

    const [atRiskClientsCount, atRiskClients, revenueInputs] = await runDbQueries([
      () => db.client.count({ where: atRiskClientWhere }),
      () => db.client.findMany({
        where: atRiskClientWhere,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          isActive: true,
          createdAt: true,
        },
        take: 5,
        orderBy: { createdAt: "desc" },
      }),
      () => runDbQueries([
        () =>
          db.payment.findMany({
            where: {
              studioId,
              createdAt: { gte: selectedRangeStart, lt: selectedRangeEnd },
              status: { notIn: ["FAILED", "PENDING", "PROCESSING"] },
              merchOrder: null,
              ...paymentLocationFilter,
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
              createdAt: { gte: previousPeriodStart, lt: previousPeriodEnd },
              status: { notIn: ["FAILED", "PENDING", "PROCESSING"] },
              merchOrder: null,
              ...paymentLocationFilter,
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
    ])

    const [
      thisPeriodStandalonePayments,
      previousPeriodStandalonePayments,
    ] = revenueInputs

    const standaloneRevenue = thisPeriodStandalonePayments.reduce((sum, payment) => {
      const amount = standalonePaymentRevenue(payment, "net")
      return sum + convertReportCurrency(amount, payment.currency, displayCurrency)
    }, 0)

    const previousStandaloneRevenue = previousPeriodStandalonePayments.reduce((sum, payment) => {
      const amount = standalonePaymentRevenue(payment, "net")
      return sum + convertReportCurrency(amount, payment.currency, displayCurrency)
    }, 0)

    const periodRevenue = standaloneRevenue

    const previousPeriodRevenue = previousStandaloneRevenue

    const revenuePercentChange =
      previousPeriodRevenue > 0 ? ((periodRevenue - previousPeriodRevenue) / previousPeriodRevenue) * 100 : periodRevenue > 0 ? 100 : 0

    return {
      studioCurrency: displayCurrency,
      currencyOptions,
      locationOptions,
      stats: {
        monthlyRevenue: periodRevenue,
        revenueChange: Math.round(revenuePercentChange * 10) / 10,
        activeClients: clientCount,
        newClientsThisWeek: newClientsInPeriod,
        weekBookings: periodBookings,
        todayBookings,
        atRiskClientsCount,
        churnRate,
      },
      todayOverview: {
        classCount: todayClasses.length,
        bookingsCount: todayTotalBookings,
        fillRate: todayFillRate,
      },
      todayClasses: todayClasses.map((c) => ({
        id: c.id,
        startTime: c.startTime,
        endTime: c.endTime,
        capacity: c.capacity,
        classType: { id: c.classType.id, name: c.classType.name, color: null },
        teacher: { user: { firstName: c.teacher.user.firstName, lastName: c.teacher.user.lastName } },
        location: { id: c.location.id, name: c.location.name },
        _count: { bookings: c._count.bookings },
      })),
      upcomingClasses: upcomingClasses.map((c) => ({
        id: c.id,
        startTime: c.startTime,
        endTime: c.endTime,
        capacity: c.capacity,
        classType: { id: c.classType.id, name: c.classType.name, color: null },
        teacher: { user: { firstName: c.teacher.user.firstName, lastName: c.teacher.user.lastName } },
        location: { id: c.location.id, name: c.location.name },
        _count: { bookings: c._count.bookings },
      })),
      recentBookings: recentBookings.map((b) => ({
        id: b.id,
        status: b.status,
        createdAt: b.createdAt,
        client: { id: b.client.id, firstName: b.client.firstName, lastName: b.client.lastName },
        classSession: {
          id: b.classSession.id,
          startTime: b.classSession.startTime,
          classType: { name: b.classSession.classType.name },
          location: { name: b.classSession.location.name },
        },
      })),
      atRiskClients: atRiskClients.map((c) => ({
        id: c.id,
        firstName: c.firstName,
        lastName: c.lastName,
        email: c.email,
        phone: c.phone,
        isActive: c.isActive,
        createdAt: c.createdAt,
      })),
      studioStats: {
        locations: locationsCount,
        teachers: teachersCount,
        classTypes: classTypesCount,
        totalClients,
        totalBookings: bookingCount,
      },
      reportDatapoints: [
        {
          id: "revenueGrowth",
          title: "Revenue Growth",
          value: `${revenuePercentChange > 0 ? "+" : ""}${Math.round(revenuePercentChange * 10) / 10}%`,
          description: "",
        },
        {
          id: "avgFillRate",
          title: "Avg Fill Rate",
          value: `${reportPeriodFillRate}%`,
          description: "",
        },
        {
          id: "classesThisMonth",
          title: "Classes in Period",
          value: classSessionPeriodAggregate._count._all,
          description: "Report datapoint",
        },
        {
          id: "totalClients",
          title: "Total Clients",
          value: totalClients,
          description: "Report datapoint",
        },
        {
          id: "bookingsThisMonth",
          title: "Bookings in Period",
          value: reportPeriodBookings,
          description: "Report datapoint",
        },
        {
          id: "activeTeachers",
          title: "Active Teachers",
          value: teachersCount,
          description: "Report datapoint",
        },
      ],
      studioTimezone,
    }
  },
  ["studio-dashboard-snapshot"],
  { revalidate: 15 }
)

export default async function StudioDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const session = await getSession()

  if (!session?.user?.studioId) {
    redirect("/login")
  }

  const studioId = session.user.studioId

  const now = new Date()
  const resolvedSearchParams = await searchParams
  const selectedCurrency = resolveDashboardCurrency(resolvedSearchParams)
  const selectedLocationId = resolveDashboardLocation(resolvedSearchParams)
  const dashboardTimeZone = await resolveStudioReportTimeZone(
    studioId,
    searchParamsRecordToUrlSearchParams(resolvedSearchParams)
  )
  const selectedRange = resolveDashboardRange(now, resolvedSearchParams, dashboardTimeZone)
  const getGreeting = () => {
    const hour = now.getHours()
    if (hour < 12) return "Good morning"
    if (hour < 17) return "Good afternoon"
    return "Good evening"
  }

  const [snapshot, moduleAccess] = await Promise.all([
    getCachedStudioDashboardSnapshot(
      studioId,
      selectedRange.key,
      selectedRange.startDate.toISOString(),
      selectedRange.endDate.toISOString(),
      selectedRange.currentDayStart.toISOString(),
      selectedRange.currentDayEnd.toISOString(),
      dashboardTimeZone,
      selectedCurrency,
      selectedLocationId
    ),
    getStudioModuleAccess(studioId),
  ])

  const dashboardData: DashboardData = {
    ...snapshot,
    greeting: getGreeting(),
    currentDate: now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }),
    currency: snapshot.studioCurrency,
    selectedCurrency: selectedCurrency || snapshot.studioCurrency,
    currencyOptions: snapshot.currencyOptions,
    selectedLocationId: selectedLocationId || "all",
    locationOptions: snapshot.locationOptions,
    timezone: snapshot.studioTimezone,
    selectedRange: {
      key: selectedRange.key,
      label: selectedRange.label,
      compareLabel: selectedRange.compareLabel,
      startDate: selectedRange.startDateISO,
      endDate: selectedRange.endDateISO,
    },
    reportDatapoints: snapshot.reportDatapoints.map((datapoint) => {
      switch (datapoint.id) {
        case "revenueGrowth":
          return { ...datapoint, description: `vs ${selectedRange.compareLabel}` }
        case "avgFillRate":
        case "classesThisMonth":
        case "bookingsThisMonth":
          return { ...datapoint, description: selectedRange.label }
        default:
          return datapoint
      }
    }),
    moduleAccess: {
      reportsEnabled: moduleAccess.reportsEnabled,
      inboxEnabled: moduleAccess.inboxEnabled,
      marketingEnabled: moduleAccess.marketingEnabled,
    },
  }

  return <DashboardView data={dashboardData} linkPrefix="/studio" />
}
