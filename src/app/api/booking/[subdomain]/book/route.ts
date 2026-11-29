import { NextRequest, NextResponse } from "next/server"
import { randomUUID } from "node:crypto"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { sendBookingConfirmationEmail } from "@/lib/email"
import { lockClassSession } from "@/lib/db-locks"
import { buildStudioAccountUrl } from "@/lib/studio-links"
import { normalizeSocialTrackingCode, trackSocialLinkConversion } from "@/lib/social-tracking"
import {
  createFutureMembershipBookingReservations,
  resolveFutureMembershipBookingReservation,
  triggerClientPackAutoRenew,
} from "@/lib/client-booking-plans"
import {
  expireWaitlistHolds,
  getClassAvailabilityWithWaitlist,
  getValidWaitlistClaim,
} from "@/lib/waitlist"
import {
  calculateBookingFlowPrice,
  isBookingTypeAllowed,
  resolveBookingFlowOffer,
  resolveClassBookingFlowForLocation,
} from "@/lib/booking-flow-config"
import { newCustomersOnlyRuleError } from "@/lib/class-access-check"
import {
  clientHasActiveMembershipForBookingWindow,
  getBookingStartDate,
  getEffectiveMaxAdvanceBookingDays,
  isInstantWithinAdvanceBookingWindow,
} from "@/lib/booking-window"
import { resolveClassSessionTimeZone } from "@/lib/timezone"
import { scheduleAutomationJobsForBookingsCreated } from "@/lib/automation-jobs"
import {
  decrementClientCredits,
  findAutoRenewPackPlanForCreditBalance,
  getClientCreditBalance,
  listSpendableClientCreditGrants,
} from "@/lib/location-scoped-credits"
import { oneClassADayMessage } from "@/lib/one-class-a-day-credits"
import { loadBookingPageFeatures } from "@/lib/booking-page-features"
import { classBookingLinkOpensWindow } from "@/lib/class-booking-link"
import {
  CREDIT_CHOICE_UNAVAILABLE_MESSAGE,
  normalizeCreditGrantChoice,
  pinChosenCreditGrant,
} from "@/lib/booking-credit-choice"
import {
  decideExtraPlace,
  extraPlaceAttendeeName,
  loadClientPlacesInClass,
  nextExtraPlaceSeatNumber,
  parseExtraPlaceRequest,
} from "@/lib/booking-extra-place"
import { waiverBlockForBooking } from "@/lib/studio-waiver"
import { classEventSettingsFromConfig, eventBookingRuleError, skipsBookingWindow } from "@/lib/class-event-settings"
import { loadBookingPaidWith } from "@/lib/booking-paid-with"

// Sprint rules (extra place, chosen credits) that stop a booking with a message for the customer.
class BookingRuleError extends Error {}
import { normalizePromotionCode, promotionErrorResponse, redeemFreeClassPromotion } from "@/lib/promotions"
import { normalizeFreeClassVoucherAttemptId, reserveFreeClassVoucherForBooking } from "@/lib/free-class-voucher"

function normalizeSeatQuantity(value: unknown) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 1
  return Math.min(10, Math.max(1, Math.trunc(parsed)))
}

function normalizeClassSessionQuantities(
  primaryId: unknown,
  idsValue: unknown,
  quantitiesValue: unknown,
  fallbackQuantity: number
) {
  const ids: string[] = []
  const quantities = new Map<string, number>()

  if (typeof primaryId === "string" && primaryId.trim()) ids.push(primaryId.trim())
  if (Array.isArray(idsValue)) {
    ids.push(
      ...idsValue
        .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
        .map((entry) => entry.trim())
    )
  }
  if (Array.isArray(quantitiesValue)) {
    for (const entry of quantitiesValue) {
      if (!entry || typeof entry !== "object") continue
      const classSessionId =
        "classSessionId" in entry && typeof entry.classSessionId === "string"
          ? entry.classSessionId.trim()
          : ""
      if (!classSessionId) continue
      const quantity = normalizeSeatQuantity("quantity" in entry ? entry.quantity : fallbackQuantity)
      ids.push(classSessionId)
      quantities.set(classSessionId, quantity)
    }
  }

  return Array.from(new Set(ids))
    .slice(0, 12)
    .map((classSessionId) => ({
      classSessionId,
      quantity: quantities.get(classSessionId) || fallbackQuantity,
    }))
}

const BOOKING_RULE_ERRORS = new Set([
  "This class does not allow that booking option",
  "This class does not have a matching booking option",
  "This class is outside the studio booking window",
  "Waitlist claims can only book one spot",
  "Please choose classes from the same location for one checkout",
  "This membership is no longer available for future bookings",
  "This class is outside the reserved membership period",
  "The selected next membership credit is no longer available. No other credits were used.",
  "Current credits are available and must be used before next membership credits. Refresh and try again.",
  "Classes from different membership periods must be booked separately",
  "Free and paid classes must be booked separately when using credits",
])

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    
    const studio = await db.studio.findUnique({
      where: { subdomain },
      include: {
        appConfig: {
          select: {
            bookingFlowConfig: true,
          },
        },
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)

    if (!decoded) {
      return NextResponse.json({ error: "Please sign in to book" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const body = await request.json()
    const { classSessionId, bookingType, offerId, packSize, trackingCode, useCredit, waitlistClaimId } = body
    const seatQuantity = normalizeSeatQuantity(body?.quantity)
    const classSessionQuantities = normalizeClassSessionQuantities(
      classSessionId,
      body?.classSessionIds,
      body?.classSessionQuantities,
      seatQuantity
    )
    const classSessionIds = classSessionQuantities.map((entry) => entry.classSessionId)
    if (classSessionIds.length === 0) {
      return NextResponse.json({ error: "Class not found" }, { status: 404 })
    }
    const normalizedTrackingCode = normalizeSocialTrackingCode(trackingCode)
    const shouldUseCredit = useCredit === true
    const bookingFeatures = await loadBookingPageFeatures(studio.id)
    const extraPlaceRequest = parseExtraPlaceRequest(body)
    const chosenCreditGrantId = bookingFeatures.chooseCredits
      ? normalizeCreditGrantChoice(body?.creditGrantId)
      : null
    const windowOpenedByBookingLink = classBookingLinkOpensWindow({
      studioId: studio.id,
      classSessionIds,
      code: body?.bookingLinkCode,
    })
    const waiverBlock = await waiverBlockForBooking({ studioId: studio.id, clientId: decoded.clientId })
    if (waiverBlock) {
      return NextResponse.json(waiverBlock, { status: 409 })
    }
    // A discount code worth the whole class price books the class with no payment.
    const freeClassPromotionCode = normalizePromotionCode(body?.promotionCode)
    const freeClassPromotionAttemptId = normalizeFreeClassVoucherAttemptId(body?.promotionAttemptId)
    if (freeClassPromotionCode && (!freeClassPromotionAttemptId || shouldUseCredit)) {
      return NextResponse.json(
        { error: "Apply the discount code again before booking." },
        { status: 400 }
      )
    }
    // One free-class code use is exactly one place in one class.
    if (
      freeClassPromotionCode &&
      (classSessionQuantities.length !== 1 || classSessionQuantities[0].quantity !== 1)
    ) {
      return NextResponse.json(
        { error: "A free-class code books one place in one class. Please book one class at a time with it.", code: "ONE_PLACE_ONLY" },
        { status: 400 }
      )
    }
    if (
      body.futureMembershipPlanId !== undefined &&
      body.futureMembershipPlanId !== null &&
      typeof body.futureMembershipPlanId !== "string"
    ) {
      return NextResponse.json({ error: "Invalid future membership selection" }, { status: 400 })
    }
    const requestedFutureMembershipPlanId =
      typeof body.futureMembershipPlanId === "string"
        ? body.futureMembershipPlanId.trim() || null
        : null
    if (requestedFutureMembershipPlanId && !shouldUseCredit) {
      return NextResponse.json({ error: "Invalid future membership selection" }, { status: 400 })
    }

    // NOTE: This endpoint is intended for free bookings (no Stripe).
    // Paid bookings must go through the PaymentIntent flow.
    const decision = await db.$transaction(async (tx) => {
      // Lock class session rows to prevent overbooking races.
      for (const id of classSessionIds) {
        await lockClassSession(tx, id)
      }

      const classSessions = await tx.classSession.findMany({
        where: { id: { in: classSessionIds }, studioId: studio.id },
        include: {
          classType: true,
          teacher: { include: { user: true } },
          location: true,
        },
      })
      const orderedClassSessions = classSessionIds
        .map((id) => classSessions.find((session) => session.id === id)!)
        .filter(Boolean)
      const classSession = orderedClassSessions[0]

      if (!classSession || orderedClassSessions.length !== classSessionIds.length) {
        throw new Error("Class not found")
      }
      if (orderedClassSessions.some((session) => session.location.id !== classSession.location.id)) {
        throw new Error("Please choose classes from the same location for one checkout")
      }
      const quantityForSession = (sessionId: string) =>
        classSessionQuantities.find((entry) => entry.classSessionId === sessionId)?.quantity || seatQuantity
      const totalBookedSeats = classSessionQuantities.reduce((sum, entry) => sum + entry.quantity, 0)

      const bookingFlow = resolveClassBookingFlowForLocation({
        studioConfig: studio.appConfig?.bookingFlowConfig,
        classOverride: classSession.classType.bookingFlowConfig,
        locationId: classSession.location.id,
        locationName: classSession.location.name,
      })
      const resolvedBookingType =
        bookingType === "intro" || bookingType === "single" || bookingType === "recurring" || bookingType === "pack"
          ? bookingType
          : bookingFlow.defaultMode

      // Events: their own drop-in price only, credits only when the event allows them.
      const sessionEvents = orderedClassSessions.map((session) => classEventSettingsFromConfig(session.classType.bookingFlowConfig))
      const eventRuleError = eventBookingRuleError({
        events: sessionEvents,
        request: {
          bookingType: resolvedBookingType,
          useCredit: shouldUseCredit,
          creditGrantId: body?.creditGrantId,
          futureMembershipPlanId: body?.futureMembershipPlanId,
          addPerson: Boolean(extraPlaceRequest),
        },
      })
      if (eventRuleError) throw new BookingRuleError(eventRuleError)

      // A class switched to "new customers only" (off for every class unless a studio turns it on).
      const newCustomersOnlyError = await newCustomersOnlyRuleError(tx, {
        studioId: studio.id,
        clientId: decoded.clientId,
        classes: orderedClassSessions.map((session) => ({ classSessionId: session.id, classType: session.classType })),
      })
      if (newCustomersOnlyError) throw new BookingRuleError(newCustomersOnlyError)

      if (!isBookingTypeAllowed(bookingFlow, resolvedBookingType)) {
        throw new Error("This class does not allow that booking option")
      }

      const bookingOffer = resolveBookingFlowOffer(
        bookingFlow,
        resolvedBookingType,
        typeof offerId === "string" ? offerId : null
      )
      if (!bookingOffer) {
        throw new Error("This class does not have a matching booking option")
      }

      if (resolvedBookingType === "intro") {
        throw new Error("Payment required")
      }

      const resolvedPackSize =
        resolvedBookingType === "pack" && "packSize" in bookingOffer
          ? bookingOffer.packSize
          : bookingFlow.packSizes.includes(Number(packSize))
            ? Number(packSize)
            : bookingFlow.packSizes[0] || 1

      // Check if class has started (can't book past classes)
      if (orderedClassSessions.some((session) => new Date(session.startTime) < new Date())) {
        throw new Error("This class has already started")
      }

      const bookingWindowTimeZone = resolveClassSessionTimeZone({
        classSessionTimeZone: classSession.timezone,
        locationTimeZone: classSession.location.timezone,
        studioTimeZone: studio.timezone,
        country: studio.country,
      })
      const hasActiveMembership = await clientHasActiveMembershipForBookingWindow(tx, {
        studioId: studio.id,
        clientId: decoded.clientId,
        locationId: classSession.location.id,
      })
      const maxAdvanceBookingDays = getEffectiveMaxAdvanceBookingDays(studio.appConfig?.bookingFlowConfig, {
        hasActiveMembership,
      })
      const bookingStartDate = getBookingStartDate(studio.appConfig?.bookingFlowConfig)
      // A valid waitlist claim for this exact class (for example one joined through an event link)
      // can be booked even when the class is further ahead than the normal booking window.
      const waitlistClaimOpensWindow =
        Boolean(waitlistClaimId) &&
        classSessionIds.length === 1 &&
        Boolean(
          await getValidWaitlistClaim(tx, {
            waitlistId: String(waitlistClaimId),
            clientId: decoded.clientId,
            studioId: studio.id,
            classSessionId: classSession.id,
          })
        )
      if (!windowOpenedByBookingLink && !waitlistClaimOpensWindow && !skipsBookingWindow(sessionEvents) && orderedClassSessions.some((session) => !isInstantWithinAdvanceBookingWindow({
        instant: session.startTime,
        timeZone: bookingWindowTimeZone,
        maxAdvanceBookingDays,
        bookingStartDate,
      }))) {
        throw new Error("This class is outside the studio booking window")
      }

      for (const session of orderedClassSessions) {
        await expireWaitlistHolds(tx, session.id)
      }

      // Calculate amount (in dollars)
      let amount = calculateBookingFlowPrice({
        basePrice: classSession.classType.price,
        bookingType: resolvedBookingType,
        flow: bookingFlow,
        packSize: resolvedPackSize,
        offerId: bookingOffer.id,
      })

      if (shouldUseCredit && resolvedBookingType !== "single") {
        throw new Error("Credits can only be used for single class bookings")
      }

      const selectedSingleBookingPrices =
        resolvedBookingType === "single"
          ? orderedClassSessions.map((session, index) => {
              if (index === 0) return amount
              const sessionFlow = resolveClassBookingFlowForLocation({
                studioConfig: studio.appConfig?.bookingFlowConfig,
                classOverride: session.classType.bookingFlowConfig,
                locationId: session.location.id,
                locationName: session.location.name,
              })
              const sessionOffer = resolveBookingFlowOffer(
                sessionFlow,
                "single",
                sessionFlow.defaultSelection.mode === "single"
                  ? sessionFlow.defaultSelection.offerId
                  : null
              )
              return calculateBookingFlowPrice({
                basePrice: session.classType.price,
                bookingType: "single",
                flow: sessionFlow,
                offerId: sessionOffer?.id,
              })
            })
          : []
      // Pack and recurring bookings: `amount` prices the first class only, so every further class
      // is priced the same way under its own class settings.
      const furtherClassPrices =
        resolvedBookingType === "single"
          ? []
          : orderedClassSessions.slice(1).map((session) =>
              calculateBookingFlowPrice({
                basePrice: session.classType.price,
                bookingType: resolvedBookingType,
                flow: resolveClassBookingFlowForLocation({
                  studioConfig: studio.appConfig?.bookingFlowConfig,
                  classOverride: session.classType.bookingFlowConfig,
                  locationId: session.location.id,
                  locationName: session.location.name,
                }),
                packSize: resolvedPackSize,
                offerId: bookingOffer.id,
              })
            )
      const allSelectedClassesArePaid =
        selectedSingleBookingPrices.length > 0 &&
        selectedSingleBookingPrices.every((price) => price > 0)
      const allSelectedClassesAreFree =
        selectedSingleBookingPrices.length > 0 &&
        selectedSingleBookingPrices.every((price) => price <= 0)
      if (
        shouldUseCredit &&
        resolvedBookingType === "single" &&
        !allSelectedClassesArePaid &&
        !allSelectedClassesAreFree
      ) {
        throw new Error("Free and paid classes must be booked separately when using credits")
      }
      const shouldFundWithCredit = shouldUseCredit && allSelectedClassesArePaid

      let futureMembershipReservation: Awaited<ReturnType<typeof resolveFutureMembershipBookingReservation>> = null
      if (shouldFundWithCredit) {
        // Current credits are always spent first, regardless of the class date.
        // A future membership entitlement is only reserved when the usable
        // current balance at this location has reached zero.
        const creditBalance = await getClientCreditBalance(tx, {
          studio,
          studioId: studio.id,
          clientId: decoded.clientId,
          locationId: classSession.location.id,
        })
        if (requestedFutureMembershipPlanId && creditBalance > 0) {
          throw new Error(
            "Current credits are available and must be used before next membership credits. Refresh and try again."
          )
        }
        if (creditBalance === 0) {
          const futureReservations: Array<
            Awaited<ReturnType<typeof resolveFutureMembershipBookingReservation>>
          > = []
          for (const session of orderedClassSessions) {
            futureReservations.push(
              await resolveFutureMembershipBookingReservation(tx, {
                studio,
                studioId: studio.id,
                clientId: decoded.clientId,
                locationId: session.location.id,
                classStartTime: session.startTime,
              })
            )
          }
          const resolvedFutureReservations = futureReservations.filter(
            (reservation): reservation is NonNullable<typeof reservation> => Boolean(reservation)
          )
          if (resolvedFutureReservations.length > 0) {
            if (resolvedFutureReservations.length !== orderedClassSessions.length) {
              throw new Error(
                "Classes from different membership periods must be booked separately"
              )
            }
            const firstReservation = resolvedFutureReservations[0]
            const sameFutureInterval = resolvedFutureReservations.every(
              (reservation) =>
                reservation.planId === firstReservation.planId &&
                reservation.intervalStart.getTime() === firstReservation.intervalStart.getTime() &&
                reservation.intervalEnd.getTime() === firstReservation.intervalEnd.getTime()
            )
            if (!sameFutureInterval) {
              throw new Error(
                "Classes from different membership periods must be booked separately"
              )
            }
            futureMembershipReservation = firstReservation
          }
        }
        if (
          requestedFutureMembershipPlanId &&
          futureMembershipReservation?.planId !== requestedFutureMembershipPlanId
        ) {
          throw new Error(
            "The selected next membership credit is no longer available. No other credits were used."
          )
        }
        if (futureMembershipReservation) {
          if (futureMembershipReservation.remainingFutureCredits < totalBookedSeats) {
            throw new Error("No future membership credits available")
          }
        } else if (creditBalance < totalBookedSeats) {
          throw new Error("No class credits available")
        }
        amount = 0
      }

      const freeClassVoucher =
        freeClassPromotionCode && freeClassPromotionAttemptId && resolvedBookingType === "single" && !shouldFundWithCredit
          ? await reserveFreeClassVoucherForBooking(tx, {
              studio,
              clientId: decoded.clientId,
              code: freeClassPromotionCode,
              attemptId: freeClassPromotionAttemptId,
              location: classSession.location,
              classTypeId: classSession.classType.id,
              seats: orderedClassSessions.map((session, index) => ({
                classSessionId: session.id,
                priceMajor: selectedSingleBookingPrices[index] ?? 0,
                quantity: quantityForSession(session.id),
              })),
            })
          : null
      const coveredByPromotionCode = Boolean(freeClassVoucher)

      // The same for a pack or recurring booking: a paid further class stops it here.
      // (Credits and free-class codes only apply to single bookings, so nothing can cover it.)
      if (furtherClassPrices.some((price) => price > 0)) {
        throw new Error("Payment required")
      }

      // `amount` prices the first class only, so every selected class is checked:
      // a free class listed first must not let a paid class through unpaid.
      const anySelectedClassNeedsPayment =
        !shouldFundWithCredit && !coveredByPromotionCode && selectedSingleBookingPrices.some((price) => price > 0)
      if ((amount > 0 && !coveredByPromotionCode) || anySelectedClassNeedsPayment) {
        throw new Error("Payment required")
      }

      const existingBooking = await tx.booking.findFirst({
        where: {
          clientId: decoded.clientId,
          classSessionId: { in: classSessionIds },
          status: { in: ["CONFIRMED", "PENDING"] },
        },
        select: { id: true },
      })

      let extraPlace: { seatNumber: number; attendeeName: string } | null = null
      if (extraPlaceRequest) {
        const extraPlaceDecision = decideExtraPlace({
          enabled: bookingFeatures.addPersonLater,
          classSessionIds,
          totalSeats: totalBookedSeats,
          existingSeatNumbers: await loadClientPlacesInClass(tx, {
            clientId: decoded.clientId,
            classSessionId: classSession.id,
          }),
          guestName: extraPlaceRequest.guestName,
        })
        if (!extraPlaceDecision.ok) throw new BookingRuleError(extraPlaceDecision.error)
        extraPlace = extraPlaceDecision
      } else if (existingBooking && waitlistClaimId && bookingFeatures.addPersonLater) {
        // A booked customer who waited for an extra place gets it as a guest place.
        extraPlace = {
          seatNumber: nextExtraPlaceSeatNumber(
            await loadClientPlacesInClass(tx, { clientId: decoded.clientId, classSessionId: classSession.id })
          ),
          attendeeName: extraPlaceAttendeeName(null),
        }
      }

      if (existingBooking && !waitlistClaimId && !extraPlace && (body.preventDuplicateBooking === true || classSessionIds.length > 1 || totalBookedSeats === 1)) {
        throw new Error("You have already booked this class")
      }

      if (waitlistClaimId && (totalBookedSeats > 1 || classSessionIds.length > 1)) {
        throw new Error("Waitlist claims can only book one spot")
      }

      const validWaitlistClaim = waitlistClaimId
        ? await getValidWaitlistClaim(tx, {
            waitlistId: String(waitlistClaimId),
            clientId: decoded.clientId,
            studioId: studio.id,
            classSessionId: classSession.id,
          })
        : null

      if (waitlistClaimId && !validWaitlistClaim) {
        throw new Error("Waitlist claim is no longer available")
      }

      for (const session of orderedClassSessions) {
        const availability = await getClassAvailabilityWithWaitlist(tx, session.id, {
          ignoreWaitlistId: validWaitlistClaim?.id || null,
        })
        if (!availability || availability.spotsLeft < quantityForSession(session.id)) {
          throw new Error("Class is full")
        }
      }

      let autoRenewPackPlanId: string | null = null
      if (shouldFundWithCredit && !futureMembershipReservation) {
        const currentCredits = await getClientCreditBalance(tx, {
          studio,
          studioId: studio.id,
          clientId: decoded.clientId,
          locationId: classSession.location.id,
        })

        if (currentCredits === totalBookedSeats) {
          const autoRenewPack = await findAutoRenewPackPlanForCreditBalance(tx, {
            studio,
            studioId: studio.id,
            clientId: decoded.clientId,
            locationId: classSession.location.id,
          })
          autoRenewPackPlanId = autoRenewPack?.id || null
        }
      }

      const bookingGroupId = totalBookedSeats > 1 ? `bg_${randomUUID().replace(/-/g, "")}` : null
      const bookings = []
      let globalSeatIndex = 0
      for (const session of orderedClassSessions) {
        const sessionQuantity = quantityForSession(session.id)
        for (let seatIndex = 0; seatIndex < sessionQuantity; seatIndex += 1) {
          globalSeatIndex += 1
          const booking = await tx.booking.create({
            data: {
              studioId: studio.id,
              clientId: decoded.clientId,
              classSessionId: session.id,
              status: "CONFIRMED",
              paidAmount: shouldFundWithCredit ? session.classType.price : 0,
              cashPaidAmountMinor: 0,
              bookingGroupId,
              seatNumber: extraPlace ? extraPlace.seatNumber : seatIndex + 1,
              attendeeName: extraPlace ? extraPlace.attendeeName : seatIndex === 0 ? null : `Guest ${seatIndex + 1}`,
              isPrimarySeat: extraPlace ? false : globalSeatIndex === 1,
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
          bookings.push(booking)
        }
      }

      if (shouldFundWithCredit) {
        if (futureMembershipReservation) {
          await createFutureMembershipBookingReservations(tx, {
            studio,
            studioId: studio.id,
            clientId: decoded.clientId,
            locationId: classSession.location.id,
            bookingIds: bookings.map((booking) => booking.id),
            reservation: futureMembershipReservation,
            source: "client_booking",
          })
        } else {
          const pinnedGrantIds = chosenCreditGrantId
            ? pinChosenCreditGrant({
                seatCount: bookings.length,
                chosenGrantId: chosenCreditGrantId,
                spendableGrants: await listSpendableClientCreditGrants(tx, {
                  studio,
                  studioId: studio.id,
                  clientId: decoded.clientId,
                  locationId: classSession.location.id,
                }),
              })
            : null
          if (chosenCreditGrantId && !pinnedGrantIds) {
            throw new BookingRuleError(CREDIT_CHOICE_UNAVAILABLE_MESSAGE)
          }
          const creditDebit = await decrementClientCredits(tx, {
            studio,
            studioId: studio.id,
            clientId: decoded.clientId,
            locationId: classSession.location.id,
            debits: bookings.map((booking, index) => ({
              ledger: {
                reason: "booking",
                source: "client_booking",
                bookingId: booking.id,
              },
              grantId: pinnedGrantIds?.[index] || null,
            })),
            enforceOneClassADay: true,
          })

          if (!creditDebit.ok) {
            // A one-class-a-day pass (an "unlimited for N days" offer) already pays for that day.
            if (creditDebit.oneClassADay) throw new BookingRuleError(oneClassADayMessage(creditDebit.oneClassADay))
            if (chosenCreditGrantId) throw new BookingRuleError(CREDIT_CHOICE_UNAVAILABLE_MESSAGE)
            throw new Error("No class credits available")
          }
        }
      }

      if (validWaitlistClaim) {
        await tx.waitlist.update({
          where: { id: validWaitlistClaim.id },
          data: {
            status: "CLAIMED",
            expiresAt: null,
          },
        })
      }

      if (freeClassVoucher) {
        await redeemFreeClassPromotion(tx, {
          redemptionId: freeClassVoucher.redemptionId,
          bookingIds: bookings.map((booking) => booking.id),
        })
      }

      return {
        booking: bookings[0],
        bookingIds: bookings.map((booking) => booking.id),
        autoRenewPackPlanId,
      }
    }, {
      maxWait: 10000,
      timeout: 30000,
    })

    const booking = decision.booking

    if (decision.autoRenewPackPlanId) {
      const renewalResult = await triggerClientPackAutoRenew(decision.autoRenewPackPlanId)
      if (!renewalResult.renewed) {
        console.error("[BOOKING] Class pack auto-renew was not completed:", renewalResult)
      }
    }

    if (normalizedTrackingCode) {
      const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || ""
      const userAgent = request.headers.get("user-agent") || ""
      const fingerprint = `${forwardedFor}|${userAgent}|${decoded.clientId}`
      void trackSocialLinkConversion({
        studioId: studio.id,
        trackingCode: normalizedTrackingCode,
      bookingId: booking.id,
      revenue: booking.paidAmount || 0,
        fingerprint
      }).catch((trackingError) => {
        console.error("[BOOKING] Failed to track social conversion:", trackingError)
      })
    }

    // Send booking confirmation email before returning so serverless teardown cannot drop it.
    console.log(`[BOOKING] Sending confirmation email to ${booking.client.email}`)
    try {
      const emailResult = await sendBookingConfirmationEmail({
        studioId: studio.id,
        studioName: studio.name,
        clientEmail: booking.client.email,
        clientName: booking.client.firstName,
        booking: {
          bookingId: booking.id,
          className: booking.classSession.classType.name,
          teacherName: `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`,
          locationName: booking.classSession.location.name,
          locationAddress: booking.classSession.location.address || undefined,
          startTime: booking.classSession.startTime,
          endTime: booking.classSession.endTime,
          timeZone: booking.classSession.timezone || booking.classSession.location.timezone || undefined,
          amount: undefined,
          status: booking.status
        },
        manageBookingUrl: buildStudioAccountUrl({ subdomain, requestOrigin: request.nextUrl.origin })
      })
      console.log(`[BOOKING] Email result:`, emailResult)
    } catch (err) {
      console.error('[BOOKING] Failed to send booking confirmation:', err)
    }

    const paidWith = bookingFeatures.chooseCredits
      ? await loadBookingPaidWith(decision.bookingIds || [booking.id]).catch(() => [])
      : undefined

    void scheduleAutomationJobsForBookingsCreated(
      decision.bookingIds || [booking.id]
    ).catch((automationError) => {
      console.error("[BOOKING] Failed to schedule automation jobs:", automationError)
    })

    return NextResponse.json({ 
      success: true, 
      bookingId: booking.id,
      bookingIds: decision.bookingIds || [booking.id],
      quantity: classSessionQuantities.reduce((sum, entry) => sum + entry.quantity, 0),
      status: booking.status,
      requiresPayment: false,
      amount: 0,
      ...(paidWith ? { paidWith } : {}),
      classDetails: {
        name: booking.classSession.classType.name,
        startTime: booking.classSession.startTime,
        location: booking.classSession.location.name,
        teacher: `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`
      }
    })
  } catch (error) {
    console.error("Booking error:", error)

    const promotionError = promotionErrorResponse(error)
    if (promotionError) {
      return NextResponse.json(
        { error: promotionError.error, code: promotionError.code },
        { status: promotionError.status }
      )
    }

    const message = error instanceof Error ? error.message : "Failed to create booking"
    if (message === "Payment required") {
      return NextResponse.json({ error: "Payment required for this class" }, { status: 400 })
    }
    if (message === "Class not found") {
      return NextResponse.json({ error: "Class not found" }, { status: 404 })
    }
    if (message === "This class has already started") {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    if (message === "Class is full") {
      return NextResponse.json(
        { error: "Class is full", spotsLeft: 0, canJoinWaitlist: true },
        { status: 400 }
      )
    }
    if (message === "Waitlist claim is no longer available") {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    if (message === "You have already booked this class") {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    if (
      message === "No class credits available" ||
      message === "No future membership credits available" ||
      message === "Credits can only be used for single class bookings"
    ) {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    if (BOOKING_RULE_ERRORS.has(message) || error instanceof BookingRuleError) {
      return NextResponse.json({ error: message }, { status: 400 })
    }

    const payload: { error: string; debugError?: string } = { error: "Failed to create booking" }
    if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production") {
      payload.debugError = message
    }

    return NextResponse.json(payload, { status: 500 })
  }
}
