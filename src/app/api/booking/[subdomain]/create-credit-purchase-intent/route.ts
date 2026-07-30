import { NextRequest, NextResponse } from "next/server"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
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
import {
  buildCreditPurchaseProviderMetadata,
  buildCreditPurchaseSettlementPlan,
  hashCreditPurchaseStoredSettlementPlan,
  parseCreditPurchaseStoredSettlementPlan,
  type CreditPurchaseSettlementPlanV1,
} from "@/lib/credit-purchase-settlement-plan"

class CreditPurchaseAttemptMismatchError extends Error {}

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

function normalizePurchaseAttemptId(value: unknown) {
  if (typeof value !== "string") return null
  const normalized = value.trim()
  return /^[A-Za-z0-9_-]{16,100}$/.test(normalized) ? normalized : null
}

function assertReusablePaymentMatchesPlan(
  payment: {
    id: string
    amount: number
    currency: string
    status: string
    stripePaymentIntentId: string | null
    stripeConnectedAccountId: string | null
    stripeProcessor: string
    bookingSettlementPlan: Prisma.JsonValue | null
    bookingSettlementPlanHash: string | null
    promotionRedemption: { id: string } | null
  },
  expectedPlan: CreditPurchaseSettlementPlanV1,
  expectedPlanHash: string,
  expectedPromotionRedemptionId: string | null
) {
  const storedPlan = parseCreditPurchaseStoredSettlementPlan(
    payment.bookingSettlementPlan
  )
  const mismatchReasons = [
    storedPlan.kind !== "credit_purchase" ? "PLAN_KIND" : null,
    hashCreditPurchaseStoredSettlementPlan(storedPlan) !== expectedPlanHash
      ? "STORED_PLAN_HASH"
      : null,
    payment.bookingSettlementPlanHash !== expectedPlanHash
      ? "PAYMENT_PLAN_HASH"
      : null,
    JSON.stringify(storedPlan) !== JSON.stringify(expectedPlan)
      ? "PLAN_CONTENT"
      : null,
    payment.amount !== expectedPlan.paymentAmountMinor ? "AMOUNT" : null,
    normalizeCurrencyCode(payment.currency) !== expectedPlan.currency
      ? "CURRENCY"
      : null,
    payment.stripeProcessor !== expectedPlan.processor ? "PROCESSOR" : null,
    payment.stripeConnectedAccountId !== expectedPlan.accountScopeId
      ? "ACCOUNT_SCOPE"
      : null,
    (payment.promotionRedemption?.id || null) !== expectedPromotionRedemptionId
      ? "PROMOTION"
      : null,
    payment.status === "REFUNDED" || payment.status === "PARTIALLY_REFUNDED"
      ? "REFUNDED_STATUS"
      : null,
  ].filter((reason): reason is string => Boolean(reason))
  if (mismatchReasons.length > 0) {
    console.error("Credit purchase attempt invariant mismatch", {
      paymentId: payment.id,
      purchaseAttemptId: expectedPlan.purchaseAttemptId,
      mismatchReasons,
    })
    throw new CreditPurchaseAttemptMismatchError(
      "This credit-purchase attempt no longer matches its original payment. Start a new checkout."
    )
  }
  return storedPlan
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
    const purchaseAttemptId = normalizePurchaseAttemptId(body?.purchaseAttemptId)
    const promotionCode = normalizePromotionCode(body?.promotionCode)
    const promotionAttemptId = normalizePromotionAttemptId(body?.promotionAttemptId)
    if (promotionCode && purchaseFor === "gift") {
      return NextResponse.json({ error: "Discount codes are not available for gift purchases." }, { status: 400 })
    }
    if (promotionCode && !promotionAttemptId) {
      return NextResponse.json({ error: "Apply the discount code again before paying." }, { status: 400 })
    }

    if (!locationId || !classTypeId || (purchaseFor === "self" && !purchaseAttemptId)) {
      return NextResponse.json(
        { error: "Location, credit type, and a purchase attempt are required" },
        { status: 400 }
      )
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
    if (!paymentRoute.accountScopeId) {
      return NextResponse.json(
        { error: "The payment account could not be identified" },
        { status: 400 }
      )
    }
    const accountScopeId = paymentRoute.accountScopeId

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
    const autoRenew = Boolean(
      bookingType === "pack" && "autoRenewEnabled" in bookingOffer
        ? bookingOffer.autoRenewEnabled && rawAutoRenew === true
        : bookingType === "pack"
          ? bookingFlow.autoRenewPackEnabled && rawAutoRenew === true
          : false
    )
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

    if (!purchaseAttemptId) {
      throw new Error("A durable purchase attempt is required")
    }

    // Persist the complete commercial entitlement before asking Stripe to
    // charge. Both the browser callback and webhook settle this same hashed
    // plan, so closing the tab cannot leave a succeeded payment without value.
    const durable = await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Client" WHERE id = ${client.id} AND "studioId" = ${studio.id} FOR UPDATE`
      )
      const attempts = await tx.payment.findMany({
        where: {
          studioId: studio.id,
          clientId: client.id,
          bookingSettlementPlan: {
            path: ["purchaseAttemptId"],
            equals: purchaseAttemptId,
          },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          amount: true,
          currency: true,
          status: true,
          stripePaymentIntentId: true,
          stripeConnectedAccountId: true,
          stripeProcessor: true,
          bookingSettlementPlan: true,
          bookingSettlementPlanHash: true,
          promotionRedemption: { select: { id: true } },
        },
      })
      if (attempts.length > 1) {
        throw new Error("Duplicate local credit-purchase attempts require manual review")
      }

      if (attempts[0]) {
        const stored = parseCreditPurchaseStoredSettlementPlan(
          attempts[0].bookingSettlementPlan
        )
        if (stored.kind !== "credit_purchase") {
          throw new Error("The purchase attempt is reserved by a historical resolution")
        }
        const storedStart = new Date(stored.purchaseStartedAt)
        const recurringEnd =
          bookingType === "recurring" && "billingInterval" in bookingOffer
            ? addBillingInterval(
                storedStart,
                bookingOffer.billingInterval,
                bookingOffer.intervalCount
              ).toISOString()
            : null
        const expectedPlan = buildCreditPurchaseSettlementPlan({
          purchaseAttemptId,
          purchaseStartedAt: stored.purchaseStartedAt,
          paymentId: attempts[0].id,
          studioId: studio.id,
          clientId: client.id,
          locationId: location.id,
          locationName: location.name,
          classTypeId: classType.id,
          classTypeName: classType.name,
          currency,
          paymentAmountMinor: amountMinor,
          processor: paymentRoute.processor,
          accountScopeId,
          bookingType,
          offerId: bookingOffer.id,
          offerLabel: purchaseOfferLabel,
          creditsPurchased,
          autoRenew:
            bookingType === "recurring" ||
            (bookingType === "pack" && autoRenew),
          packExpiresAfterDays: expiresAfterDays,
          recurringInterval:
            bookingType === "recurring" && "billingInterval" in bookingOffer
              ? bookingOffer.billingInterval
              : null,
          recurringIntervalCount:
            bookingType === "recurring" && "intervalCount" in bookingOffer
              ? bookingOffer.intervalCount
              : null,
          currentIntervalStart: stored.purchaseStartedAt,
          currentIntervalEnd: recurringEnd,
          nextChargeAt: recurringEnd,
        })
        const expectedPlanHash =
          hashCreditPurchaseStoredSettlementPlan(expectedPlan)
        assertReusablePaymentMatchesPlan(
          attempts[0],
          expectedPlan,
          expectedPlanHash,
          promotion?.redemptionId || null
        )
        return {
          payment: attempts[0],
          plan: expectedPlan,
          planHash: expectedPlanHash,
        }
      }

      const createdPayment = await tx.payment.create({
        data: {
          amount: amountMinor,
          subtotalAmount: subtotalMinor,
          discountAmount: promotion?.discountAmountMinor || 0,
          currency,
          status: "PENDING",
          stripeConnectedAccountId: accountScopeId,
          stripeProcessor: paymentRoute.processor,
          description: `${purchaseOfferLabel} - ${location.name}`,
          studioId: studio.id,
          clientId: client.id,
        },
        select: { id: true },
      })
      const purchaseStartedAt = intervalStart.toISOString()
      const plan = buildCreditPurchaseSettlementPlan({
        purchaseAttemptId,
        purchaseStartedAt,
        paymentId: createdPayment.id,
        studioId: studio.id,
        clientId: client.id,
        locationId: location.id,
        locationName: location.name,
        classTypeId: classType.id,
        classTypeName: classType.name,
        currency,
        paymentAmountMinor: amountMinor,
        processor: paymentRoute.processor,
        accountScopeId,
        bookingType,
        offerId: bookingOffer.id,
        offerLabel: purchaseOfferLabel,
        creditsPurchased,
        autoRenew:
          bookingType === "recurring" ||
          (bookingType === "pack" && autoRenew),
        packExpiresAfterDays: expiresAfterDays,
        recurringInterval:
          bookingType === "recurring" && "billingInterval" in bookingOffer
            ? bookingOffer.billingInterval
            : null,
        recurringIntervalCount:
          bookingType === "recurring" && "intervalCount" in bookingOffer
            ? bookingOffer.intervalCount
            : null,
        currentIntervalStart: purchaseStartedAt,
        currentIntervalEnd: intervalEnd?.toISOString() || null,
        nextChargeAt: intervalEnd?.toISOString() || null,
      })
      const planHash = hashCreditPurchaseStoredSettlementPlan(plan)
      await tx.payment.update({
        where: { id: createdPayment.id },
        data: {
          bookingSettlementPlan: plan,
          bookingSettlementPlanHash: planHash,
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
        if (attached.count !== 1) {
          throw new Error("Discount reservation could not be attached to payment")
        }
      }
      const payment = await tx.payment.findUnique({
        where: { id: createdPayment.id },
        select: {
          id: true,
          amount: true,
          currency: true,
          status: true,
          stripePaymentIntentId: true,
          stripeConnectedAccountId: true,
          stripeProcessor: true,
          bookingSettlementPlan: true,
          bookingSettlementPlanHash: true,
          promotionRedemption: { select: { id: true } },
        },
      })
      if (!payment) throw new Error("Credit purchase Payment disappeared")
      return { payment, plan, planHash }
    }, { maxWait: 10_000, timeout: 30_000 })

    const stripeMetadata = buildCreditPurchaseProviderMetadata(
      durable.plan,
      durable.planHash
    )
    const paymentIntent = durable.payment.stripePaymentIntentId
      ? await stripe.paymentIntents.retrieve(
          durable.payment.stripePaymentIntentId,
          getStripeRequestOptions(runtime)
        )
      : await stripe.paymentIntents.create(
          {
            amount: durable.plan.paymentAmountMinor,
            currency: durable.plan.currency,
            customer: stripeCustomerId,
            automatic_payment_methods: {
              enabled: true,
              allow_redirects: "always",
            },
            setup_future_usage: "off_session",
            metadata: stripeMetadata,
          },
          getStripeRequestOptions(runtime, {
            idempotencyKey: `credit-purchase-intent:${durable.payment.id}:${purchaseAttemptId}`,
          })
        )

    if (
      paymentIntent.amount !== durable.plan.paymentAmountMinor ||
      normalizeCurrencyCode(paymentIntent.currency) !== durable.plan.currency ||
      paymentIntent.metadata?.paymentId !== durable.payment.id ||
      paymentIntent.metadata?.creditSettlementPlanHash !== durable.planHash ||
      paymentIntent.metadata?.creditPurchaseAttemptId !== purchaseAttemptId
    ) {
      throw new Error(
        "Stripe returned a PaymentIntent for a different credit purchase"
      )
    }

    await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${durable.payment.id} FOR UPDATE`
      )
      const current = await tx.payment.findUnique({
        where: { id: durable.payment.id },
        select: {
          id: true,
          amount: true,
          currency: true,
          status: true,
          stripePaymentIntentId: true,
          stripeConnectedAccountId: true,
          stripeProcessor: true,
          bookingSettlementPlan: true,
          bookingSettlementPlanHash: true,
          promotionRedemption: { select: { id: true } },
        },
      })
      if (!current) throw new Error("Credit purchase Payment disappeared")
      assertReusablePaymentMatchesPlan(
        current,
        durable.plan,
        durable.planHash,
        promotion?.redemptionId || null
      )
      if (
        current.stripePaymentIntentId &&
        current.stripePaymentIntentId !== paymentIntent.id
      ) {
        throw new Error(
          "Credit purchase Payment already owns another PaymentIntent"
        )
      }
      if (!current.stripePaymentIntentId) {
        await tx.payment.update({
          where: { id: current.id },
          data: { stripePaymentIntentId: paymentIntent.id },
        })
      }
    })

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: durable.payment.id,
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
    if (error instanceof CreditPurchaseAttemptMismatchError) {
      return NextResponse.json(
        {
          error: error.message,
          code: "CREDIT_PURCHASE_ATTEMPT_MISMATCH",
        },
        { status: 409 }
      )
    }
    return NextResponse.json({ error: "Failed to create credit purchase" }, { status: 500 })
  }
}
