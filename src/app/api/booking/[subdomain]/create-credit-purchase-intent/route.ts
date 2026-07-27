import { NextRequest, NextResponse } from "next/server"
import { ClientCreditGrantKind } from "@prisma/client"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { resolveCustomerCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import {
  verifyStripePaymentRouteCanCharge,
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntimeForRoute,
  resolveStripePaymentRoute,
} from "@/lib/stripe-payment-processor"
import {
  type BookingFlowMode,
  calculateBookingFlowPrice,
  isBookingTypeAllowed,
  resolveBookingFlowOffer,
  resolveClassBookingFlowForLocation,
} from "@/lib/booking-flow-config"
import { isGiftableCreditMode, parseGiftCreditConfig } from "@/lib/gift-credit-config"
import {
  parseSingleCreditPurchaseQuantity,
  singleCreditPurchaseLabel,
} from "@/lib/credit-purchase-quantity"
import {
  addGiftDays,
  createGiftClaimToken,
  normalizeGiftEmail,
  normalizeGiftMessage,
  normalizeGiftName,
} from "@/lib/gift-credit-purchases"
import {
  normalizePromotionCode,
  promotionErrorResponse,
  promotionPurchaseTypeFromBookingType,
  releasePromotionReservation,
  reservePromotionForCheckout,
} from "@/lib/promotions"

function normalizeRequestedBookingType(value: unknown, fallback: BookingFlowMode): BookingFlowMode {
  if (value === "intro" || value === "single" || value === "recurring" || value === "pack") {
    return value
  }
  return fallback
}

function normalizeRequestedPackSize(value: unknown, allowedPackSizes: number[]) {
  const parsed = Number(value)
  return allowedPackSizes.includes(parsed) ? parsed : allowedPackSizes[0] || 1
}

function addBillingInterval(start: Date, interval: "week" | "month", count: number) {
  const next = new Date(start)
  if (interval === "month") {
    next.setMonth(next.getMonth() + count)
  } else {
    next.setDate(next.getDate() + count * 7)
  }
  return next
}

function normalizePromotionAttemptId(value: unknown) {
  if (typeof value !== "string") return null
  const normalized = value.trim()
  return /^[A-Za-z0-9_-]{8,100}$/.test(normalized) ? normalized : null
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  let promotionRedemptionId: string | null = null
  try {
    const { subdomain } = await params
    const body = await request.json()
    const locationId = typeof body?.locationId === "string" ? body.locationId : null
    const classTypeId = typeof body?.classTypeId === "string" ? body.classTypeId : null
    const rawBookingType = body?.bookingType
    const rawOfferId = typeof body?.offerId === "string" ? body.offerId : null
    const rawPackSize = body?.packSize
    const rawAutoRenew = body?.autoRenew
    const purchaseFor = body?.purchaseFor === "gift" ? "gift" : "self"
    const promotionCode = normalizePromotionCode(body?.promotionCode)
    const promotionAttemptId = normalizePromotionAttemptId(body?.promotionAttemptId)
    if (promotionCode && purchaseFor === "gift") {
      return NextResponse.json({ error: "Discount codes are not available for gift purchases." }, { status: 400 })
    }
    if (promotionCode && !promotionAttemptId) {
      return NextResponse.json({ error: "Apply the discount code again before paying." }, { status: 400 })
    }

    if (!locationId || !classTypeId) {
      return NextResponse.json({ error: "Location and credit type are required" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
        stripeAccountId: true,
        stripeChargesEnabled: true,
        backupStripeEnabled: true,
        stripePayoutsEnabled: true,
        stripeOnboardingComplete: true,
        stripeCurrency: true,
        locationScopedCreditsEnabled: true,
        multiStripeAccountsAllowed: true,
        multiStripeAccountsEnabled: true,
        stripeAccounts: {
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            id: true,
            label: true,
            stripeAccountId: true,
            currency: true,
            locationId: true,
            isDefault: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            onboardingComplete: true,
            disabledAt: true,
            status: true,
          },
        },
        appConfig: {
          select: {
            bookingFlowConfig: true,
            giftCreditConfig: true,
          },
        },
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Please sign in before buying credits" }, { status: 401 })
    }

    const [client, location, classType] = await Promise.all([
      db.client.findFirst({
        where: { id: decoded.clientId, studioId: studio.id },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          stripeCustomerId: true,
        },
      }),
      db.location.findFirst({
        where: { id: locationId, studioId: studio.id, isActive: true },
        select: { id: true, name: true },
      }),
      db.classType.findFirst({
        where: { id: classTypeId, studioId: studio.id, isActive: true },
        select: {
          id: true,
          name: true,
          price: true,
          bookingFlowConfig: true,
        },
      }),
    ])

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }
    if (!location) {
      return NextResponse.json({ error: "Location not found" }, { status: 404 })
    }
    if (!classType) {
      return NextResponse.json({ error: "Credit type not found" }, { status: 404 })
    }

    const paymentRoute = resolveStripePaymentRoute(studio, {
      locationId: location.id,
      currency: studio.stripeCurrency,
    })
    try {
      await verifyStripePaymentRouteCanCharge(paymentRoute)
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "This studio has not set up payments for the selected location yet" },
        { status: 400 }
      )
    }

    const bookingFlow = resolveClassBookingFlowForLocation({
      studioConfig: studio.appConfig?.bookingFlowConfig,
      classOverride: classType.bookingFlowConfig,
      locationId: location.id,
      locationName: location.name,
    })
    const bookingType = normalizeRequestedBookingType(rawBookingType, bookingFlow.defaultMode)
    if (!isBookingTypeAllowed(bookingFlow, bookingType)) {
      return NextResponse.json({ error: "This credit option is not available" }, { status: 400 })
    }

    const bookingOffer = resolveBookingFlowOffer(bookingFlow, bookingType, rawOfferId)
    if (!bookingOffer) {
      return NextResponse.json({ error: "This credit offer is not available" }, { status: 400 })
    }

    let singleCreditQuantity = 1
    if (bookingType === "single") {
      try {
        singleCreditQuantity = parseSingleCreditPurchaseQuantity(body?.creditQuantity)
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : "Credit quantity is invalid" },
          { status: 400 }
        )
      }
    }

    const packSize =
      (bookingType === "pack" || bookingType === "intro") && "packSize" in bookingOffer
        ? bookingOffer.packSize
        : normalizeRequestedPackSize(rawPackSize, bookingFlow.packSizes)
    const autoRenew =
      bookingType === "pack" && "autoRenewEnabled" in bookingOffer
        ? bookingOffer.autoRenewEnabled && rawAutoRenew === true
        : bookingType === "pack"
          ? bookingFlow.autoRenewPackEnabled && rawAutoRenew === true
          : false
    const giftConfig = parseGiftCreditConfig(studio.appConfig?.giftCreditConfig)
    if (purchaseFor === "gift") {
      if (!isGiftableCreditMode(giftConfig, bookingType)) {
        return NextResponse.json({ error: "This credit offer cannot be purchased as a gift" }, { status: 400 })
      }
      if (autoRenew || bookingType === "recurring" || bookingType === "intro") {
        return NextResponse.json({ error: "Recurring and introductory offers cannot be gifted" }, { status: 400 })
      }
    }

    if (bookingType === "intro") {
      const [previousBooking, previousIntroGrant] = await Promise.all([
        db.booking.findFirst({
          where: {
            clientId: client.id,
            studioId: studio.id,
            status: { not: "CANCELLED" },
          },
          select: { id: true },
        }),
        db.clientCreditGrant.findFirst({
          where: {
            clientId: client.id,
            studioId: studio.id,
            kind: ClientCreditGrantKind.PACK,
            metadata: {
              path: ["bookingType"],
              equals: "intro",
            },
          },
          select: { id: true },
        }).catch(() => null),
      ])

      if (previousBooking || previousIntroGrant) {
        return NextResponse.json(
          { error: "Sorry, intro offers are only available before your first booking." },
          { status: 400 }
        )
      }
    }

    if (bookingType === "recurring") {
      if (!("billingInterval" in bookingOffer)) {
        return NextResponse.json({ error: "This membership offer is not available" }, { status: 400 })
      }
      const existingMembership = await db.clientBookingPlan.findFirst({
        where: {
          studioId: studio.id,
          clientId: client.id,
          kind: "MEMBERSHIP",
          title: bookingOffer.label,
          locationId: location.id,
          status: { in: ["active", "pending_payment", "ending"] },
        },
        select: { id: true },
      })
      if (existingMembership) {
        return NextResponse.json(
          { error: "You already have this membership on your account" },
          { status: 400 }
        )
      }
    }

    const runtime = getStripeRuntimeForRoute(paymentRoute)
    const stripe = runtime.stripe
    const stripeCustomerId = await ensureStripeCustomerForRuntime({
      runtime,
      legacyStudioStripeAccountId: studio.stripeAccountId,
      client: {
        id: client.id,
        email: client.email,
        firstName: client.firstName,
        lastName: client.lastName,
        studioId: studio.id,
        stripeCustomerId: client.stripeCustomerId,
      },
    })
    const savedCard = await resolveCustomerCardOnFileForRuntime({
      runtime,
      customerId: stripeCustomerId,
    }).catch((error) => {
      console.error("Failed to resolve saved card for credit checkout:", error)
      return null
    })

    const currency = normalizeCurrencyCode(paymentRoute.currency || studio.stripeCurrency)
    let creditsPurchased = bookingType === "single" ? singleCreditQuantity : 1
    if (bookingType === "pack" || bookingType === "intro") {
      creditsPurchased = packSize
    } else if (bookingType === "recurring" && "creditsPerInterval" in bookingOffer) {
      creditsPurchased = bookingOffer.creditsPerInterval || 1
    }

    const unitOrOfferAmount = calculateBookingFlowPrice({
      basePrice: classType.price,
      bookingType,
      flow: bookingFlow,
      packSize,
      offerId: bookingOffer.id,
    })
    const totalAmount = bookingType === "single"
      ? unitOrOfferAmount * singleCreditQuantity
      : unitOrOfferAmount
    const subtotalMinor = toMinorCurrencyAmount(totalAmount, currency)
    let amountMinor = subtotalMinor
    const purchaseOfferLabel = bookingType === "single"
      ? singleCreditPurchaseLabel(singleCreditQuantity)
      : bookingOffer.label
    const intervalStart = new Date()
    const intervalEnd =
      bookingType === "recurring" && "billingInterval" in bookingOffer
        ? addBillingInterval(intervalStart, bookingOffer.billingInterval, bookingOffer.intervalCount)
        : null
    const expiresAfterDays =
      (bookingType === "pack" || bookingType === "intro") &&
      "expiresAfterDays" in bookingOffer &&
      bookingOffer.expiresAfterDays
        ? bookingOffer.expiresAfterDays
        : null

    if (purchaseFor === "gift") {
      const recipient = body?.giftRecipient
      let recipientFirstName: string
      let recipientLastName: string
      let recipientEmail: string
      let personalMessage: string | null
      try {
        recipientFirstName = normalizeGiftName(recipient?.firstName, "Recipient first name")
        recipientLastName = normalizeGiftName(recipient?.lastName, "Recipient last name")
        recipientEmail = normalizeGiftEmail(recipient?.email)
        personalMessage = normalizeGiftMessage(recipient?.message, giftConfig.allowPersonalMessage)
      } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Recipient details are invalid" }, { status: 400 })
      }
      if (!/^\S+@\S+\.\S+$/.test(recipientEmail) || recipientEmail.length > 320) {
        return NextResponse.json({ error: "A valid recipient email is required" }, { status: 400 })
      }
      if (recipientEmail === normalizeGiftEmail(client.email)) {
        return NextResponse.json({ error: "Use the normal credit purchase option when buying for yourself" }, { status: 400 })
      }

      const placeholderClaim = createGiftClaimToken()
      const claimExpiresAt = addGiftDays(new Date(), giftConfig.claimExpiresAfterDays)
      const created = await db.$transaction(async (tx) => {
        const payment = await tx.payment.create({
          data: {
            amount: amountMinor,
            currency,
            status: "PENDING",
            origin: "GIFT",
            stripeConnectedAccountId: paymentRoute.accountScopeId,
            stripeProcessor: paymentRoute.processor,
            description: `Gift: ${purchaseOfferLabel} - ${location.name}`,
            studioId: studio.id,
            clientId: client.id,
          },
        })
        const gift = await tx.giftPurchase.create({
          data: {
            studioId: studio.id,
            purchaserClientId: client.id,
            paymentId: payment.id,
            recipientFirstName,
            recipientLastName,
            recipientEmail,
            personalMessage,
            claimTokenHash: placeholderClaim.hash,
            claimTokenLastFour: placeholderClaim.lastFour,
            offerId: bookingOffer.id,
            offerLabel: purchaseOfferLabel,
            bookingType,
            credits: creditsPurchased,
            expiresAfterDays,
            claimExpiresAt,
            offerSnapshot: {
              locationId: location.id,
              locationName: location.name,
              classTypeId: classType.id,
              classTypeName: classType.name,
              offerId: bookingOffer.id,
              offerLabel: purchaseOfferLabel,
              bookingType,
              credits: creditsPurchased,
              amountMinor,
              currency,
              accountScopeId: paymentRoute.accountScopeId,
            },
          },
        })
        await tx.giftPurchaseEvent.create({
          data: { studioId: studio.id, giftPurchaseId: gift.id, type: "CREATED" },
        })
        return { payment, gift }
      })

      try {
        const paymentIntent = await stripe.paymentIntents.create(
          {
            amount: amountMinor,
            currency,
            customer: stripeCustomerId,
            automatic_payment_methods: { enabled: true, allow_redirects: "always" },
            metadata: {
              purchaseKind: "gift_credits",
              paymentId: created.payment.id,
              giftPurchaseId: created.gift.id,
              clientId: client.id,
              studioId: studio.id,
              ...getStripeMetadata(paymentRoute.processor),
            },
          },
          { ...getStripeRequestOptions(runtime), idempotencyKey: `gift-payment-${created.payment.id}` }
        )
        await db.payment.update({
          where: { id: created.payment.id },
          data: { stripePaymentIntentId: paymentIntent.id },
        })
        return NextResponse.json({
          clientSecret: paymentIntent.client_secret,
          paymentIntentId: paymentIntent.id,
          paymentId: created.payment.id,
          connectedAccountId: runtime.connectedAccountId,
          publishableKey: runtime.publishableKey,
          amount: amountMinor,
          currency,
          savedCard,
          bookingType,
          offerId: bookingOffer.id,
          creditsPurchased,
          autoRenew: false,
          locationName: location.name,
          classTypeName: classType.name,
          purchaseFor: "gift",
        })
      } catch (error) {
        await db.payment.update({ where: { id: created.payment.id }, data: { status: "FAILED" } }).catch(() => undefined)
        throw error
      }
    }

    const promotion = promotionCode && promotionAttemptId
      ? await reservePromotionForCheckout({
          code: promotionCode,
          reservationKey: `credit-promo:${studio.id}:${client.id}:${promotionAttemptId}`,
          studioId: studio.id,
          clientId: client.id,
          bookingType: promotionPurchaseTypeFromBookingType(bookingType),
          locationId: location.id,
          classTypeId: classType.id,
          currency,
          subtotalMinor,
          metadata: {
            checkout: "credits_only",
            offerId: bookingOffer.id,
          },
        })
      : null
    promotionRedemptionId = promotion?.redemptionId || null
    amountMinor = promotion?.finalAmountMinor ?? subtotalMinor

    const paymentIntent = await stripe.paymentIntents.create(
      {
        amount: amountMinor,
        currency,
        customer: stripeCustomerId,
        automatic_payment_methods: {
          enabled: true,
          allow_redirects: "always",
        },
        setup_future_usage: "off_session",
        metadata: {
          purchaseKind: "credits_only",
          clientId: client.id,
          studioId: studio.id,
          locationId: location.id,
          locationName: location.name,
          classTypeId: classType.id,
          classTypeName: classType.name,
          bookingType,
          offerId: bookingOffer.id,
          offerLabel: purchaseOfferLabel,
          creditsPurchased: String(creditsPurchased),
          packSize: bookingType === "pack" || bookingType === "intro" ? String(packSize) : "",
          autoRenew: bookingType === "pack" ? String(autoRenew) : "",
          packExpiresAfterDays: expiresAfterDays ? String(expiresAfterDays) : "",
          recurringInterval: bookingType === "recurring" && "billingInterval" in bookingOffer ? bookingOffer.billingInterval : "",
          recurringIntervalCount: bookingType === "recurring" && "intervalCount" in bookingOffer ? String(bookingOffer.intervalCount) : "",
          currentIntervalStart: intervalStart.toISOString(),
          currentIntervalEnd: intervalEnd ? intervalEnd.toISOString() : "",
          nextChargeAt: intervalEnd ? intervalEnd.toISOString() : "",
          renewalPriceMajor: String(totalAmount),
          promotionRedemptionId: promotion?.redemptionId || "",
          promotionCode: promotion?.code || "",
          subtotalMinor: String(subtotalMinor),
          discountAmountMinor: String(promotion?.discountAmountMinor || 0),
          ...getStripeMetadata(paymentRoute.processor),
        },
      },
      getStripeRequestOptions(runtime)
    )

    const payment = await db.$transaction(async (tx) => {
      const createdPayment = await tx.payment.create({
        data: {
        amount: amountMinor,
        subtotalAmount: subtotalMinor,
        discountAmount: promotion?.discountAmountMinor || 0,
        currency,
        status: "PENDING",
        stripePaymentIntentId: paymentIntent.id,
        stripeConnectedAccountId: paymentRoute.accountScopeId,
        stripeProcessor: paymentRoute.processor,
        description: `${purchaseOfferLabel} - ${location.name}`,
        studioId: studio.id,
        clientId: client.id,
        },
      })
      if (promotion) {
        const attached = await tx.promotionRedemption.updateMany({
          where: {
            id: promotion.redemptionId,
            studioId: studio.id,
            clientId: client.id,
            status: "RESERVED",
            paymentId: null,
          },
          data: { paymentId: createdPayment.id },
        })
        if (attached.count !== 1) throw new Error("Discount reservation could not be attached to payment")
      }
      return createdPayment
    })

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id,
      connectedAccountId: runtime.connectedAccountId,
      publishableKey: runtime.publishableKey,
      amount: amountMinor,
      currency,
      savedCard,
      bookingType,
      offerId: bookingOffer.id,
      creditsPurchased,
      autoRenew: bookingType === "pack" ? autoRenew : bookingType === "recurring",
      locationName: location.name,
      classTypeName: classType.name,
    })
  } catch (error) {
    await releasePromotionReservation(promotionRedemptionId).catch((releaseError) => {
      console.error("Failed to release discount reservation:", releaseError)
    })
    console.error("Error creating credit purchase intent:", error)
    const promotionError = promotionErrorResponse(error)
    if (promotionError) {
      return NextResponse.json(
        { error: promotionError.error, code: promotionError.code },
        { status: promotionError.status }
      )
    }
    return NextResponse.json({ error: "Failed to create credit purchase" }, { status: 500 })
  }
}
