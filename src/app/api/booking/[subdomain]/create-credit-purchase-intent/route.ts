import { NextRequest, NextResponse } from "next/server"
import { getIntroOfferEligibility, introIneligibleMessage, isClientIntroEligible } from "@/lib/intro-offer-eligibility"
import { ClientCreditGrantKind, Prisma, type PaymentOrigin } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveCreditPurchaseClientIdentity } from "@/lib/credit-purchase-client-auth"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { resolveCustomerCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import {
  verifyStripePaymentRouteCanCharge,
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntimeForRoute,
  isBackupStripeRequestedForStudio,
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
  releaseClientOpenCheckoutsForPromotion,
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
import {
  buildProviderCreditPurchasePlan,
  hashProviderCreditPurchasePlan,
  parseProviderCreditPurchasePlan,
  providerCreditPurchaseAutoRenews,
} from "@/lib/payments/provider-credit-purchase"
import {
  createProviderRecurringConsentEvidence,
  ONE_PAID_PERIOD_RECURRING_ACQUISITION,
  prepareProviderRecurringCheckoutCustomer,
} from "@/lib/payments/provider-recurring-checkout"
import {
  createProviderCustomerSavedMethodConsentEvidence,
  isProviderCustomerSavedMethodConsentRequest,
} from "@/lib/payments/provider-customer-saved-method-consent"
import { prepareProviderCustomerSavedMethodCheckout } from "@/lib/payments/provider-customer-saved-method"
import {
  getProviderCheckoutPublicConfiguration,
  getProviderCheckoutService,
  paymentProviderRuntimeEnvironment,
} from "@/lib/payments/provider-platform-runtime"
import { legacyStudioStripeInfrastructureEnabled } from "@/lib/payments/legacy-studio-stripe-infrastructure"
import {
  listAvailablePaymentRoutes,
  paymentLocationScopeKey,
  resolveStrictPaymentRoute,
} from "@/lib/payments/payment-routing"
import {
  PAYMENT_ROUTE_CANDIDATE_INCLUDE,
  paymentRouteRenewalsConfigured,
  toPaymentRouteCandidate,
} from "@/lib/payments/payment-routing-service"
import { resolveProviderAwareMobileCheckoutPresentation } from "@/lib/payments/mobile-checkout-presentation"
import { inferLocationCurrency } from "@/lib/location-currency"
import { buildPaymentOperationKey } from "@/lib/payments/payment-operations"
import { createProviderCheckoutEnvelopeFromState } from "@/lib/payments/provider-checkout-service"
import { loadProviderCheckoutOperation } from "@/lib/payments/payment-operation-service"
import {
  isCustomerPaymentAttemptClosed,
  nextCreditPurchaseAttemptId,
} from "@/lib/payments/payment-attempt-keys"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"
import { resolveStandardCreditClassTypes } from "@/lib/standard-credit-price"
import {
  applySpecialOfferCheckoutToFlow,
  assertSpecialOfferCreditsCurrency,
  attachSpecialOfferRedemptionToPayment,
  prepareSpecialOfferCreditsCheckout,
  readSpecialOfferCheckoutToken,
  releaseSpecialOfferReservation,
  reserveSpecialOfferForCreditsCheckout,
  specialOfferErrorResponse,
} from "@/lib/special-offers"

class CreditPurchaseAttemptMismatchError extends Error {}

const MAX_CREDIT_PURCHASE_ATTEMPT_RETRIES = 20

const MOBILE_NATIVE_RETURN_URL_PATTERN =
  /^[a-z][a-z0-9+.-]*:\/\/stripe-redirect$/i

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
  // A "buy without picking a class" special offer: its hold, released if the checkout fails.
  let specialOfferRedemptionId: string | null = null
  try {
    const { subdomain } = await params
    const body = await request.json()
    const specialOfferToken = readSpecialOfferCheckoutToken(body)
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
    const customerSavedMethodConsentRequested =
      body?.customerSavedMethodConsent !== undefined &&
      body?.customerSavedMethodConsent !== null
    const requestedCheckoutPresentation =
      body?.checkoutPresentation === "NATIVE_SDK"
        ? "NATIVE_SDK"
        : body?.checkoutPresentation === "EMBEDDED_WEB"
          ? "EMBEDDED_WEB"
          : "HOSTED_REDIRECT"
    const nativeReturnUrl =
      typeof body?.nativeReturnUrl === "string"
        ? body.nativeReturnUrl.trim()
        : null
    const presentedCurrency =
      typeof body?.currency === "string" && body.currency.trim()
        ? normalizeCurrencyCode(body.currency)
        : null
    if (promotionCode && purchaseFor === "gift") {
      return NextResponse.json({ error: "Discount codes are not available for gift purchases." }, { status: 400 })
    }
    if (promotionCode && !promotionAttemptId) {
      return NextResponse.json({ error: "Apply the discount code again before paying." }, { status: 400 })
    }
    if (
      customerSavedMethodConsentRequested &&
      !isProviderCustomerSavedMethodConsentRequest(
        body?.customerSavedMethodConsent
      )
    ) {
      return NextResponse.json(
        { error: "Accept the save-payment-method option again before continuing" },
        { status: 400 }
      )
    }
    if (
      requestedCheckoutPresentation === "NATIVE_SDK" &&
      (!nativeReturnUrl || !MOBILE_NATIVE_RETURN_URL_PATTERN.test(nativeReturnUrl))
    ) {
      return NextResponse.json(
        { error: "nativeReturnUrl is invalid" },
        { status: 400 }
      )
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

    const decoded = await resolveCreditPurchaseClientIdentity(request, {
      studioId: studio.id,
      studioSubdomain: studio.subdomain,
    })
    if (!decoded) {
      return NextResponse.json({ error: "Please sign in before buying credits" }, { status: 401 })
    }

    const [client, location, requestedClassType] = await Promise.all([
      db.client.findFirst({
        where: { id: decoded.clientId, studioId: studio.id },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          stripeCustomerId: true,
        },
      }),
      db.location.findFirst({
        where: { id: locationId, studioId: studio.id, isActive: true },
        select: {
          id: true,
          name: true,
          city: true,
          state: true,
          zipCode: true,
          timezone: true,
        },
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
    // Credits bought on their own always use the location's normal class price, never the price
    // of whichever class was on screen (RRF-040: an ordinary credit sold at the retreat price).
    const standardCreditClassTypeId = (
      await resolveStandardCreditClassTypes({
        studioId: studio.id,
        bookingFlowConfig: studio.appConfig?.bookingFlowConfig,
        locations: [location],
      })
    ).get(location.id)
    // An event never prices an ordinary credit (a €10 workshop must not sell €10 credits).
    const requestedCreditClassType =
      requestedClassType && !classEventSettingsFromConfig(requestedClassType.bookingFlowConfig).isEvent
        ? requestedClassType
        : null
    const classType =
      standardCreditClassTypeId && standardCreditClassTypeId !== requestedCreditClassType?.id
        ? (await db.classType.findFirst({
            where: { id: standardCreditClassTypeId, studioId: studio.id, isActive: true },
            select: { id: true, name: true, price: true, bookingFlowConfig: true },
          })) || requestedCreditClassType
        : requestedCreditClassType
    if (!classType && requestedClassType) {
      return NextResponse.json(
        { error: "Class credits can't be bought for an event. Choose one of the studio's classes to buy credits.", code: "EVENT_NOT_A_CREDIT" },
        { status: 400 }
      )
    }
    if (!classType) {
      return NextResponse.json({ error: "Credit type not found" }, { status: 404 })
    }

    // On a "buy without picking a class" offer link the offer is the only thing on sale, as a
    // class pack at the offer's own price for this location.
    const specialOfferCheckout = specialOfferToken
      ? await prepareSpecialOfferCreditsCheckout({
          token: specialOfferToken,
          studio: { id: studio.id },
          signedInClientId: client.id,
          location,
          hasPromotionCode: Boolean(promotionCode),
          isGift: purchaseFor === "gift",
        })
      : null
    const bookingFlow = applySpecialOfferCheckoutToFlow(
      resolveClassBookingFlowForLocation({
        studioConfig: studio.appConfig?.bookingFlowConfig,
        classOverride: classType.bookingFlowConfig,
        locationId: location.id,
        locationName: location.name,
      }),
      specialOfferCheckout
    )
    const bookingType = normalizeRequestedBookingType(rawBookingType, bookingFlow.defaultMode)
    if (!isBookingTypeAllowed(bookingFlow, bookingType)) {
      return NextResponse.json({ error: "This credit option is not available" }, { status: 400 })
    }

    const bookingOffer = resolveBookingFlowOffer(bookingFlow, bookingType, rawOfferId)
    if (!bookingOffer) {
      return NextResponse.json({ error: "This credit offer is not available" }, { status: 400 })
    }
    // Never charge for a different offer than the one the customer saw: an offer id this location
    // doesn't have is refused rather than swapped for the default.
    if (rawOfferId && bookingOffer.id !== rawOfferId) {
      return NextResponse.json(
        { error: "This credit offer has changed. Refresh the page and choose again.", code: "CREDIT_OFFER_CHANGED" },
        { status: 409 }
      )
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
      const introRule = getIntroOfferEligibility(studio.appConfig?.bookingFlowConfig)
      if (!(await isClientIntroEligible(db, { studioId: studio.id, clientId: client.id, rule: introRule }))) {
        return NextResponse.json({ error: introIneligibleMessage(introRule) }, { status: 400 })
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

    const providerEnvironment = paymentProviderRuntimeEnvironment()
    const providerRouteCandidates = await db.paymentRoute.findMany({
      where: {
        studioId: studio.id,
        locationId: location.id,
        locationScopeKey: paymentLocationScopeKey(location.id),
        purpose: "ON_SESSION",
        environment: providerEnvironment,
      },
      include: PAYMENT_ROUTE_CANDIDATE_INCLUDE,
    })
    const locationAccountCurrency = studio.stripeAccounts.find(
      (account) =>
        account.locationId === location.id &&
        account.disabledAt === null &&
        account.status !== "DISABLED"
    )?.currency
    const currency = normalizeCurrencyCode(
      locationAccountCurrency ||
        inferLocationCurrency(location, studio.stripeCurrency || "usd")
    )
    if (specialOfferCheckout) {
      assertSpecialOfferCreditsCurrency(specialOfferCheckout, currency, location.name)
    }
    if (presentedCurrency && presentedCurrency !== currency) {
      return NextResponse.json(
        {
          error:
            "The displayed price currency changed before checkout. Refresh the booking page before paying.",
          code: "PAYMENT_PRICE_CURRENCY_CHANGED",
        },
        { status: 409 }
      )
    }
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

    let normalizedGiftRecipient: {
      firstName: string
      lastName: string
      email: string
      personalMessage: string | null
      claimExpiresAfterDays: number | null
    } | null = null
    if (purchaseFor === "gift") {
      const recipient = body?.giftRecipient
      try {
        normalizedGiftRecipient = {
          firstName: normalizeGiftName(recipient?.firstName, "Recipient first name"),
          lastName: normalizeGiftName(recipient?.lastName, "Recipient last name"),
          email: normalizeGiftEmail(recipient?.email),
          personalMessage: normalizeGiftMessage(
            recipient?.message,
            giftConfig.allowPersonalMessage
          ),
          claimExpiresAfterDays: giftConfig.claimExpiresAfterDays,
        }
      } catch (error) {
        return NextResponse.json(
          {
            error:
              error instanceof Error
                ? error.message
                : "Recipient details are invalid",
          },
          { status: 400 }
        )
      }
      const checkedRecipient = normalizedGiftRecipient
      if (
        !checkedRecipient ||
        !/^\S+@\S+\.\S+$/.test(checkedRecipient.email) ||
        checkedRecipient.email.length > 320
      ) {
        return NextResponse.json(
          { error: "A valid recipient email is required" },
          { status: 400 }
        )
      }
      if (checkedRecipient.email === normalizeGiftEmail(client.email)) {
        return NextResponse.json(
          {
            error:
              "Use the normal credit purchase option when buying for yourself",
          },
          { status: 400 }
        )
      }
    }

    const emergencyBackupRequested =
      isBackupStripeRequestedForStudio(studio)
    const availableProviderRoutes = listAvailablePaymentRoutes(
      providerRouteCandidates.map(toPaymentRouteCandidate)
    )
    const configuredRouteMatchesCurrency = providerRouteCandidates.some(
      (route) => normalizeCurrencyCode(route.currency) === currency
    )
    const providerRouteMatchesCurrency = availableProviderRoutes.some(
      (route) => normalizeCurrencyCode(route.currency) === currency
    )
    const genericRouteConfigured =
      providerRouteMatchesCurrency && !emergencyBackupRequested
    // A one-off-only processor (no renewal route) sells memberships one paid
    // period at a time and auto-renew packs as ordinary packs.
    const providerRenewsPayments = genericRouteConfigured
      ? await paymentRouteRenewalsConfigured({
          studioId: studio.id,
          locationId: location.id,
          currency,
          environment: providerEnvironment,
        })
      : true
    if (
      providerRouteCandidates.length > 0 &&
      !configuredRouteMatchesCurrency &&
      !emergencyBackupRequested
    ) {
      return NextResponse.json(
        {
          error:
            `No payment route matches the authoritative ${currency.toUpperCase()} credit price. The studio must correct the location route before taking payment.`,
          code: "PAYMENT_ROUTE_CURRENCY_MISMATCH",
        },
        { status: 409 }
      )
    }
    if (
      providerRouteCandidates.length > 0 &&
      !genericRouteConfigured &&
      !emergencyBackupRequested
    ) {
      return NextResponse.json(
        {
          error:
            "This studio's payment account is not currently available for credit purchases. No legacy payment account was used.",
          code: "PROVIDER_PAYMENT_ROUTE_UNAVAILABLE",
        },
        { status: 503 }
      )
    }
    if (
      !genericRouteConfigured &&
      !emergencyBackupRequested &&
      !legacyStudioStripeInfrastructureEnabled()
    ) {
      return NextResponse.json(
        {
          error:
            "This location has no active payment processor. Ask the studio to finish payment setup.",
          code: "PROVIDER_ROUTE_PURPOSE_MISSING",
        },
        { status: 409 }
      )
    }

    const startProviderNeutralCheckout = async (input: {
      finalAmountMinor: number
      discountAmountMinor: number
      promotionRedemptionId: string | null
      attemptId?: string
      attemptRetries?: number
    }): Promise<NextResponse> => {
      const attemptId = input.attemptId ?? purchaseAttemptId
      if (!attemptId) {
        throw new CreditPurchaseAttemptMismatchError(
          "A durable purchase attempt is required"
        )
      }
      if (autoRenew && (bookingType !== "pack" || purchaseFor !== "self")) {
        await releasePromotionReservation(input.promotionRedemptionId)
        promotionRedemptionId = null
        await releaseSpecialOfferReservation(specialOfferRedemptionId)
        specialOfferRedemptionId = null
        return NextResponse.json(
          {
            error: "Only a class pack bought for your own account can auto-renew.",
            code: "PROVIDER_RECURRING_AGREEMENT_REQUIRED",
          },
          { status: 409 }
        )
      }
      if (input.finalAmountMinor <= 0) {
        await releasePromotionReservation(input.promotionRedemptionId)
        promotionRedemptionId = null
        await releaseSpecialOfferReservation(specialOfferRedemptionId)
        specialOfferRedemptionId = null
        return NextResponse.json(
          {
            error:
              "A fully discounted credit purchase must be completed without opening a provider checkout.",
            code: "ZERO_VALUE_PROVIDER_CHECKOUT_UNSUPPORTED",
          },
          { status: 409 }
        )
      }
      const existingAttempts = await db.payment.findMany({
        where: {
          studioId: studio.id,
          clientId: client.id,
          bookingSettlementPlan: {
            path: ["purchaseAttemptId"],
            equals: attemptId,
          },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          amount: true,
          amountMinor: true,
          currency: true,
          status: true,
          origin: true,
          locationId: true,
          providerAccountId: true,
          bookingSettlementPlan: true,
          bookingSettlementPlanHash: true,
          promotionRedemption: { select: { id: true } },
          paymentOperations: {
            where: { type: "CREATE_PAYMENT" },
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { id: true, status: true, updatedAt: true },
          },
        },
      })
      if (existingAttempts.length > 1) {
        throw new CreditPurchaseAttemptMismatchError(
          "Duplicate credit-purchase attempts require manual review"
        )
      }
      let existingStoredPlan: ReturnType<
        typeof parseProviderCreditPurchasePlan
      > | null = null
      if (existingAttempts[0]) {
        try {
          existingStoredPlan = parseProviderCreditPurchasePlan(
            existingAttempts[0].bookingSettlementPlan
          )
        } catch {
          throw new CreditPurchaseAttemptMismatchError(
            "This purchase attempt belongs to an incompatible historical checkout. Start a new checkout."
          )
        }
      }
      const stablePurchaseStartedAt = existingStoredPlan
        ? new Date(existingStoredPlan.purchaseStartedAt)
        : intervalStart
      const stableIntervalEnd =
        bookingType === "recurring" && "billingInterval" in bookingOffer
          ? addBillingInterval(
              stablePurchaseStartedAt,
              bookingOffer.billingInterval,
              bookingOffer.intervalCount
            )
          : null
      const plan = buildProviderCreditPurchasePlan({
        purchaseKind:
          purchaseFor === "gift" ? "gift_credits" : "credits_only",
        purchaseAttemptId: attemptId,
        purchaseStartedAt: stablePurchaseStartedAt.toISOString(),
        studioId: studio.id,
        clientId: client.id,
        locationId: location.id,
        locationName: location.name,
        classTypeId: classType.id,
        classTypeName: classType.name,
        currency,
        paymentAmountMinor: input.finalAmountMinor,
        subtotalAmountMinor: subtotalMinor,
        discountAmountMinor: input.discountAmountMinor,
        bookingType,
        offerId: bookingOffer.id,
        offerLabel: purchaseOfferLabel,
        creditsPurchased,
        packExpiresAfterDays: expiresAfterDays,
        ...(bookingType === "recurring" &&
        "billingInterval" in bookingOffer &&
        stableIntervalEnd
          ? {
              autoRenew: true as const,
              renewalAmountMinor: subtotalMinor,
              recurringInterval: bookingOffer.billingInterval,
              recurringIntervalCount: bookingOffer.intervalCount,
              currentIntervalEnd: stableIntervalEnd.toISOString(),
            }
          : bookingType === "pack" && autoRenew && providerRenewsPayments
          ? {
              autoRenew: true as const,
              renewalAmountMinor: subtotalMinor,
            }
          : {}),
        promotionRedemptionId: input.promotionRedemptionId,
        giftRecipient: normalizedGiftRecipient,
      })
      const planHash = hashProviderCreditPurchasePlan(plan)
      const returnSource = body?.returnSource === "embed" ? "embed" : "book"
      const checkoutOrigin = getProviderCheckoutPublicConfiguration().checkoutBaseUrl
      if (
        customerSavedMethodConsentRequested &&
        providerCreditPurchaseAutoRenews(plan)
      ) {
        throw new CreditPurchaseAttemptMismatchError(
          "This purchase already uses the separate recurring-payment authorisation"
        )
      }
      const customerSavedMethodConsent = customerSavedMethodConsentRequested
        ? createProviderCustomerSavedMethodConsentEvidence({
            request: body?.customerSavedMethodConsent,
            checkoutBaseUrl: checkoutOrigin,
            source:
              decoded.source === "mobile"
                ? "mobile_booking"
                : body?.returnSource === "embed"
                  ? "web_embed"
                  : "web_booking",
            evidence: {
              purchaseKind:
                purchaseFor === "gift" ? "gift_credits" : "credits_only",
              bookingType,
              offerId: bookingOffer.id,
              locationId: location.id,
              currency,
              amountMinor: input.finalAmountMinor,
              providerCreditSettlementPlanHash: planHash,
            },
          })
        : null
      const returnUrl = new URL(
        `/${encodeURIComponent(subdomain)}/${returnSource}`,
        checkoutOrigin
      )
      if (providerCreditPurchaseAutoRenews(plan)) {
        returnUrl.pathname = `/${encodeURIComponent(subdomain)}/${returnSource === "embed" ? "embed/account" : "account"}`
        returnUrl.search = ""
        returnUrl.searchParams.set("tab", "subscriptions")
        returnUrl.searchParams.set("payment_return", "credits")
      } else {
        returnUrl.searchParams.set("payment_view", "credits")
      }
      const existing = existingAttempts[0]
      if (existing) {
        const storedPlan = existingStoredPlan!
        const existingOperation = existing.paymentOperations[0]
        // The app keeps one attempt id per offer until a purchase succeeds.
        // Once that checkout is closed, move on to a fresh attempt instead of
        // leaving the customer stuck on it. Offer and discount holds can
        // still be tied to the closed checkout, so those keep the original
        // behaviour.
        const sharesDiscountHold =
          Boolean(input.promotionRedemptionId) &&
          input.promotionRedemptionId === existing.promotionRedemption?.id
        if (
          existingOperation &&
          isCustomerPaymentAttemptClosed(existingOperation, new Date()) &&
          !specialOfferRedemptionId &&
          !sharesDiscountHold &&
          (input.attemptRetries ?? 0) < MAX_CREDIT_PURCHASE_ATTEMPT_RETRIES
        ) {
          return startProviderNeutralCheckout({
            ...input,
            attemptId: nextCreditPurchaseAttemptId(attemptId),
            attemptRetries: (input.attemptRetries ?? 0) + 1,
          })
        }
        const mismatch =
          hashProviderCreditPurchasePlan(storedPlan) !== planHash ||
          existing.bookingSettlementPlanHash !== planHash ||
          JSON.stringify(storedPlan) !== JSON.stringify(plan) ||
          (existing.amountMinor ?? existing.amount) !== input.finalAmountMinor ||
          normalizeCurrencyCode(existing.currency) !== currency ||
          existing.locationId !== location.id ||
          existing.origin !==
            (purchaseFor === "gift" ? "GIFT" : "CREDIT_PURCHASE") ||
          (existing.promotionRedemption?.id || null) !==
            input.promotionRedemptionId ||
          existing.status === "REFUNDED" ||
          existing.status === "PARTIALLY_REFUNDED" ||
          !existing.providerAccountId ||
          !existing.paymentOperations[0]
        if (mismatch) {
          throw new CreditPurchaseAttemptMismatchError(
            "This credit-purchase attempt no longer matches its original payment. Start a new checkout."
          )
        }
        const state = await loadProviderCheckoutOperation(
          existing.paymentOperations[0].id
        )
        if (!state) {
          throw new CreditPurchaseAttemptMismatchError(
            "This credit-purchase attempt requires manual review"
          )
        }
        const configuration = getProviderCheckoutPublicConfiguration()
        if (specialOfferRedemptionId) {
          await attachSpecialOfferRedemptionToPayment(db, {
            redemptionId: specialOfferRedemptionId,
            paymentId: existing.id,
            studioId: studio.id,
            clientId: client.id,
          })
          specialOfferRedemptionId = null
        }
        promotionRedemptionId = null
        return NextResponse.json({
          checkout: createProviderCheckoutEnvelopeFromState({
            state,
            purpose:
              purchaseFor === "gift"
                ? "GIFT_CREDIT_PURCHASE"
                : "CREDIT_PURCHASE",
            checkoutBaseUrl: configuration.checkoutBaseUrl,
            checkoutAccessSecret: configuration.checkoutAccessSecret,
            cancelUrl: returnUrl.toString(),
          }),
          paymentId: existing.id,
          amount: input.finalAmountMinor,
          currency,
          bookingType,
          offerId: bookingOffer.id,
          creditsPurchased,
          autoRenew: providerCreditPurchaseAutoRenews(storedPlan),
          locationName: location.name,
          classTypeName: classType.name,
          purchaseFor,
        })
      }
      const resolvedProviderRoute = resolveStrictPaymentRoute({
        studioId: studio.id,
        locationId: location.id,
        currency,
        purpose: "ON_SESSION",
        environment: providerEnvironment,
        routes: providerRouteCandidates.map(toPaymentRouteCandidate),
      })
      const checkoutPresentation =
        resolveProviderAwareMobileCheckoutPresentation({
          requested: requestedCheckoutPresentation,
          provider: resolvedProviderRoute.provider,
          nativeReturnUrl,
        })
      const onePaidPeriod =
        providerCreditPurchaseAutoRenews(plan) && !providerRenewsPayments
      const recurringSetup = providerCreditPurchaseAutoRenews(plan) && !onePaidPeriod
        ? {
            consent: createProviderRecurringConsentEvidence({
              request: body?.recurringConsent,
              checkoutBaseUrl: checkoutOrigin,
              source:
                decoded.source === "mobile"
                  ? "mobile_booking"
                  : body?.returnSource === "embed"
                    ? "web_embed"
                    : "web_booking",
              evidence: {
                purchaseKind: "credits_only",
                bookingType,
                offerId: bookingOffer.id,
                locationId: location.id,
                currency,
                amountMinor: input.finalAmountMinor,
                renewalAmountMinor: plan.renewalAmountMinor,
                creditsPurchased,
                providerCreditSettlementPlanHash: planHash,
              },
            }),
            customer: await prepareProviderRecurringCheckoutCustomer({
              studioId: studio.id,
              client: {
                id: client.id,
                email: client.email,
                firstName: client.firstName,
                lastName: client.lastName,
                phone: client.phone,
              },
              locationId: location.id,
              currency,
              presentationPreference:
                checkoutPresentation,
            }),
          }
        : null
      const customerSavedMethods = !recurringSetup && !onePaidPeriod
        ? await prepareProviderCustomerSavedMethodCheckout({
            studioId: studio.id,
            client: {
              id: client.id,
              email: client.email,
              firstName: client.firstName,
              lastName: client.lastName,
              phone: client.phone,
            },
            locationId: location.id,
            currency,
            saveRequested: Boolean(customerSavedMethodConsent),
          })
        : null
      if (recurringSetup?.customer.requiresPostPaymentSetup) {
        // The slim embed account page has no renewal set-up step.
        returnUrl.pathname = `/${encodeURIComponent(subdomain)}/account`
        returnUrl.searchParams.set("recurring_setup", "required")
      }
      const started = await getProviderCheckoutService().start({
        studioId: studio.id,
        clientId: client.id,
        locationId: location.id,
        amountMinor: input.finalAmountMinor,
        currency,
        description: `${purchaseOfferLabel} - ${location.name}`,
        purpose:
          purchaseFor === "gift"
            ? "GIFT_CREDIT_PURCHASE"
            : "CREDIT_PURCHASE",
        origin: (purchaseFor === "gift" ? "GIFT" : "CREDIT_PURCHASE") as PaymentOrigin,
        collectionMethod: "ONLINE",
        operationKey: buildPaymentOperationKey({
          type: "credit-purchase",
          studioId: studio.id,
          resourceId: `${client.id}:${attemptId}`,
        }),
        metadata: {
          purchaseKind: plan.purchaseKind,
          providerCreditSettlementPlanHash: planHash,
          creditPurchaseAttemptId: attemptId,
          ...(recurringSetup
            ? {
                recurringConsentVersion: String(
                  recurringSetup.consent.version
                ),
                recurringConsentTermsHash:
                  recurringSetup.consent.termsTextHash,
              }
            : {}),
        },
        requestFingerprintPayload: {
          version: 1,
          purpose: plan.purchaseKind,
          planHash,
          studioId: studio.id,
          clientId: client.id,
          locationId: location.id,
          amountMinor: input.finalAmountMinor,
          currency,
          recurringConsentVersion: recurringSetup?.consent.version || null,
          recurringConsentTermsHash:
            recurringSetup?.consent.termsTextHash || null,
          customerSavedMethodConsentVersion:
            customerSavedMethodConsent?.version || null,
          customerSavedMethodConsentTermsHash:
            customerSavedMethodConsent?.termsTextHash || null,
        },
        clientReturnUrl: returnUrl.toString(),
        clientCancelUrl: returnUrl.toString(),
        environment: providerEnvironment,
        presentationPreference:
          checkoutPresentation,
        nativeReturnUrl:
          checkoutPresentation === "NATIVE_SDK" ? nativeReturnUrl! : undefined,
        savePaymentMethod:
          recurringSetup?.customer.checkoutCanSavePaymentMethod === true ||
          Boolean(customerSavedMethodConsent),
        savePaymentMethodFor: recurringSetup
          ? "MERCHANT"
          : customerSavedMethodConsent
            ? "CUSTOMER"
            : undefined,
        storedCredentialUsage:
          recurringSetup?.customer.checkoutCanSavePaymentMethod === true
            ? "RECURRING"
            : undefined,
        expectedProviderAccountId:
          recurringSetup?.customer.route.providerAccountId ||
          customerSavedMethods?.route.providerAccountId,
        providerCustomerId:
          recurringSetup?.customer.externalCustomerId ||
          customerSavedMethods?.externalCustomerId,
        customerSavedPaymentMethods:
          customerSavedMethods?.savedPaymentMethods || [],
        localMetadata: {
          version: 1,
          providerCreditSettlementPlanHash: planHash,
          ...(customerSavedMethodConsent
            ? {
                customerSavedMethodConsent: {
                  version: customerSavedMethodConsent.version,
                  source: customerSavedMethodConsent.source,
                  termsTextHash: customerSavedMethodConsent.termsTextHash,
                  termsUrl: customerSavedMethodConsent.termsUrl,
                  consentedAt:
                    customerSavedMethodConsent.consentedAt.toISOString(),
                  evidence: customerSavedMethodConsent.evidence,
                },
              }
            : {}),
          ...(recurringSetup
            ? {
                recurringConsent: {
                  version: recurringSetup.consent.version,
                  source: recurringSetup.consent.source,
                  termsTextHash: recurringSetup.consent.termsTextHash,
                  termsUrl: recurringSetup.consent.termsUrl,
                  consentedAt:
                    recurringSetup.consent.consentedAt.toISOString(),
                  evidence: recurringSetup.consent.evidence,
                },
                recurringAcquisition: {
                  version: 1,
                  checkoutCanSavePaymentMethod:
                    recurringSetup.customer.checkoutCanSavePaymentMethod,
                  requiresPostPaymentSetup:
                    recurringSetup.customer.requiresPostPaymentSetup,
                  setupRouteId: recurringSetup.customer.setupRoute.routeId,
                },
              }
            : onePaidPeriod
              ? { recurringAcquisition: ONE_PAID_PERIOD_RECURRING_ACQUISITION }
              : {}),
        },
        paymentData: {
          subtotalAmountMinor: subtotalMinor,
          discountAmountMinor: input.discountAmountMinor,
          bookingSettlementPlan: plan,
          bookingSettlementPlanHash: planHash,
          promotionRedemptionId: input.promotionRedemptionId,
          initialProviderCustomerRefId:
            recurringSetup?.customer.providerCustomerRefId ||
            customerSavedMethods?.providerCustomerRefId,
        },
      })
      if (specialOfferRedemptionId) {
        await attachSpecialOfferRedemptionToPayment(db, {
          redemptionId: specialOfferRedemptionId,
          paymentId: started.paymentId,
          studioId: studio.id,
          clientId: client.id,
        })
        specialOfferRedemptionId = null
      }
      promotionRedemptionId = null
      return NextResponse.json({
        checkout: started.checkout,
        paymentId: started.paymentId,
        amount: input.finalAmountMinor,
        currency,
        bookingType,
        offerId: bookingOffer.id,
        creditsPurchased,
        autoRenew: providerCreditPurchaseAutoRenews(plan) && !onePaidPeriod,
        locationName: location.name,
        classTypeName: classType.name,
        purchaseFor,
      })
    }

    if (purchaseFor === "gift") {
      if (genericRouteConfigured) {
        return startProviderNeutralCheckout({
          finalAmountMinor: amountMinor,
          discountAmountMinor: 0,
          promotionRedemptionId: null,
        })
      }

      const recipientFirstName = normalizedGiftRecipient!.firstName
      const recipientLastName = normalizedGiftRecipient!.lastName
      const recipientEmail = normalizedGiftRecipient!.email
      const personalMessage = normalizedGiftRecipient!.personalMessage

      const paymentRoute = resolveStripePaymentRoute(studio, {
        locationId: location.id,
        currency,
      })
      try {
        await verifyStripePaymentRouteCanCharge(paymentRoute)
      } catch (error) {
        return NextResponse.json(
          {
            error:
              error instanceof Error
                ? error.message
                : "This studio has not set up payments for the selected location yet",
          },
          { status: 400 }
        )
      }
      if (!paymentRoute.accountScopeId) {
        return NextResponse.json(
          { error: "The payment account could not be identified" },
          { status: 400 }
        )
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
      }).catch(() => null)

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

    const promotionReservationKey = `credit-promo:${studio.id}:${client.id}:${promotionAttemptId}`
    if (promotionCode && promotionAttemptId) {
      await releaseClientOpenCheckoutsForPromotion({
        studioId: studio.id,
        clientId: client.id,
        code: promotionCode,
        reservationKey: promotionReservationKey,
      })
    }
    const promotion = promotionCode && promotionAttemptId
      ? await reservePromotionForCheckout({
          code: promotionCode,
          reservationKey: promotionReservationKey,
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

    if (specialOfferCheckout) {
      if (!purchaseAttemptId) {
        throw new CreditPurchaseAttemptMismatchError("A durable purchase attempt is required")
      }
      const reservation = await reserveSpecialOfferForCreditsCheckout(specialOfferCheckout, {
        studioId: studio.id,
        clientId: client.id,
        purchaseAttemptId,
        amountMinor,
        currency,
        locationId: location.id,
      })
      specialOfferRedemptionId = reservation.redemptionId
    }

    if (genericRouteConfigured) {
      return startProviderNeutralCheckout({
        finalAmountMinor: amountMinor,
        discountAmountMinor: promotion?.discountAmountMinor || 0,
        promotionRedemptionId: promotion?.redemptionId || null,
      })
    }

    if (bookingType === "recurring" || autoRenew) {
      createProviderRecurringConsentEvidence({
        request: body?.recurringConsent,
        checkoutBaseUrl:
          getProviderCheckoutPublicConfiguration().checkoutBaseUrl,
        source: decoded.source === "mobile" ? "mobile_booking" : "web_booking",
        evidence: {
          purchaseKind: "credits_only",
          bookingType,
          offerId: bookingOffer.id,
          locationId: location.id,
          currency,
          amountMinor,
          creditsPurchased,
          paymentPath: "legacy_stripe",
        },
      })
    }

    if (!purchaseAttemptId) {
      throw new Error("A durable purchase attempt is required")
    }

    // A refusal below returns without reaching the catch, so it lets the held discount code and
    // offer use go itself (neither is on a payment yet).
    const releaseHeldUses = async () => {
      await releasePromotionReservation(promotionRedemptionId)
      promotionRedemptionId = null
      await releaseSpecialOfferReservation(specialOfferRedemptionId)
      specialOfferRedemptionId = null
    }

    // Compatibility tail only: legacy Stripe routing is used exclusively when
    // this exact location/currency has no provider-neutral route configured.
    const paymentRoute = resolveStripePaymentRoute(studio, {
      locationId: location.id,
      currency,
    })
    try {
      await verifyStripePaymentRouteCanCharge(paymentRoute)
    } catch (error) {
      await releaseHeldUses()
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : "This studio has not set up payments for the selected location yet",
        },
        { status: 400 }
      )
    }
    if (!paymentRoute.accountScopeId) {
      await releaseHeldUses()
      return NextResponse.json(
        { error: "The payment account could not be identified" },
        { status: 400 }
      )
    }
    const accountScopeId = paymentRoute.accountScopeId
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
    let customerEphemeralKeySecret: string | null = null
    if (decoded.source === "mobile") {
      try {
        const ephemeralKey = await runtime.stripe.ephemeralKeys.create(
          { customer: stripeCustomerId },
          getStripeRequestOptions(runtime, {
            apiVersion: "2025-12-15.clover",
          })
        )
        customerEphemeralKeySecret = ephemeralKey.secret || null
      } catch (error) {
        console.error("Failed to prepare native credit PaymentSheet:", error)
        await releaseHeldUses()
        return NextResponse.json(
          { error: "Payment could not be prepared" },
          { status: 503 }
        )
      }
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
      if (specialOfferRedemptionId) {
        await attachSpecialOfferRedemptionToPayment(tx, {
          redemptionId: specialOfferRedemptionId,
          paymentId: createdPayment.id,
          studioId: studio.id,
          clientId: client.id,
        })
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
            ...(bookingType === "recurring" || autoRenew
              ? { setup_future_usage: "off_session" as const }
              : customerSavedMethodConsentRequested
                ? { setup_future_usage: "on_session" as const }
                : {}),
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

    specialOfferRedemptionId = null
    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: durable.payment.id,
      connectedAccountId: runtime.connectedAccountId,
      publishableKey: runtime.publishableKey,
      customerId: decoded.source === "mobile" ? stripeCustomerId : null,
      customerEphemeralKeySecret,
      merchantDisplayName: studio.name,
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
    // Only a hold that never reached a payment is let go; one on a payment follows the payment.
    await releaseSpecialOfferReservation(specialOfferRedemptionId).catch((releaseError) => {
      console.error("Failed to release special offer hold:", releaseError)
    })
    console.error("Error creating credit purchase intent:", error)
    const specialOfferError = specialOfferErrorResponse(error)
    if (specialOfferError) {
      return NextResponse.json(
        { error: specialOfferError.error, code: specialOfferError.code },
        { status: specialOfferError.status }
      )
    }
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
    const paymentCode =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : null
    if (
      paymentCode?.startsWith("PAYMENT_ROUTE_") ||
      paymentCode?.startsWith("RECURRING_") ||
      paymentCode?.startsWith("CHECKOUT_") ||
      paymentCode === "PAYMENT_OPERATION_CONFLICT"
    ) {
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : "The selected location's payment account is unavailable",
          code: paymentCode,
        },
        {
          status:
            paymentCode?.startsWith("RECURRING_")
              ? 400
              : paymentCode === "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN"
                ? 409
                : 503,
        }
      )
    }
    return NextResponse.json({ error: "Failed to create credit purchase" }, { status: 500 })
  }
}
