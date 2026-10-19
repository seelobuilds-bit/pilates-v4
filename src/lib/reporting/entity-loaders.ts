import { db } from "@/lib/db"
import { ABANDONED_CHECKOUT_FAILURE_MESSAGE } from "@/lib/abandoned-checkout-payments"
import { buildClassTypeEntityStats } from "@/lib/reporting/class-type-entity"
import { buildClientEntityStats, mapClientCommunications } from "@/lib/reporting/client-entity"
import { buildLocationEntityStats } from "@/lib/reporting/location-entity"
import { buildTeacherEntityReportSummary } from "@/lib/reporting/teacher-entity"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import { resolveStudioTimeZone } from "@/lib/timezone"
import { publicTeacherSelect, withoutLoginSecrets } from "@/lib/teacher-public-select"

function pickMostCommonCurrency(
  currencyCounts: Array<{ currency: string; _count: { currency: number } }>,
  fallbackCurrency: string | null | undefined
) {
  const winner = currencyCounts
    .filter((entry) => entry.currency)
    .sort((a, b) => b._count.currency - a._count.currency)[0]

  return winner?.currency || fallbackCurrency || "usd"
}

export async function loadTeacherEntityReport(args: {
  studioId: string
  teacherId: string
  startDate: Date
  endDate: Date
  includeScheduleClasses?: boolean
}) {
  const teacher = await db.teacher.findFirst({
    where: {
      id: args.teacherId,
      studioId: args.studioId,
    },
    include: {
      user: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
        },
      },
      classSessions: {
        where: {
          startTime: { gte: new Date() },
        },
        orderBy: { startTime: "asc" },
        take: 5,
        include: {
          classType: { select: { name: true } },
          location: { select: { name: true } },
          _count: { select: { bookings: true } },
        },
      },
      _count: {
        select: { classSessions: true },
      },
    },
  })

  if (!teacher) {
    return null
  }

  const monthlyWindowStart = new Date(args.endDate)
  monthlyWindowStart.setMonth(monthlyWindowStart.getMonth() - 2)
  monthlyWindowStart.setDate(1)
  monthlyWindowStart.setHours(0, 0, 0, 0)

  const monthlyWindowEnd = new Date(args.endDate)
  monthlyWindowEnd.setMonth(monthlyWindowEnd.getMonth() + 4)
  monthlyWindowEnd.setDate(1)
  monthlyWindowEnd.setHours(0, 0, 0, 0)

  const [reportClassSessions, reportBookings, monthlyClassSessions, scheduleClasses, approvedReviews] = await Promise.all([
    db.classSession.findMany({
      where: {
        teacherId: teacher.id,
        studioId: args.studioId,
        startTime: {
          gte: args.startDate,
          lte: args.endDate,
        },
      },
      include: {
        classType: { select: { name: true } },
        location: { select: { name: true } },
        _count: { select: { bookings: true } },
      },
      orderBy: { startTime: "desc" },
    }),
    db.booking.findMany({
      where: {
        studioId: args.studioId,
        classSession: {
          teacherId: teacher.id,
          startTime: {
            gte: args.startDate,
            lte: args.endDate,
          },
        },
      },
      include: {
        payment: {
          select: {
            status: true,
          },
        },
        classSession: {
          include: {
            classType: { select: { name: true, price: true } },
            location: { select: { name: true } },
          },
        },
        client: {
          select: { firstName: true, lastName: true },
        },
      },
      orderBy: [
        { classSession: { startTime: "desc" } },
        { createdAt: "desc" },
      ],
    }),
    db.classSession.findMany({
      where: {
        teacherId: teacher.id,
        studioId: args.studioId,
        startTime: {
          gte: monthlyWindowStart,
          lt: monthlyWindowEnd,
        },
      },
      select: {
        startTime: true,
        classType: { select: { name: true, price: true } },
        location: { select: { name: true } },
      },
      orderBy: { startTime: "desc" },
    }),
    args.includeScheduleClasses
      ? db.classSession.findMany({
          where: {
            teacherId: teacher.id,
            studioId: args.studioId,
          },
          include: {
            classType: { select: { name: true } },
            location: { select: { name: true } },
            _count: { select: { bookings: true } },
          },
          orderBy: { startTime: "desc" },
        })
      : Promise.resolve(undefined),
    db.teacherReview.findMany({
      where: {
        studioId: args.studioId,
        teacherId: teacher.id,
        status: "APPROVED",
        rating: { not: null },
        publishedAt: { not: null },
      },
      include: {
        client: {
          select: {
            firstName: true,
            lastName: true,
          },
        },
      },
      orderBy: [{ publishedAt: "desc" }, { submittedAt: "desc" }],
      take: 8,
    }),
  ])

  const { stats, extendedStats } = buildTeacherEntityReportSummary({
    reportClassSessions,
    reportBookings,
    allClassSessions: monthlyClassSessions,
    approvedReviews,
    endDate: args.endDate,
  })

  return {
    teacher,
    upcomingClasses: teacher.classSessions,
    scheduleClasses,
    stats,
    extendedStats,
  }
}

export async function loadClientEntityReport(args: {
  studioId: string
  clientId: string
  startDate: Date
  endDate: Date
}) {
  const clientRow = await db.client.findFirst({
    where: {
      id: args.clientId,
      studioId: args.studioId,
    },
  })

  if (!clientRow) {
    return null
  }
  // The report goes to the browser, so it never carries the client's password hash or reset link.
  const client = withoutLoginSecrets(clientRow)

  const [recentBookings, totalNonCancelledBookings, reportBookings, reportPayments, messages, notes, bookingPlans, vaultEnrollments, vaultSubscriptions, vaultBundleSubscriptions, merchOrders, payments, locationCreditBalances, studio] = await Promise.all([
    db.booking.findMany({
      where: {
        clientId: client.id,
        studioId: args.studioId,
      },
      include: {
        payment: {
          select: {
            currency: true,
          },
        },
        classSession: {
          include: {
            classType: true,
            teacher: { select: publicTeacherSelect },
            location: true,
          },
        },
      },
      orderBy: [
        { classSession: { startTime: "desc" } },
        { createdAt: "desc" },
      ],
      take: 20,
    }),
    db.booking.count({
      where: {
        clientId: client.id,
        studioId: args.studioId,
        status: { not: "CANCELLED" },
      },
    }),
    db.booking.findMany({
      where: {
        clientId: client.id,
        studioId: args.studioId,
        OR: [
          {
            classSession: {
              startTime: {
                gte: args.startDate,
                lte: args.endDate,
              },
            },
          },
          {
            status: "CANCELLED",
            cancelledAt: {
              gte: args.startDate,
              lte: args.endDate,
            },
          },
          {
            status: "CANCELLED",
            cancelledAt: null,
            updatedAt: {
              gte: args.startDate,
              lte: args.endDate,
            },
          },
        ],
      },
      include: {
        payment: {
          select: {
            status: true,
            refundedAmount: true,
            refundedAt: true,
            currency: true,
            refunds: {
              select: {
                amountMinor: true,
                status: true,
                completedAt: true,
              },
            },
          },
        },
        creditLedger: {
          select: {
            delta: true,
            reason: true,
            source: true,
            createdAt: true,
            clientCreditGrant: {
              select: { title: true, kind: true },
            },
            clientBookingPlan: {
              select: { title: true, kind: true },
            },
          },
        },
        classSession: {
          include: {
            classType: true,
            teacher: { select: publicTeacherSelect },
            location: true,
          },
        },
      },
      orderBy: [
        { classSession: { startTime: "desc" } },
        { createdAt: "desc" },
      ],
    }),
    db.payment.findMany({
      where: {
        studioId: args.studioId,
        clientId: client.id,
        createdAt: {
          gte: args.startDate,
          lte: args.endDate,
        },
      },
      select: {
        id: true,
        amount: true,
        currency: true,
        status: true,
        refundedAmount: true,
        refunds: {
          select: {
            amountMinor: true,
            status: true,
          },
        },
        description: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    }),
    db.message.findMany({
      where: {
        studioId: args.studioId,
        clientId: client.id,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        channel: true,
        direction: true,
        subject: true,
        body: true,
        createdAt: true,
      },
    }),
    db.clientNote.findMany({
      where: {
        studioId: args.studioId,
        clientId: client.id,
      },
      orderBy: { createdAt: "desc" },
    }),
    db.clientBookingPlan.findMany({
      where: {
        studioId: args.studioId,
        clientId: client.id,
      },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    }),
    db.vaultEnrollment.findMany({
      where: {
        clientId: client.id,
      },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            price: true,
            currency: true,
            studioId: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
    db.vaultSubscriber.findMany({
      where: {
        clientId: client.id,
        plan: {
          studioId: args.studioId,
        },
      },
      include: {
        plan: {
          select: {
            id: true,
            name: true,
            audience: true,
            monthlyPrice: true,
            quarterlyPrice: true,
            yearlyPrice: true,
            currency: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
    db.vaultBundleSubscription.findMany({
      where: {
        clientId: client.id,
        bundle: {
          studioId: args.studioId,
        },
      },
      include: {
        bundle: {
          select: {
            id: true,
            title: true,
            price: true,
            currency: true,
            subscriptionInterval: true,
          },
        },
      },
      orderBy: { startedAt: "desc" },
    }),
    db.merchOrder.findMany({
      where: {
        clientId: client.id,
        store: {
          studioId: args.studioId,
        },
      },
      select: {
        id: true,
        orderNumber: true,
        total: true,
        paymentStatus: true,
        paymentMethod: true,
        paymentId: true,
        payment: {
          select: {
            currency: true,
          },
        },
        status: true,
        paidAt: true,
        createdAt: true,
        initiatedByUser: {
          select: {
            firstName: true,
            lastName: true,
          },
        },
        items: {
          select: {
            id: true,
            productName: true,
            variantName: true,
            quantity: true,
            unitPrice: true,
            totalPrice: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
    db.payment.findMany({
      where: {
        studioId: args.studioId,
        clientId: client.id,
        OR: [
          { status: { not: "PENDING" } },
          { origin: { not: "BOOKING" } },
          { bookings: { some: {} } },
          { stripePaymentIntentId: { not: null } },
          { providerTransactionId: { not: null } },
        ],
        // Checkouts closed as abandoned took no money; they are not history.
        // Spelled out with an explicit null branch so FAILED rows without a
        // message are not dropped by SQL NULL comparison.
        AND: [
          {
            OR: [
              { status: { not: "FAILED" } },
              { failureMessage: null },
              { failureMessage: { not: ABANDONED_CHECKOUT_FAILURE_MESSAGE } },
            ],
          },
        ],
      },
      select: {
        id: true,
        amount: true,
        currency: true,
        status: true,
        description: true,
        receiptUrl: true,
        refundedAmount: true,
        refundedAt: true,
        createdAt: true,
        origin: true,
        collectionMethod: true,
        stripePaymentIntentId: true,
        stripeChargeId: true,
        stripeProcessor: true,
        stripeConnectedAccountId: true,
        provider: true,
        providerSessionId: true,
        providerTransactionId: true,
        providerChargeId: true,
        providerAccount: { select: { id: true, label: true, provider: true } },
        providerLocation: { select: { id: true, name: true } },
        initiatedByUser: {
          select: {
            firstName: true,
            lastName: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    db.clientLocationCreditBalance.findMany({
      where: {
        studioId: args.studioId,
        clientId: client.id,
        credits: { gt: 0 },
      },
      include: {
        location: {
          select: { id: true, name: true },
        },
      },
      orderBy: [{ credits: "desc" }],
    }),
    db.studio.findUnique({
      where: { id: args.studioId },
      select: {
        stripeCurrency: true,
        locationScopedCreditsEnabled: true,
        timezone: true,
        country: true,
      },
    }),
  ])

  const creditSummary = studio
    ? await getClientCreditSummary(db, {
        studio,
        studioId: args.studioId,
        clientId: client.id,
      })
    : { locationScoped: false, total: client.credits, balances: [] }
  const visibleCredits = creditSummary.total
  const cachedLocationBalanceById = new Map(
    locationCreditBalances.map((balance) => [balance.location.id, balance])
  )
  const visibleLocationCreditBalances = creditSummary.locationScoped
    ? creditSummary.balances.map((balance) => ({
        id:
          cachedLocationBalanceById.get(balance.locationId)?.id ||
          `grant-balance-${balance.locationId}`,
        credits: balance.credits,
        location: {
          id: balance.locationId,
          name: balance.locationName,
        },
      }))
    : locationCreditBalances
  const visibleClient = visibleCredits === client.credits ? client : { ...client, credits: visibleCredits }
  const communications = mapClientCommunications(messages)
  const stats = {
    ...buildClientEntityStats({
      reportBookings,
      reportPayments,
      endDate: args.endDate,
      credits: visibleCredits,
      displayCurrency: studio?.stripeCurrency || "usd",
      timeZone: resolveStudioTimeZone({
        studioTimeZone: studio?.timezone,
        country: studio?.country,
      }),
    }),
    totalBookings: totalNonCancelledBookings,
  }

  return {
    client: visibleClient,
    bookings: recentBookings,
    stats,
    communications,
    notes,
    legacyStaffNotes: client.staffNotes,
    commerce: {
      bookingPlans,
      vaultEnrollments,
      vaultSubscriptions,
      vaultBundleSubscriptions,
      merchOrders,
      payments,
      locationScopedCreditsEnabled: studio?.locationScopedCreditsEnabled === true,
      locationCreditBalances: visibleLocationCreditBalances,
    },
  }
}

export async function loadClassTypeEntityReport(args: {
  studioId: string
  classTypeId: string
  startDate: Date
  endDate: Date
}) {
  const classType = await db.classType.findFirst({
    where: {
      id: args.classTypeId,
      studioId: args.studioId,
    },
  })

  if (!classType) {
    return null
  }

  const [classSessions, bookings] = await Promise.all([
    db.classSession.findMany({
      where: {
        studioId: args.studioId,
        classTypeId: args.classTypeId,
        startTime: {
          gte: args.startDate,
          lte: args.endDate,
        },
      },
      include: {
        teacher: {
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
        location: {
          select: { name: true, timezone: true },
        },
        _count: {
          select: { bookings: true },
        },
      },
      orderBy: { startTime: "desc" },
    }),
    db.booking.findMany({
      where: {
        studioId: args.studioId,
        classSession: {
          classTypeId: args.classTypeId,
          startTime: {
            gte: args.startDate,
            lte: args.endDate,
          },
        },
      },
      include: {
        payment: {
          select: {
            status: true,
          },
        },
        classSession: {
          include: {
            location: { select: { name: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
  ])

  const stats = buildClassTypeEntityStats({
    classSessions,
    bookings,
    classPrice: classType.price,
    endDate: args.endDate,
  })

  return {
    classType,
    stats,
    locationIds: Array.from(new Set(classSessions.map((session) => session.locationId))),
    teacherIds: Array.from(new Set(classSessions.map((session) => session.teacherId))),
  }
}

export async function loadLocationEntityReport(args: {
  studioId: string
  locationId: string
  startDate: Date
  endDate: Date
}) {
  const location = await db.location.findFirst({
    where: {
      id: args.locationId,
      studioId: args.studioId,
    },
  })

  if (!location) {
    return null
  }

  const locationPaymentDescriptionMatch = `(${location.name})`

  const [
    classSessions,
    bookings,
    standalonePayments,
    studio,
    locationStripeAccount,
    locationProviderRoute,
    locationCurrencyCounts,
  ] = await Promise.all([
    db.classSession.findMany({
      where: {
        studioId: args.studioId,
        locationId: args.locationId,
        startTime: {
          gte: args.startDate,
          lte: args.endDate,
        },
      },
      include: {
        classType: { select: { name: true } },
        teacher: {
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
        _count: {
          select: { bookings: true },
        },
      },
      orderBy: { startTime: "desc" },
    }),
    db.booking.findMany({
      where: {
        studioId: args.studioId,
        classSession: {
          locationId: args.locationId,
          startTime: {
            gte: args.startDate,
            lte: args.endDate,
          },
        },
      },
      include: {
        client: {
          select: {
            firstName: true,
            lastName: true,
            isActive: true,
          },
        },
        classSession: {
          include: {
            classType: { select: { name: true, price: true } },
          },
        },
        payment: {
          select: {
            status: true,
            currency: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
    db.payment.findMany({
      where: {
        studioId: args.studioId,
        createdAt: {
          gte: args.startDate,
          lte: args.endDate,
        },
        bookings: { none: {} },
        merchOrder: null,
        OR: [
          { locationId: args.locationId },
          {
            description: {
              contains: locationPaymentDescriptionMatch,
              mode: "insensitive",
            },
          },
        ],
      },
      select: {
        id: true,
        amount: true,
        currency: true,
        status: true,
        refundedAmount: true,
        refunds: {
          select: {
            amountMinor: true,
            status: true,
          },
        },
        description: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    }),
    db.studio.findUnique({
      where: { id: args.studioId },
      select: { stripeCurrency: true },
    }),
    db.studioStripeAccount.findFirst({
      where: {
        studioId: args.studioId,
        locationId: args.locationId,
        status: "ACTIVE",
      },
      select: { currency: true },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    }),
    db.paymentRoute.findFirst({
      where: {
        studioId: args.studioId,
        locationId: args.locationId,
        purpose: "ON_SESSION",
        status: "ACTIVE",
      },
      select: { currency: true },
      orderBy: [{ version: "desc" }, { createdAt: "desc" }],
    }),
    db.payment.groupBy({
      by: ["currency"],
      where: {
        studioId: args.studioId,
        bookings: { none: {} },
        merchOrder: null,
        OR: [
          { locationId: args.locationId },
          {
            description: {
              contains: locationPaymentDescriptionMatch,
              mode: "insensitive",
            },
          },
        ],
      },
      _count: {
        currency: true,
      },
    }),
  ])

  const displayCurrency =
    locationProviderRoute?.currency ||
    locationStripeAccount?.currency ||
    pickMostCommonCurrency(locationCurrencyCounts, studio?.stripeCurrency)

  const stats = buildLocationEntityStats({
    classSessions,
    bookings,
    standalonePayments,
    endDate: args.endDate,
    displayCurrency,
    locationTimeZone: location.timezone,
  })

  return {
    location,
    stats,
  }
}
