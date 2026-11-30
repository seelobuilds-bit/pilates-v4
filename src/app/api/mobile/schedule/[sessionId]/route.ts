import { BookingStatus } from "@prisma/client"
import { bookingClassPhoto, classPlacePriceForDisplay, DEFAULT_BOOKING_PHOTO_DISPLAY, parseStudioBookingFlowConfig } from "@/lib/booking-flow-config"
import { formatPublicAvailability } from "@/lib/public-booking-availability"
import { NextRequest, NextResponse } from "next/server"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import { teacherVisibleClientPhone } from "@/lib/teacher-client-contact"
import { instructorBookingChangesAllowed } from "@/lib/staff-booking-move"
import { getClientCreditBalance } from "@/lib/location-scoped-credits"
import { resolveFutureMembershipBookingReservation } from "@/lib/client-booking-plans"
import { isBackupStripeRequestedForStudio } from "@/lib/stripe-payment-processor"
import {
  listAvailablePaymentRoutes,
  paymentLocationScopeKey,
} from "@/lib/payments/payment-routing"
import { loadBookingPageFeatures } from "@/lib/booking-page-features"
import { classEventSettingsFromConfig, eventShowsDescription } from "@/lib/class-event-settings"
import { applyEventToMobileBookingAction } from "@/lib/mobile-event-booking-action"
import { paymentProviderRuntimeEnvironment } from "@/lib/payments/provider-platform-runtime"
import {
  PAYMENT_ROUTE_CANDIDATE_INCLUDE,
  toPaymentRouteCandidate,
} from "@/lib/payments/payment-routing-service"

type BookingCounter = {
  pending: number
  confirmed: number
  completed: number
  cancelled: number
  noShow: number
}

function createBookingCounter(): BookingCounter {
  return {
    pending: 0,
    confirmed: 0,
    completed: 0,
    cancelled: 0,
    noShow: 0,
  }
}

function incrementCounter(counter: BookingCounter, status: BookingStatus) {
  if (status === "PENDING") counter.pending += 1
  else if (status === "CONFIRMED") counter.confirmed += 1
  else if (status === "COMPLETED") counter.completed += 1
  else if (status === "CANCELLED") counter.cancelled += 1
  else if (status === "NO_SHOW") counter.noShow += 1
}

function resolveClientBookingAction(params: {
  classStartsInFuture: boolean
  remainingSpots: number
  classPrice: number
  clientCredits: number
  futureMembershipCreditAvailable: boolean
  futureMembershipPlanId: string | null
  providerCheckoutConfigured: boolean
  isEvent?: boolean
  eventCreditsCanPay?: boolean
  hasActiveBooking: boolean
}) {
  const isFreeClass = params.classPrice <= 0
  const isPaidClass = params.classPrice > 0
  const shouldUseFutureMembershipCredit =
    params.clientCredits <= 0 && params.futureMembershipCreditAvailable
  const hasCredits = params.clientCredits > 0 || shouldUseFutureMembershipCredit
  const canBook =
    params.classStartsInFuture && params.remainingSpots > 0 && !params.hasActiveBooking && (isFreeClass || hasCredits)
  const canCheckoutOnWeb =
    params.classStartsInFuture && isPaidClass && params.remainingSpots > 0 && !params.hasActiveBooking && !hasCredits

  return applyEventToMobileBookingAction({
    availableCredits: params.clientCredits,
    futureMembershipCreditAvailable: params.futureMembershipCreditAvailable,
    futureMembershipPlanId:
      canBook && isPaidClass && shouldUseFutureMembershipCredit
        ? params.futureMembershipPlanId
        : null,
    canBook,
    canCheckoutOnWeb,
    canCheckoutInApp: canCheckoutOnWeb && params.providerCheckoutConfigured,
    bookingActionLabel:
      canBook && isPaidClass
        ? "Book with 1 credit"
        : canCheckoutOnWeb
          ? "Book class"
          : canBook
            ? "Book free"
            : null,
    bookingActionDescription:
      canBook && isPaidClass
        ? shouldUseFutureMembershipCredit
          ? "This class can use 1 credit from your next membership period. If that renewal payment fails, the booking will be released."
          : `${params.clientCredits} class credit${params.clientCredits === 1 ? "" : "s"} available. This booking will use 1 credit.`
        : canCheckoutOnWeb
          ? `${params.clientCredits} credits at this location. Pay for this class or choose a membership or class pack.`
          : canBook && isFreeClass
            ? "Free class — no credits or card payment needed."
            : null,
  }, {
    isEvent: params.isEvent === true,
    creditsCanPay: params.eventCreditsCanPay === true,
    open: params.classStartsInFuture && params.remainingSpots > 0 && !params.hasActiveBooking,
  })
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded
    const studio = auth.studio
    const moduleAccess = decoded.role === "TEACHER" ? await getStudioModuleAccess(studio.id) : null

    if (decoded.role === "TEACHER" && !decoded.teacherId) {
      return NextResponse.json({ error: "Teacher account is missing teacher scope" }, { status: 403 })
    }

    const { sessionId } = await params
    const session = await db.classSession.findFirst({
      where: {
        id: sessionId,
        studioId: studio.id,
        ...(decoded.role === "TEACHER" && decoded.teacherId ? { teacherId: decoded.teacherId } : {}),
      },
      select: {
        id: true,
        startTime: true,
        endTime: true,
        capacity: true,
        notes: true,
        classType: {
          select: {
            id: true,
            name: true,
            description: true,
            duration: true,
            price: true,
            bookingFlowConfig: true,
            imageUrl: true,
          },
        },
        teacher: {
          select: {
            id: true,
            user: {
              select: {
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
        location: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
            zipCode: true,
            imageUrl: true,
          },
        },
        _count: {
          select: {
            bookings: {
              where: {
                status: {
                  in: ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"],
                },
              },
            },
          },
        },
        bookings: {
          where:
            decoded.role === "CLIENT"
              ? { clientId: decoded.clientId || decoded.sub }
              : undefined,
          orderBy: {
            createdAt: "desc",
          },
          take: decoded.role === "CLIENT" ? 20 : 200,
          select: {
            id: true,
            clientId: true,
            status: true,
            paidAmount: true,
            createdAt: true,
            cancelledAt: true,
            client: {
              select: {
                firstName: true,
                lastName: true,
                email: true,
                phone: true,
              },
            },
          },
        },
      },
    })

    if (!session) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 })
    }

    const bookingSummary = createBookingCounter()
    for (const booking of session.bookings) {
      incrementCounter(bookingSummary, booking.status)
    }

    const bookedCount = session._count.bookings
    const remainingSpots = Math.max(session.capacity - bookedCount, 0)
    const waitlistCount = await db.waitlist.count({
      where: {
        classSessionId: session.id,
        studioId: studio.id,
        OR: [
          { status: "WAITING" },
          {
            status: "NOTIFIED",
            expiresAt: { gt: new Date() },
          },
        ],
      },
    })

    const studioSummary = toMobileStudioSummary(studio)

    const basePayload = {
      role: decoded.role,
      studio: studioSummary,
      session: {
        id: session.id,
        startTime: session.startTime.toISOString(),
        endTime: session.endTime.toISOString(),
        capacity: session.capacity,
        bookedCount,
        remainingSpots,
        waitlistCount,
        notes: session.notes,
        classType: {
          id: session.classType.id,
          name: session.classType.name,
          // Members don't see an event's description when the studio unticked "Show the description".
          description:
            decoded.role === "CLIENT" && !eventShowsDescription(classEventSettingsFromConfig(session.classType.bookingFlowConfig))
              ? null
              : session.classType.description,
          duration: session.classType.duration,
          // An event shows its own price.
          price: classPlacePriceForDisplay({ classType: session.classType, location: session.location }),
        },
        teacher: {
          id: session.teacher.id,
          firstName: session.teacher.user.firstName,
          lastName: session.teacher.user.lastName,
          email: session.teacher.user.email,
        },
        location: {
          id: session.location.id,
          name: session.location.name,
          address: session.location.address,
          city: session.location.city,
          state: session.location.state,
          zipCode: session.location.zipCode,
        },
        bookingSummary,
      },
    }

    if (decoded.role === "CLIENT") {
      const clientId = decoded.clientId || decoded.sub
      const [clientCredits, futureMembershipCredit, providerRoutes, appConfig, activeWaitlist] =
        await Promise.all([
          getClientCreditBalance(db, {
            studio,
            studioId: studio.id,
            clientId,
            locationId: session.location.id,
          }),
          resolveFutureMembershipBookingReservation(db, {
            studio,
            studioId: studio.id,
            clientId,
            locationId: session.location.id,
            classStartTime: session.startTime,
          }),
          db.paymentRoute.findMany({
            where: {
              studioId: studio.id,
              locationId: session.location.id,
              locationScopeKey: paymentLocationScopeKey(session.location.id),
              purpose: "ON_SESSION",
              environment: paymentProviderRuntimeEnvironment(),
            },
            include: PAYMENT_ROUTE_CANDIDATE_INCLUDE,
          }),
          db.studioAppConfig.findUnique({
            where: { studioId: studio.id },
            select: { bookingFlowConfig: true },
          }),
          db.waitlist.findFirst({
            where: {
              studioId: studio.id,
              clientId,
              classSessionId: session.id,
              status: { in: ["WAITING", "NOTIFIED"] },
            },
            select: { id: true, status: true, position: true },
          }),
        ])
      const bookingSettings = parseStudioBookingFlowConfig(appConfig?.bookingFlowConfig).normal
      // A group booking is several rows; an active space wins over a cancelled one.
      const clientBookings = session.bookings.filter((booking) => booking.clientId === clientId)
      const clientBooking =
        clientBookings.find((booking) => booking.status !== "CANCELLED" && booking.status !== "NO_SHOW") ||
        clientBookings[0] ||
        null
      const classStartsInFuture = session.startTime > new Date()
      const hasActiveBooking =
        !!clientBooking && clientBooking.status !== "CANCELLED" && clientBooking.status !== "NO_SHOW"
      const providerCheckoutConfigured = Boolean(
        isBackupStripeRequestedForStudio(studio) ||
          listAvailablePaymentRoutes(
            providerRoutes.map(toPaymentRouteCandidate)
          ).length
      )
      // Events: their own price only (paid on the web booking page); credits only when allowed.
      const event = classEventSettingsFromConfig(session.classType.bookingFlowConfig)
      const creditsBlocked = event.isEvent && !event.creditsCanPay
      const bookingAction = resolveClientBookingAction({
        classStartsInFuture,
        remainingSpots,
        classPrice: classPlacePriceForDisplay({ classType: session.classType, location: session.location }),
        clientCredits: creditsBlocked ? 0 : clientCredits,
        futureMembershipCreditAvailable: !creditsBlocked && Boolean(futureMembershipCredit),
        futureMembershipPlanId: creditsBlocked ? null : futureMembershipCredit?.planId || null,
        providerCheckoutConfigured: !event.isEvent && providerCheckoutConfigured,
        isEvent: event.isEvent,
        eventCreditsCanPay: event.creditsCanPay,
        hasActiveBooking,
      })

      // Class and studio photos for members while the studio's own look (booking.studioBranding) is on.
      const showStudioPhotos = await isStudioFeatureOn(studio.id, "booking.studioBranding")
      // The studio may choose no photos for events, studios or classes (Booking page settings).
      const photoDisplay = bookingSettings.photoDisplay ?? DEFAULT_BOOKING_PHOTO_DISPLAY
      return NextResponse.json({
        ...basePayload,
        session: {
          ...basePayload.session,
          classType: {
            ...basePayload.session.classType,
            name: bookingSettings.hideClassTypeNames ? "Class" : basePayload.session.classType.name,
            ...(showStudioPhotos ? { imageUrl: bookingClassPhoto(session.classType.imageUrl, photoDisplay, event.isEvent) } : {}),
          },
          location: {
            ...basePayload.session.location,
            ...(showStudioPhotos ? { imageUrl: photoDisplay.locations ? session.location.imageUrl ?? null : null } : {}),
          },
          teacher: {
            ...basePayload.session.teacher,
            firstName: bookingSettings.hideTeacherNames ? "Instructor" : basePayload.session.teacher.firstName,
            lastName: bookingSettings.hideTeacherNames ? "" : basePayload.session.teacher.lastName,
          },
        },
        bookingSettings: {
          defaultPublicView: bookingSettings.defaultPublicView,
          publicViewToggleEnabled: bookingSettings.publicViewToggleEnabled,
          buyCreditsOnlyEnabled: bookingSettings.buyCreditsOnlyEnabled,
          publicAvailabilityDisplay: bookingSettings.publicAvailabilityDisplay,
          lowAvailabilityThreshold: bookingSettings.lowAvailabilityThreshold,
          ...(await loadBookingPageFeatures(studio.id)),
        },
        remainingSpots,
        availabilityLabel: formatPublicAvailability({
          spotsLeft: remainingSpots,
          capacity: session.capacity,
          display: bookingSettings.publicAvailabilityDisplay,
          lowAvailabilityThreshold: bookingSettings.lowAvailabilityThreshold,
        }),
        canJoinWaitlist: !hasActiveBooking && classStartsInFuture && remainingSpots === 0 && !activeWaitlist,
        waitlist: hasActiveBooking ? null : activeWaitlist,
        clientBooking: clientBooking
          ? {
              id: clientBooking.id,
              status: clientBooking.status,
              paidAmount: clientBooking.paidAmount,
              createdAt: clientBooking.createdAt.toISOString(),
              cancelledAt: clientBooking.cancelledAt?.toISOString() || null,
            }
          : null,
        ...bookingAction,
      })
    }

    // Owners can always take someone out of a class or move them; teachers when the studio allows it
    // (Features & rules > Timetable > "Instructors can cancel and move clients").
    const canChangeBookings =
      session.startTime > new Date() &&
      (decoded.role === "OWNER" || (decoded.role === "TEACHER" && (await instructorBookingChangesAllowed(studio.id))))

    return NextResponse.json({
      ...basePayload,
      canChangeBookings,
      recentBookings: session.bookings.map((booking) => ({
        id: booking.id,
        status: booking.status,
        paidAmount: booking.paidAmount,
        createdAt: booking.createdAt.toISOString(),
        cancelledAt: booking.cancelledAt?.toISOString() || null,
        client: {
          id: booking.clientId,
          firstName: booking.client.firstName,
          lastName: booking.client.lastName,
          email: decoded.role === "TEACHER" && moduleAccess?.teacherInboxEnabled === false ? "" : booking.client.email,
          // A teacher only ever reaches their own class here, so everyone listed booked with them.
          phone:
            decoded.role === "TEACHER"
              ? teacherVisibleClientPhone(booking.client.phone, {
                  teacherInboxEnabled: moduleAccess?.teacherInboxEnabled === true,
                  bookedWithTeacher: true,
                })
              : booking.client.phone?.trim() || null,
        },
      })),
    })
  } catch (error) {
    console.error("Mobile schedule session detail error:", error)
    return NextResponse.json({ error: "Failed to load schedule session detail" }, { status: 500 })
  }
}
