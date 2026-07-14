import { NextRequest, NextResponse } from "next/server"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import type Stripe from "stripe"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { sendMobilePushNotification } from "@/lib/mobile-push"
import {
  createFutureMembershipBookingReservation,
  resolveFutureMembershipBookingReservation,
  triggerClientPackAutoRenew,
  upsertClientPackAutoRenewPlan,
} from "@/lib/client-booking-plans"
import { scheduleAutomationJobsForBookingCreated } from "@/lib/automation-jobs"
import { lockClassSession } from "@/lib/db-locks"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { requireCustomerCardOnFilePaymentMethodForRuntime } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import {
  assertStripePaymentRouteCanCharge,
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntime,
  resolveStripePaymentRoute,
  verifyStripeProcessorCanCharge,
  type StripeProcessor,
} from "@/lib/stripe-payment-processor"
import { buildBookingCashAllocations } from "@/lib/booking-cash-allocation"
import {
  decrementClientCredit,
  findAutoRenewPackPlanForCreditBalance,
  getClientCreditBalance,
  grantClientCredits,
} from "@/lib/location-scoped-credits"
import {
  type BookingFlowMode,
  calculateBookingFlowPrice,
  isBookingTypeAllowed,
  resolveBookingFlowOffer,
  resolveClassBookingFlowForLocation,
} from "@/lib/booking-flow-config"
import {
  PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
  executeReservedPaymentRefund,
  reservePaymentRefundAttempt,
} from "@/lib/payment-refund-service"
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"
import {
  buildRyftStoredPaymentOperationReservation,
  chargeRyftStoredPaymentMethod,
} from "@/lib/provider-off-session-payments"
import { resolveRyftPaymentRoute, type RyftPaymentRoute } from "@/lib/ryft-payment-routing"
import {
  buildRyftInitialRecurringDetail,
  type RyftCheckoutContext,
} from "@/lib/ryft-payment-safety"
import {
  createRyftPaymentSessionForReservedPayment,
  readRyftCheckoutContext,
  RyftPaymentOperationError,
} from "@/lib/ryft-payment-service"

function bookingConfirmationRollbackOperationKey(paymentId: string) {
  return `booking-confirm:${paymentId}:rollback:v1`
}

const COMMITTED_PAYMENT_REFUND_STATUSES = new Set([
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
])

function isExactBookingConfirmationRollback(
  refund: { source: string; operationKey: string },
  paymentId: string
) {
  return (
    refund.source === PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK &&
    refund.operationKey === bookingConfirmationRollbackOperationKey(paymentId)
  )
}

function hasCommittedConflictingPaymentRefund(
  refunds: ReadonlyArray<{ status: string; source: string; operationKey: string }>,
  paymentId: string
) {
  return refunds.some(
    (refund) =>
      COMMITTED_PAYMENT_REFUND_STATUSES.has(refund.status) &&
      !isExactBookingConfirmationRollback(refund, paymentId)
  )
}

function getStripePaymentIntentIdFromError(error: unknown) {
  if (!error || typeof error !== "object" || !("payment_intent" in error)) {
    return null
  }
  const paymentIntent = (error as { payment_intent?: string | { id?: string } }).payment_intent
  if (typeof paymentIntent === "string") return paymentIntent.trim() || null
  return typeof paymentIntent?.id === "string" ? paymentIntent.id.trim() || null : null
}

function formatStartTime(value: Date) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(value)
}

type MobilePaidBookingStudio = {
  id: string
  subdomain: string
  name?: string | null
  paymentProvider: string | null
  locationScopedCreditsEnabled: boolean
  stripeAccountId: string | null
  stripeChargesEnabled: boolean
  backupStripeEnabled: boolean
  stripePayoutsEnabled: boolean
  stripeOnboardingComplete: boolean
  stripeCurrency: string | null
  multiStripeAccountsAllowed: boolean | null
  multiStripeAccountsEnabled: boolean | null
  stripeAccounts: Array<{
    id: string
    label: string
    stripeAccountId: string
    currency: string
    locationId: string | null
    isDefault: boolean
    chargesEnabled: boolean
    payoutsEnabled: boolean
    onboardingComplete: boolean
    disabledAt: Date | null
    status: "PENDING" | "ACTIVE" | "RESTRICTED" | "DISABLED"
  }>
  appConfig?: { bookingFlowConfig: unknown } | null
}

type MobilePaidBookingClient = {
  id: string
  email: string
  firstName: string
  lastName: string
  studioId: string
  stripeCustomerId: string | null
}

type MobilePaidBookingSession = {
  id: string
  startTime: Date
  capacity: number
  locationId: string
  classType: { id: string; name: string; price: number; bookingFlowConfig?: unknown }
  location: { id: string; name: string }
  teacher: {
    id: string
    userId: string
    user: {
      firstName: string
      lastName: string
    }
  }
}

type MobileBookingSelection = {
  bookingType: BookingFlowMode
  offerId: string
  offerLabel: string
  packSize: number
  autoRenew: boolean
  creditsPurchased: number
  totalPrice: number
  amountMinor: number
  currency: string
  unitClassPriceMinor: number
  packExpiresAfterDays?: number | null
  bookingOffer: NonNullable<ReturnType<typeof resolveBookingFlowOffer>>
}

type StripeMobileBookingSelection = MobileBookingSelection & {
  paymentAccountId: string
  connectedAccountId: string | null
  stripeProcessor: StripeProcessor
  publishableKey: string
}

function normalizeRequestedBookingType(value: unknown, fallback: BookingFlowMode): BookingFlowMode {
  if (value === "single" || value === "recurring" || value === "pack") {
    return value
  }
  return fallback
}

function normalizeRequestedPackSize(value: unknown, allowedPackSizes: number[]) {
  const parsed = Number(value)
  return allowedPackSizes.includes(parsed) ? parsed : allowedPackSizes[0] || 1
}

function resolveMobileBookingSelection({
  studio,
  classSession,
  currency,
  rawBookingType,
  rawOfferId,
  rawPackSize,
  rawAutoRenew,
}: {
  studio: MobilePaidBookingStudio
  classSession: MobilePaidBookingSession
  currency: string
  rawBookingType: unknown
  rawOfferId: unknown
  rawPackSize: unknown
  rawAutoRenew: unknown
}) {
  const bookingFlow = resolveClassBookingFlowForLocation({
    studioConfig: studio.appConfig?.bookingFlowConfig,
    classOverride: classSession.classType.bookingFlowConfig,
    locationId: classSession.locationId,
    locationName: classSession.location.name,
  })
  const requestedBookingType = normalizeRequestedBookingType(rawBookingType, bookingFlow.defaultMode)
  const bookingType = isBookingTypeAllowed(bookingFlow, requestedBookingType)
    ? requestedBookingType
    : bookingFlow.defaultSelection.mode

  if (!isBookingTypeAllowed(bookingFlow, bookingType)) {
    throw new Error("This class does not allow that booking option")
  }

  if (bookingType === "intro") {
    throw new Error("Intro offers are only available in the web booking flow")
  }

  const bookingOffer = resolveBookingFlowOffer(
    bookingFlow,
    bookingType,
    typeof rawOfferId === "string" ? rawOfferId : null
  )
  if (!bookingOffer) {
    throw new Error("This class does not have a matching booking offer")
  }

  const packSize =
    bookingType === "pack" && "packSize" in bookingOffer
      ? bookingOffer.packSize
      : normalizeRequestedPackSize(rawPackSize, bookingFlow.packSizes)
  const autoRenew: boolean =
    bookingType === "pack" && "autoRenewEnabled" in bookingOffer
      ? Boolean(bookingOffer.autoRenewEnabled) && rawAutoRenew === true
      : bookingType === "pack"
        ? bookingFlow.autoRenewPackEnabled && rawAutoRenew === true
        : false
  const normalizedCurrency = normalizeCurrencyCode(currency)
  const totalPrice = calculateBookingFlowPrice({
    basePrice: classSession.classType.price,
    bookingType,
    flow: bookingFlow,
    packSize,
    offerId: bookingOffer.id,
  })

  return {
    bookingType,
    offerId: bookingOffer.id,
    offerLabel: bookingOffer.label,
    packSize,
    autoRenew,
    creditsPurchased:
      bookingType === "pack"
        ? packSize
        : bookingType === "recurring" && "creditsPerInterval" in bookingOffer
          ? bookingOffer.creditsPerInterval || 1
          : 1,
    totalPrice,
    amountMinor: toMinorCurrencyAmount(totalPrice, normalizedCurrency),
    currency: normalizedCurrency,
    unitClassPriceMinor: toMinorCurrencyAmount(
      classSession.classType.price,
      normalizedCurrency
    ),
    packExpiresAfterDays:
      bookingType === "pack" && "expiresAfterDays" in bookingOffer ? bookingOffer.expiresAfterDays || null : null,
    bookingOffer,
  }
}

type MobileRyftCheckoutContext = Prisma.InputJsonObject & RyftCheckoutContext

function addBookingInterval(start: Date, interval: string, count: number) {
  const end = new Date(start)
  if (interval === "month") {
    end.setMonth(end.getMonth() + count)
  } else {
    end.setDate(end.getDate() + count * 7)
  }
  return end
}

function buildMobileRyftCheckoutContext(
  studio: MobilePaidBookingStudio,
  client: MobilePaidBookingClient,
  classSession: MobilePaidBookingSession,
  selection: MobileBookingSelection
): MobileRyftCheckoutContext {
  const recurringOffer =
    selection.bookingType === "recurring" &&
    "billingInterval" in selection.bookingOffer
      ? selection.bookingOffer
      : null
  const intervalStart = recurringOffer ? new Date() : null
  const intervalCount = recurringOffer
    ? Math.max(1, Math.trunc(recurringOffer.intervalCount || 1))
    : null
  const intervalEnd =
    recurringOffer && intervalStart && intervalCount
      ? addBookingInterval(
          intervalStart,
          recurringOffer.billingInterval,
          intervalCount
        )
      : null
  const storedCredentialUsage = recurringOffer
    ? "RECURRING"
    : selection.bookingType === "pack" && selection.autoRenew
      ? "UNSCHEDULED"
      : null

  return {
    kind: "mobile_booking",
    studioId: studio.id,
    clientId: client.id,
    source: recurringOffer
      ? "mobile_subscription_booking"
      : "mobile_payment_sheet_booking",
    classSessionId: classSession.id,
    classTypeId: classSession.classType.id,
    locationId: classSession.locationId,
    className: classSession.classType.name,
    classDate: classSession.startTime.toISOString(),
    teacherName:
      `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`.trim(),
    locationName: classSession.location.name,
    bookingType: selection.bookingType,
    offerId: selection.offerId,
    offerLabel: selection.offerLabel,
    creditsPurchased: selection.creditsPurchased,
    packSize: selection.bookingType === "pack" ? selection.packSize : null,
    autoRenew: selection.bookingType === "pack" ? selection.autoRenew : false,
    packExpiresAfterDays:
      selection.bookingType === "pack"
        ? selection.packExpiresAfterDays || null
        : null,
    unitClassPriceMinor: selection.unitClassPriceMinor,
    recurringInterval: recurringOffer?.billingInterval || null,
    recurringIntervalCount: intervalCount,
    creditsPerInterval: recurringOffer?.creditsPerInterval || null,
    currentIntervalStart: intervalStart?.toISOString() || null,
    currentIntervalEnd: intervalEnd?.toISOString() || null,
    nextChargeAt: intervalEnd?.toISOString() || null,
    storedCredentialUsage,
    requiresStoredCredential: Boolean(storedCredentialUsage),
    consentSource: storedCredentialUsage
      ? "mobile_native_payment_checkout"
      : null,
  }
}

function ryftRebillingDetail(context: MobileRyftCheckoutContext) {
  if (context.storedCredentialUsage !== "RECURRING") return undefined
  const start = new Date(String(context.currentIntervalStart || ""))
  const end = new Date(String(context.currentIntervalEnd || ""))
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw new Error("The recurring billing interval is invalid")
  }
  return buildRyftInitialRecurringDetail({
    intervalStart: start,
    intervalEnd: end,
    amountVariance: "Fixed",
  })
}

function toRyftMobilePaymentSheet(
  studio: MobilePaidBookingStudio,
  result: Awaited<ReturnType<typeof createRyftPaymentSessionForReservedPayment>>
) {
  const applePayMerchantIdentifier =
    process.env.RYFT_APPLE_PAY_MERCHANT_IDENTIFIER?.trim() || undefined
  return {
    kind: "PAYMENT_SHEET_REQUIRED" as const,
    paymentSheet: {
      provider: "RYFT" as const,
      clientSecret: result.clientSecret,
      paymentSessionId: result.paymentSessionId,
      paymentId: result.paymentId,
      publishableKey: result.publicKey,
      merchantDisplayName: result.merchantName || studio.name || studio.subdomain,
      accountId: result.accountId,
      merchantCountryCode: result.merchantCountryCode,
      paymentType: result.paymentType,
      requiresStoredCredential: result.paymentType !== "Standard",
      applePayMerchantIdentifier:
        result.paymentType === "Standard" ? applePayMerchantIdentifier : undefined,
      amount: result.amount,
      currency: result.currency,
    },
  }
}

async function createMobileRyftPaymentSheet({
  studio,
  client,
  classSession,
  selection,
  route,
}: {
  studio: MobilePaidBookingStudio
  client: MobilePaidBookingClient
  classSession: MobilePaidBookingSession
  selection: MobileBookingSelection
  route: RyftPaymentRoute
}) {
  if (!Number.isSafeInteger(selection.amountMinor) || selection.amountMinor < 30) {
    return {
      kind: "ERROR" as const,
      status: 400,
      message: "Ryft payments must be at least 30 minor currency units",
    }
  }

  const freshContext = buildMobileRyftCheckoutContext(
    studio,
    client,
    classSession,
    selection
  )
  const payment = await db.$transaction(async (tx) => {
    const checkoutKey = [
      "mobile-booking",
      studio.id,
      client.id,
      classSession.id,
      selection.offerId,
    ].join(":")
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${checkoutKey}))::text AS "lock"`
    )
    const existing = await tx.payment.findFirst({
      where: {
        studioId: studio.id,
        clientId: client.id,
        provider: "RYFT",
        providerAccountScopeId: route.accountScopeId,
        amount: selection.amountMinor,
        currency: selection.currency,
        status: { in: ["PENDING", "PROCESSING", "SUCCEEDED"] },
        bookings: { none: {} },
        AND: [
          { checkoutContext: { path: ["kind"], equals: "mobile_booking" } },
          {
            checkoutContext: {
              path: ["classSessionId"],
              equals: classSession.id,
            },
          },
          { checkoutContext: { path: ["offerId"], equals: selection.offerId } },
        ],
      },
      orderBy: { createdAt: "desc" },
    })
    if (existing) return existing

    return tx.payment.create({
      data: {
        amount: selection.amountMinor,
        currency: selection.currency,
        status: "PENDING",
        provider: "RYFT",
        providerAccountScopeId: route.accountScopeId,
        checkoutContext: freshContext,
        description: `${classSession.classType.name} - ${selection.offerLabel}`,
        bookingCashAllocations: buildBookingCashAllocations({
          seats: [
            {
              classSessionId: classSession.id,
              seatNumber: 1,
              priceMajor: classSession.classType.price,
            },
          ],
          creditFundedSeatCount: selection.bookingType === "single" ? 0 : 1,
          currency: selection.currency,
        }),
        origin: "BOOKING",
        collectionMethod: "ONLINE",
        studioId: studio.id,
        clientId: client.id,
      },
    })
  })

  const context = payment.checkoutContext
    ? readRyftCheckoutContext(payment.checkoutContext)
    : freshContext
  try {
    const result = await createRyftPaymentSessionForReservedPayment({
      paymentId: payment.id,
      studioId: studio.id,
      client,
      route,
      amountMinor: selection.amountMinor,
      currency: selection.currency,
      description: `${classSession.classType.name} - ${selection.offerLabel}`,
      checkoutContext: context,
      paymentType:
        context.storedCredentialUsage === "RECURRING"
          ? "Recurring"
          : context.storedCredentialUsage === "UNSCHEDULED"
            ? "Unscheduled"
            : "Standard",
      rebillingDetail: ryftRebillingDetail(context as MobileRyftCheckoutContext),
      merchantName: studio.name || studio.subdomain,
      storedCredentialUsage: context.storedCredentialUsage || null,
      paymentOverrides: {
        bookingCashAllocations: buildBookingCashAllocations({
          seats: [
            {
              classSessionId: classSession.id,
              seatNumber: 1,
              priceMajor: classSession.classType.price,
            },
          ],
          creditFundedSeatCount: selection.bookingType === "single" ? 0 : 1,
          currency: selection.currency,
        }),
        origin: "BOOKING",
        collectionMethod: "ONLINE",
      },
    })
    return toRyftMobilePaymentSheet(studio, result)
  } catch (error) {
    if (error instanceof RyftPaymentOperationError) {
      return {
        kind: "ERROR" as const,
        status: error.ambiguous ? 503 : 400,
        message: error.message,
        paymentId: payment.id,
        pending: error.ambiguous,
        doNotRetry: error.ambiguous,
      }
    }
    throw error
  }
}

async function createMobilePaymentSheet({
  studio,
  client,
  classSession,
  stripeCustomerId,
  selection,
}: {
  studio: MobilePaidBookingStudio
  client: MobilePaidBookingClient
  classSession: MobilePaidBookingSession
  stripeCustomerId: string
  selection: StripeMobileBookingSelection
}) {
  const runtime = getStripeRuntime(selection.stripeProcessor, selection.paymentAccountId)
  const publishableKey = runtime.publishableKey
  if (!publishableKey) {
    return { kind: "ERROR" as const, status: 500, message: "Stripe publishable key is not configured" }
  }

  const ephemeralKey = await runtime.stripe.ephemeralKeys.create(
    { customer: stripeCustomerId },
    getStripeRequestOptions(runtime, {
      apiVersion: "2025-12-15.clover",
    })
  )
  const paymentIntent = await runtime.stripe.paymentIntents.create(
    {
      amount: selection.amountMinor,
      currency: selection.currency,
      customer: stripeCustomerId,
      automatic_payment_methods: {
        enabled: true,
        allow_redirects: "never",
      },
      ...(selection.bookingType === "pack" && selection.autoRenew
        ? { setup_future_usage: "off_session" as const }
        : {}),
      metadata: {
        clientId: client.id,
        studioId: studio.id,
        classSessionId: classSession.id,
        classTypeId: classSession.classType.id,
        locationId: classSession.locationId,
        className: classSession.classType.name,
        classDate: classSession.startTime.toISOString(),
        teacherName: `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`,
        locationName: classSession.location.name,
        bookingType: selection.bookingType,
        offerId: selection.offerId,
        offerLabel: selection.offerLabel,
        creditsPurchased: String(selection.creditsPurchased),
        packSize: selection.bookingType === "pack" ? String(selection.packSize) : "",
        autoRenew: selection.bookingType === "pack" ? String(selection.autoRenew) : "false",
        packExpiresAfterDays:
          selection.bookingType === "pack" && selection.packExpiresAfterDays
            ? String(selection.packExpiresAfterDays)
            : "",
        unitClassPriceMinor: String(selection.unitClassPriceMinor),
        source: "mobile_payment_sheet_booking",
        ...getStripeMetadata(selection.stripeProcessor),
      },
    },
    getStripeRequestOptions(runtime)
  )

  const payment = await db.payment.create({
    data: {
      amount: selection.amountMinor,
      currency: selection.currency,
      status: "PENDING",
      provider: "STRIPE",
      providerAccountScopeId: selection.paymentAccountId,
      providerPaymentSessionId: paymentIntent.id,
      providerCustomerId: stripeCustomerId,
      stripePaymentIntentId: paymentIntent.id,
      stripeConnectedAccountId: selection.paymentAccountId,
      stripeProcessor: selection.stripeProcessor,
      description: `${classSession.classType.name} - ${selection.offerLabel}`,
      bookingCashAllocations: buildBookingCashAllocations({
        seats: [{
          classSessionId: classSession.id,
          seatNumber: 1,
          priceMajor: classSession.classType.price,
        }],
        creditFundedSeatCount: selection.bookingType === "single" ? 0 : 1,
        currency: selection.currency,
      }),
      studioId: studio.id,
      clientId: client.id,
      origin: "BOOKING",
      collectionMethod: "ONLINE",
    },
  })

  return {
    kind: "PAYMENT_SHEET_REQUIRED" as const,
    paymentSheet: {
      paymentIntentClientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id,
      customerId: stripeCustomerId,
      customerEphemeralKeySecret: ephemeralKey.secret,
      publishableKey,
      merchantDisplayName: studio.subdomain,
      connectedAccountId: runtime.connectedAccountId || "",
      stripeProcessor: selection.stripeProcessor,
      amount: selection.amountMinor,
      currency: selection.currency,
    },
  }
}

async function createMobileSubscriptionPaymentSheet({
  studio,
  client,
  classSession,
  stripeCustomerId,
  selection,
}: {
  studio: MobilePaidBookingStudio
  client: MobilePaidBookingClient
  classSession: MobilePaidBookingSession
  stripeCustomerId: string
  selection: StripeMobileBookingSelection
}) {
  if (!selection.bookingOffer || !("billingInterval" in selection.bookingOffer)) {
    return { kind: "ERROR" as const, status: 400, message: "This class does not have a matching membership offer" }
  }

  const runtime = getStripeRuntime(selection.stripeProcessor, selection.paymentAccountId)
  const publishableKey = runtime.publishableKey
  if (!publishableKey) {
    return { kind: "ERROR" as const, status: 500, message: "Stripe publishable key is not configured" }
  }

  const ephemeralKey = await runtime.stripe.ephemeralKeys.create(
    { customer: stripeCustomerId },
    getStripeRequestOptions(runtime, {
      apiVersion: "2025-12-15.clover",
    })
  )
  const intervalStart = new Date()
  const intervalEnd = new Date(intervalStart)
  if (selection.bookingOffer.billingInterval === "month") {
    intervalEnd.setMonth(intervalEnd.getMonth() + selection.bookingOffer.intervalCount)
  } else {
    intervalEnd.setDate(intervalEnd.getDate() + selection.bookingOffer.intervalCount * 7)
  }

  const paymentIntent = await runtime.stripe.paymentIntents.create(
    {
      amount: selection.amountMinor,
      currency: selection.currency,
      customer: stripeCustomerId,
      automatic_payment_methods: {
        enabled: true,
        allow_redirects: "never",
      },
      setup_future_usage: "off_session",
      metadata: {
        clientId: client.id,
        studioId: studio.id,
        classSessionId: classSession.id,
        classTypeId: classSession.classType.id,
        locationId: classSession.locationId,
        className: classSession.classType.name,
        classDate: classSession.startTime.toISOString(),
        teacherName: `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`,
        locationName: classSession.location.name,
        bookingType: "recurring",
        offerId: selection.offerId,
        offerLabel: selection.offerLabel,
        creditsPurchased: String(selection.bookingOffer.creditsPerInterval || 1),
        packSize: "",
        autoRenew: "true",
        unitClassPriceMinor: String(selection.amountMinor),
        recurringInterval: selection.bookingOffer.billingInterval,
        recurringIntervalCount: String(selection.bookingOffer.intervalCount),
        creditsPerInterval: String(selection.bookingOffer.creditsPerInterval || 1),
        currentIntervalStart: intervalStart.toISOString(),
        currentIntervalEnd: intervalEnd.toISOString(),
        nextChargeAt: intervalEnd.toISOString(),
        source: "mobile_subscription_booking",
        ...getStripeMetadata(selection.stripeProcessor),
      },
    },
    getStripeRequestOptions(runtime)
  )

  const payment = await db.payment.create({
    data: {
      amount: selection.amountMinor,
      currency: selection.currency,
      status: "PENDING",
      provider: "STRIPE",
      providerAccountScopeId: selection.paymentAccountId,
      providerPaymentSessionId: paymentIntent.id,
      providerCustomerId: stripeCustomerId,
      stripePaymentIntentId: paymentIntent.id,
      stripeConnectedAccountId: selection.paymentAccountId,
      stripeProcessor: selection.stripeProcessor,
      description: `${classSession.classType.name} - ${selection.offerLabel}`,
      bookingCashAllocations: buildBookingCashAllocations({
        seats: [{
          classSessionId: classSession.id,
          seatNumber: 1,
          priceMajor: classSession.classType.price,
        }],
        creditFundedSeatCount: 1,
        currency: selection.currency,
      }),
      studioId: studio.id,
      clientId: client.id,
      origin: "BOOKING",
      collectionMethod: "ONLINE",
    },
  })

  return {
    kind: "PAYMENT_SHEET_REQUIRED" as const,
    paymentSheet: {
      paymentIntentClientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id,
      customerId: stripeCustomerId,
      customerEphemeralKeySecret: ephemeralKey.secret,
      publishableKey,
      merchantDisplayName: studio.subdomain,
      connectedAccountId: runtime.connectedAccountId || "",
      stripeProcessor: selection.stripeProcessor,
      amount: selection.amountMinor,
      currency: selection.currency,
    },
  }
}

async function tryBookPaidClassWithSavedCard({
  studio,
  client,
  classSession,
  selection,
}: {
  studio: MobilePaidBookingStudio
  client: MobilePaidBookingClient
  classSession: MobilePaidBookingSession
  selection: StripeMobileBookingSelection
}) {
  await verifyStripeProcessorCanCharge(selection.stripeProcessor, selection.paymentAccountId)
  const runtime = getStripeRuntime(selection.stripeProcessor, selection.paymentAccountId)
  const stripeCustomerId = await ensureStripeCustomerForRuntime({
    runtime,
    legacyStudioStripeAccountId: studio.stripeAccountId,
    client,
  })

  if (selection.bookingType === "recurring") {
    return createMobileSubscriptionPaymentSheet({
      studio,
      client,
      classSession,
      stripeCustomerId,
      selection,
    })
  }

  let paymentMethodId: string | null = null
  let succeededCardIntent: {
    id: string
    chargeId: string | null
    receiptUrl: string | null
  } | null = null

  try {
    paymentMethodId = await requireCustomerCardOnFilePaymentMethodForRuntime({
      runtime,
      customerId: stripeCustomerId,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : ""
    if (!/No card on file/i.test(message)) {
      console.error("Failed to resolve mobile booking card on file:", error)
    }
  }

  if (!paymentMethodId) {
    return createMobilePaymentSheet({
      studio,
      client,
      classSession,
      stripeCustomerId,
      selection,
    })
  }

  const reservation = await db.$transaction(async (tx) => {
    await lockClassSession(tx, classSession.id)

    const activeBookingCount = await tx.booking.count({
      where: {
        classSessionId: classSession.id,
        status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
      },
    })

    if (activeBookingCount >= classSession.capacity) {
      return { kind: "FULL" as const }
    }

    const existingBooking = await tx.booking.findFirst({
      where: {
        clientId: client.id,
        classSessionId: classSession.id,
      },
      select: { id: true, status: true },
      orderBy: { createdAt: "desc" },
    })

    if (existingBooking && existingBooking.status !== "CANCELLED" && existingBooking.status !== "NO_SHOW") {
      return { kind: "DUPLICATE" as const }
    }

    const payment = await tx.payment.create({
      data: {
        studioId: studio.id,
        clientId: client.id,
        amount: selection.amountMinor,
        currency: selection.currency,
        status: "PROCESSING",
        provider: "STRIPE",
        providerAccountScopeId: selection.paymentAccountId,
        providerCustomerId: stripeCustomerId,
        providerPaymentMethodId: paymentMethodId,
        description: `${classSession.classType.name} - ${selection.offerLabel}`,
        bookingCashAllocations: buildBookingCashAllocations({
          seats: [{
            classSessionId: classSession.id,
            seatNumber: 1,
            priceMajor: classSession.classType.price,
          }],
          creditFundedSeatCount: selection.bookingType === "single" ? 0 : 1,
          currency: selection.currency,
        }),
        origin: "BOOKING",
        collectionMethod: "CARD_ON_FILE",
        cardPresent: false,
        stripeConnectedAccountId: selection.paymentAccountId,
        stripeProcessor: selection.stripeProcessor,
      },
    })

    const booking = await tx.booking.create({
      data: {
        studioId: studio.id,
        clientId: client.id,
        classSessionId: classSession.id,
        status: "PENDING",
        paidAmount: selection.totalPrice / selection.creditsPurchased,
        cashPaidAmountMinor:
          selection.bookingType === "single" ? selection.amountMinor : 0,
        paymentId: payment.id,
      },
      select: { id: true, status: true },
    })

    return { kind: "RESERVED" as const, booking, payment }
  })

  if (reservation.kind === "FULL") {
    return { kind: "ERROR" as const, status: 409, message: "Class is full" }
  }

  if (reservation.kind === "DUPLICATE") {
    return { kind: "ERROR" as const, status: 409, message: "You are already booked in this class" }
  }

  try {
    const savedCardIntentParams: Stripe.PaymentIntentCreateParams = {
      amount: selection.amountMinor,
      currency: selection.currency,
      customer: stripeCustomerId,
      payment_method: paymentMethodId,
      description: `${classSession.classType.name} - ${client.firstName} ${client.lastName}`.trim(),
      confirm: true,
      off_session: true,
      payment_method_types: ["card"],
      metadata: {
        paymentId: reservation.payment.id,
        bookingId: reservation.booking.id,
        studioId: studio.id,
        clientId: client.id,
        classSessionId: classSession.id,
        classTypeId: classSession.classType.id,
        locationId: classSession.locationId,
        bookingType: selection.bookingType,
        offerId: selection.offerId,
        offerLabel: selection.offerLabel,
        creditsPurchased: String(selection.creditsPurchased),
        packSize: selection.bookingType === "pack" ? String(selection.packSize) : "",
        autoRenew: selection.bookingType === "pack" ? String(selection.autoRenew) : "false",
        packExpiresAfterDays:
          selection.bookingType === "pack" && selection.packExpiresAfterDays
            ? String(selection.packExpiresAfterDays)
            : "",
        unitClassPriceMinor: String(selection.unitClassPriceMinor),
        source: "mobile_card_on_file_booking",
        ...getStripeMetadata(selection.stripeProcessor),
      },
      expand: ["latest_charge"],
    }
    const savedCardIntentRequestOptions = getStripeRequestOptions(runtime, {
      idempotencyKey: `mobile-card-booking:${reservation.payment.id}`,
    })
    const createSavedCardIntent = () =>
      runtime.stripe.paymentIntents.create(
        savedCardIntentParams,
        savedCardIntentRequestOptions
      )
    const retrieveIntentFromError = async (error: unknown) => {
      const paymentIntentId = getStripePaymentIntentIdFromError(error)
      if (!paymentIntentId) return null
      return runtime.stripe.paymentIntents.retrieve(
        paymentIntentId,
        { expand: ["latest_charge"] },
        getStripeRequestOptions(runtime)
      )
    }

    let intent: Stripe.PaymentIntent | null = null
    let initialCreateError: unknown = null
    try {
      intent = await createSavedCardIntent()
    } catch (createError) {
      initialCreateError = createError
      try {
        intent = await retrieveIntentFromError(createError)
      } catch (retrieveError) {
        console.error(
          "Could not retrieve saved-card PaymentIntent after create error:",
          retrieveError
        )
      }

      if (!intent) {
        try {
          // Replaying the exact request with the same idempotency key cannot
          // create a second PaymentIntent and resolves ambiguous transport errors.
          intent = await createSavedCardIntent()
        } catch (retryError) {
          try {
            intent = await retrieveIntentFromError(retryError)
          } catch (retrieveError) {
            console.error(
              "Could not reconcile saved-card PaymentIntent after idempotent retry:",
              retrieveError
            )
          }
        }
      }
    }

    if (!intent) {
      console.error(
        "Saved-card PaymentIntent outcome remains unknown after idempotent reconciliation:",
        initialCreateError
      )
      return {
        kind: "ERROR" as const,
        status: 409,
        message:
          "The card payment outcome is still being confirmed. Do not pay again; please wait or contact the studio.",
      }
    }

    const intentCustomerId =
      typeof intent.customer === "string" ? intent.customer : intent.customer?.id || null
    if (
      intent.amount !== selection.amountMinor ||
      normalizeCurrencyCode(intent.currency) !==
        normalizeCurrencyCode(selection.currency) ||
      intentCustomerId !== stripeCustomerId ||
      intent.metadata?.paymentId !== reservation.payment.id ||
      intent.metadata?.bookingId !== reservation.booking.id ||
      intent.metadata?.studioId !== studio.id ||
      intent.metadata?.clientId !== client.id ||
      intent.metadata?.classSessionId !== classSession.id
    ) {
      return {
        kind: "ERROR" as const,
        status: 409,
        message:
          "The card payment could not be matched safely to this booking. Do not pay again; please contact the studio.",
      }
    }

    const latestCharge =
      typeof intent.latest_charge === "object" && intent.latest_charge ? intent.latest_charge : null
    const latestChargeId =
      typeof intent.latest_charge === "string"
        ? intent.latest_charge
        : latestCharge?.id || null

    if (intent.status !== "succeeded") {
      if (
        intent.status === "processing" ||
        intent.status === "requires_capture" ||
        intent.amount_received > 0
      ) {
        return {
          kind: "ERROR" as const,
          status: 409,
          message:
            "The card payment outcome is still being confirmed. Do not pay again; please wait or contact the studio.",
        }
      }
      await db.$transaction([
        db.payment.update({
          where: { id: reservation.payment.id },
          data: {
            status: "FAILED",
            providerPaymentSessionId: intent.id,
            providerTransactionId: latestCharge?.id || null,
            stripePaymentIntentId: intent.id,
            stripeChargeId: latestCharge?.id || null,
            failureMessage: intent.last_payment_error?.message || `Payment status: ${intent.status}`,
          },
        }),
        db.booking.update({
          where: { id: reservation.booking.id },
          data: {
            status: "CANCELLED",
            cancelledAt: new Date(),
            cancellationReason: "Card on file payment was not completed",
          },
        }),
      ])

      return createMobilePaymentSheet({
        studio,
        client,
        classSession,
        stripeCustomerId,
        selection,
      })
    }

    if (
      intent.amount_received !== selection.amountMinor ||
      !latestChargeId
    ) {
      return {
        kind: "ERROR" as const,
        status: 409,
        message:
          "Stripe reported an unexpected completed payment. Do not pay again; please contact the studio.",
      }
    }

    succeededCardIntent = {
      id: intent.id,
      chargeId: latestChargeId,
      receiptUrl: latestCharge?.receipt_url || null,
    }

    const completionDecision = await db.$transaction(async (tx) => {
      await lockClassSession(tx, classSession.id)
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Booking" WHERE id = ${reservation.booking.id} FOR UPDATE`
      )
      const currentBooking = await tx.booking.findUnique({
        where: { id: reservation.booking.id },
        select: {
          id: true,
          status: true,
          paymentId: true,
          studioId: true,
          clientId: true,
          classSessionId: true,
        },
      })
      if (
        !currentBooking ||
        currentBooking.paymentId !== reservation.payment.id ||
        currentBooking.studioId !== studio.id ||
        currentBooking.clientId !== client.id ||
        currentBooking.classSessionId !== classSession.id
      ) {
        throw new Error("Saved-card booking identity changed during payment confirmation")
      }

      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${reservation.payment.id} FOR UPDATE`
      )
      const [currentPayment, paymentRefunds] = await Promise.all([
        tx.payment.findUnique({ where: { id: reservation.payment.id } }),
        tx.paymentRefund.findMany({
          where: {
            paymentId: reservation.payment.id,
          },
          orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
        }),
      ])
      if (!currentPayment) {
        throw new Error("Saved-card payment disappeared during confirmation")
      }
      const existingRollback = paymentRefunds.find((refund) =>
        isExactBookingConfirmationRollback(refund, currentPayment.id)
      )
      const paymentHasRefundConflict =
        currentPayment.status === "REFUNDED" ||
        currentPayment.status === "PARTIALLY_REFUNDED" ||
        hasCommittedConflictingPaymentRefund(paymentRefunds, currentPayment.id)

      const updatedPayment = await tx.payment.update({
        where: { id: reservation.payment.id },
        data: {
          status:
            currentPayment.status === "REFUNDED" ||
            currentPayment.status === "PARTIALLY_REFUNDED"
              ? currentPayment.status
              : "SUCCEEDED",
          providerPaymentSessionId: intent.id,
          providerTransactionId: latestChargeId,
          providerCustomerId: stripeCustomerId,
          providerPaymentMethodId: paymentMethodId,
          stripePaymentIntentId: intent.id,
          stripeChargeId: latestChargeId,
          stripeConnectedAccountId: selection.paymentAccountId,
          stripeProcessor: selection.stripeProcessor,
          receiptUrl: latestCharge?.receipt_url || null,
          failureMessage: null,
        },
        select: { id: true },
      })

      if (
        currentBooking.status === "CANCELLED" ||
        currentBooking.status === "NO_SHOW" ||
        existingRollback ||
        paymentHasRefundConflict
      ) {
        if (currentBooking.status !== "CANCELLED") {
          await tx.booking.update({
            where: { id: currentBooking.id },
            data: {
              status: "CANCELLED",
              cancelledAt: new Date(),
              cancellationReason:
                existingRollback
                  ? "Saved-card payment completed after a refund rollback was already claimed"
                  : paymentHasRefundConflict
                    ? "Saved-card payment cannot confirm because a refund is committed"
                    : "Saved-card payment completed after the booking was stopped",
            },
          })
        }
        if (!existingRollback && paymentHasRefundConflict) {
          return { kind: "PAYMENT_REFUND_CONFLICT" as const }
        }
        const rollback = await reservePaymentRefundAttempt(tx, {
          paymentId: currentPayment.id,
          amountMinor: existingRollback?.amountMinor ?? selection.amountMinor,
          operationKey:
            existingRollback?.operationKey ||
            bookingConfirmationRollbackOperationKey(currentPayment.id),
          source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
          reason:
            existingRollback?.reason || "CANCELLED_DURING_CARD_CONFIRMATION",
        })
        return {
          kind: "ROLLBACK_RESERVED" as const,
          refundAttemptId: rollback.attempt.id,
        }
      }

      if (currentBooking.status === "CONFIRMED") {
        return {
          kind: "BOOKED" as const,
          payment: updatedPayment,
          booking: { id: currentBooking.id, status: currentBooking.status },
          creditGrantId: null,
        }
      }
      if (currentBooking.status !== "PENDING") {
        throw new Error(
          `Saved-card booking is ${currentBooking.status} and cannot be confirmed`
        )
      }

      const updatedBooking = await tx.booking.update({
        where: { id: reservation.booking.id },
        data: {
          status: "CONFIRMED",
        },
        select: { id: true, status: true },
      })

      let createdCreditGrantId: string | null = null
      if (selection.bookingType === "pack") {
        const packExpiresAt =
          selection.packExpiresAfterDays && selection.packExpiresAfterDays > 0
            ? new Date(Date.now() + selection.packExpiresAfterDays * 24 * 60 * 60 * 1000)
            : null
        const creditGrant = await grantClientCredits(tx, {
          studio,
          studioId: studio.id,
          clientId: client.id,
          locationId: classSession.locationId,
          amount: selection.creditsPurchased,
          ledger: {
            reason: "pack_purchase",
            source: "stripe",
            bookingId: updatedBooking.id,
            paymentId: updatedPayment.id,
          },
          grant: {
            kind: ClientCreditGrantKind.PACK,
            title: selection.offerLabel,
            startsAt: new Date(),
            expiresAt: packExpiresAt,
            amountPaid: selection.totalPrice,
            currency: selection.currency,
          },
        })
        createdCreditGrantId = creditGrant.grantId

        const credit = await decrementClientCredit(tx, {
          studio,
          studioId: studio.id,
          clientId: client.id,
          locationId: classSession.locationId,
          ledger: {
            reason: "pack_booking",
            source: "mobile_card_on_file_booking",
            bookingId: updatedBooking.id,
            paymentId: updatedPayment.id,
          },
        })
        if (!credit.ok) {
          throw new Error("Pack credit could not be applied")
        }
      }

      return {
        kind: "BOOKED" as const,
        payment: updatedPayment,
        booking: updatedBooking,
        creditGrantId: createdCreditGrantId,
      }
    })

    if (completionDecision.kind === "PAYMENT_REFUND_CONFLICT") {
      return {
        kind: "ERROR" as const,
        status: 409,
        message:
          "The payment is already refunded or has a refund in progress. The booking was not confirmed; do not pay again.",
      }
    }

    if (completionDecision.kind === "ROLLBACK_RESERVED") {
      try {
        const rollback = await executeReservedPaymentRefund(
          completionDecision.refundAttemptId
        )
        const refundPending =
          rollback.attempt.status === "REQUESTING" ||
          rollback.attempt.status === "PENDING" ||
          rollback.attempt.status === "REQUIRES_ACTION"
        return {
          kind: "ERROR" as const,
          status: 409,
          message: refundPending
            ? "The booking was cancelled while payment completed. The charge is being refunded and no booking was created."
            : "The booking was cancelled while payment completed. The charge was refunded and no booking was created.",
        }
      } catch (rollbackError) {
        console.error(
          "Saved-card booking was cancelled after payment; refund reconciliation is pending:",
          rollbackError
        )
        return {
          kind: "ERROR" as const,
          status: 409,
          message:
            "The booking was not recreated. Payment refund reconciliation is still pending; please contact the studio if it is not confirmed shortly.",
        }
      }
    }

    const { payment, booking, creditGrantId } = completionDecision

    if (selection.bookingType === "pack" && selection.autoRenew) {
      const plan = await upsertClientPackAutoRenewPlan({
        studioId: studio.id,
        clientId: client.id,
        classTypeName: classSession.classType.name,
        teacherName: `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`,
        locationName: classSession.location.name,
        locationId: classSession.locationId,
        creditsPerRenewal: selection.creditsPurchased,
        pricePerCycle: selection.totalPrice,
        currency: selection.currency,
        stripePaymentMethodId: paymentMethodId,
        stripeConnectedAccountId: selection.paymentAccountId,
        stripeCustomerId,
        stripeProcessor: selection.stripeProcessor,
        paymentProvider: "STRIPE",
        providerAccountScopeId: selection.paymentAccountId,
        providerCustomerId: stripeCustomerId,
        providerPaymentMethodId: paymentMethodId,
        initialProviderPaymentId: intent.id,
        expiresAfterDays: selection.packExpiresAfterDays || undefined,
      }).catch((planError) => {
        console.error("Failed to sync mobile pack auto-renew plan:", planError)
        return null
      })
      if (plan && creditGrantId) {
        await db.clientCreditGrant
          .update({
            where: { id: creditGrantId },
            data: { clientBookingPlanId: plan.id },
          })
          .catch((planError) => {
            console.error("Failed to link mobile pack grant to plan:", planError)
          })
      }
    }

    return { kind: "BOOKED" as const, booking, paymentId: payment.id }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Saved card payment failed"
    const chargedIntent = succeededCardIntent
    if (chargedIntent) {
      console.error(
        "Saved-card charge succeeded but booking finalization failed; reserving rollback:",
        error
      )
      try {
        const recovery = await db.$transaction(async (tx) => {
          await lockClassSession(tx, classSession.id)
          await tx.$queryRaw(
            Prisma.sql`SELECT id FROM "Booking" WHERE id = ${reservation.booking.id} FOR UPDATE`
          )
          await tx.$queryRaw(
            Prisma.sql`SELECT id FROM "Payment" WHERE id = ${reservation.payment.id} FOR UPDATE`
          )
          const [currentBooking, currentPayment, paymentRefunds] = await Promise.all([
            tx.booking.findUnique({
              where: { id: reservation.booking.id },
              select: { id: true, status: true },
            }),
            tx.payment.findUnique({ where: { id: reservation.payment.id } }),
            tx.paymentRefund.findMany({
              where: {
                paymentId: reservation.payment.id,
              },
              orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
            }),
          ])
          if (!currentBooking || !currentPayment) {
            throw new Error("Saved-card payment recovery records are missing")
          }
          const existingRollback = paymentRefunds.find((refund) =>
            isExactBookingConfirmationRollback(refund, currentPayment.id)
          )
          const paymentHasRefundConflict =
            currentPayment.status === "REFUNDED" ||
            currentPayment.status === "PARTIALLY_REFUNDED" ||
            hasCommittedConflictingPaymentRefund(paymentRefunds, currentPayment.id)

          await tx.payment.update({
            where: { id: currentPayment.id },
            data: {
              status:
                currentPayment.status === "REFUNDED" ||
                currentPayment.status === "PARTIALLY_REFUNDED"
                  ? currentPayment.status
                  : "SUCCEEDED",
              providerPaymentSessionId: chargedIntent.id,
              providerTransactionId: chargedIntent.chargeId,
              providerCustomerId: stripeCustomerId,
              providerPaymentMethodId: paymentMethodId,
              stripePaymentIntentId: chargedIntent.id,
              stripeChargeId: chargedIntent.chargeId,
              stripeConnectedAccountId: selection.paymentAccountId,
              stripeProcessor: selection.stripeProcessor,
              receiptUrl: chargedIntent.receiptUrl,
              failureMessage: `Booking finalization failed after charge: ${message}`,
            },
          })

          if (
            currentBooking.status === "CONFIRMED" &&
            !existingRollback &&
            !paymentHasRefundConflict
          ) {
            return {
              kind: "BOOKED" as const,
              booking: currentBooking,
              paymentId: currentPayment.id,
            }
          }

          if (currentBooking.status !== "CANCELLED") {
            await tx.booking.update({
              where: { id: currentBooking.id },
              data: {
                status: "CANCELLED",
                cancelledAt: new Date(),
                cancellationReason:
                  "Saved-card charge succeeded but booking finalization failed",
              },
            })
          }
          if (!existingRollback && paymentHasRefundConflict) {
            return { kind: "PAYMENT_REFUND_CONFLICT" as const }
          }
          const rollback = await reservePaymentRefundAttempt(tx, {
            paymentId: currentPayment.id,
            amountMinor: existingRollback?.amountMinor ?? selection.amountMinor,
            operationKey:
              existingRollback?.operationKey ||
              bookingConfirmationRollbackOperationKey(currentPayment.id),
            source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
            reason: existingRollback?.reason || "CREATION_ERROR",
          })
          return {
            kind: "ROLLBACK_RESERVED" as const,
            refundAttemptId: rollback.attempt.id,
          }
        })

        if (recovery.kind === "BOOKED") {
          return {
            kind: "BOOKED" as const,
            booking: recovery.booking,
            paymentId: recovery.paymentId,
          }
        }

        if (recovery.kind === "PAYMENT_REFUND_CONFLICT") {
          return {
            kind: "ERROR" as const,
            status: 409,
            message:
              "The payment is already refunded or has a refund in progress. The booking was not confirmed; do not pay again.",
          }
        }

        await executeReservedPaymentRefund(recovery.refundAttemptId)
        return {
          kind: "ERROR" as const,
          status: 409,
          message:
            "Payment completed, but the booking could not be finalized. No booking was created and the charge is being refunded.",
        }
      } catch (recoveryError) {
        console.error(
          "Saved-card post-charge rollback could not be completed automatically:",
          recoveryError
        )
        return {
          kind: "ERROR" as const,
          status: 409,
          message:
            "Payment completed, but the booking was not created. The studio must confirm the refund; please do not try to pay again.",
        }
      }
    }

    await db.$transaction([
      db.payment.update({
        where: { id: reservation.payment.id },
        data: {
          status: "FAILED",
          failureMessage: message,
        },
      }),
      db.booking.update({
        where: { id: reservation.booking.id },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason: "Card on file payment failed",
        },
      }),
    ])

    return createMobilePaymentSheet({
      studio,
      client,
      classSession,
      stripeCustomerId,
      selection,
    })
  }
}

async function tryBookPaidClassWithRyft({
  studio,
  client,
  classSession,
  selection,
  route,
}: {
  studio: MobilePaidBookingStudio
  client: MobilePaidBookingClient
  classSession: MobilePaidBookingSession
  selection: MobileBookingSelection
  route: RyftPaymentRoute
}) {
  if (!Number.isSafeInteger(selection.amountMinor) || selection.amountMinor < 30) {
    return {
      kind: "ERROR" as const,
      status: 400,
      message: "Ryft payments must be at least 30 minor currency units",
    }
  }
  // A new recurring membership and an auto-renew pack must collect the
  // appropriate future-use consent in a customer-initiated Ryft checkout.
  if (selection.bookingType === "recurring" || selection.autoRenew) {
    return createMobileRyftPaymentSheet({
      studio,
      client,
      classSession,
      selection,
      route,
    })
  }

  const authority = await db.paymentMethodReference.findFirst({
    where: {
      studioId: studio.id,
      clientId: client.id,
      provider: "RYFT",
      accountScopeId: route.accountScopeId,
      status: "ACTIVE",
      reusable: true,
      consents: {
        some: {
          usage: "UNSCHEDULED",
          status: "ACTIVE",
          revokedAt: null,
        },
      },
    },
    include: {
      consents: {
        where: {
          usage: "UNSCHEDULED",
          status: "ACTIVE",
          revokedAt: null,
        },
        orderBy: { consentVersion: "desc" },
        take: 1,
      },
    },
    orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
  })
  const consent = authority?.consents[0]
  if (!authority || !consent) {
    return createMobileRyftPaymentSheet({
      studio,
      client,
      classSession,
      selection,
      route,
    })
  }

  const baseContext = buildMobileRyftCheckoutContext(
    studio,
    client,
    classSession,
    selection
  )
  const reservation = await db.$transaction(async (tx) => {
    await lockClassSession(tx, classSession.id)
    const activeBookingCount = await tx.booking.count({
      where: {
        classSessionId: classSession.id,
        status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
      },
    })
    if (activeBookingCount >= classSession.capacity) {
      return { kind: "FULL" as const }
    }
    const existingBooking = await tx.booking.findFirst({
      where: { clientId: client.id, classSessionId: classSession.id },
      select: { id: true, status: true },
      orderBy: { createdAt: "desc" },
    })
    if (
      existingBooking &&
      existingBooking.status !== "CANCELLED" &&
      existingBooking.status !== "NO_SHOW"
    ) {
      return { kind: "DUPLICATE" as const }
    }

    const payment = await tx.payment.create({
      data: {
        studioId: studio.id,
        clientId: client.id,
        amount: selection.amountMinor,
        currency: selection.currency,
        status: "PENDING",
        provider: "RYFT",
        providerAccountScopeId: route.accountScopeId,
        providerCustomerId: authority.providerCustomerId,
        providerPaymentMethodId: authority.providerPaymentMethodId,
        description: `${classSession.classType.name} - ${selection.offerLabel}`,
        bookingCashAllocations: buildBookingCashAllocations({
          seats: [
            {
              classSessionId: classSession.id,
              seatNumber: 1,
              priceMajor: classSession.classType.price,
            },
          ],
          creditFundedSeatCount: selection.bookingType === "single" ? 0 : 1,
          currency: selection.currency,
        }),
        checkoutContext: baseContext,
        origin: "BOOKING",
        collectionMethod: "CARD_ON_FILE",
        cardPresent: false,
      },
    })
    const booking = await tx.booking.create({
      data: {
        studioId: studio.id,
        clientId: client.id,
        classSessionId: classSession.id,
        status: "PENDING",
        paidAmount: selection.totalPrice / selection.creditsPurchased,
        cashPaidAmountMinor:
          selection.bookingType === "single" ? selection.amountMinor : 0,
        paymentId: payment.id,
      },
      select: { id: true, status: true },
    })
    const checkoutContext: MobileRyftCheckoutContext = {
      ...baseContext,
      source: "mobile_card_on_file_booking",
      bookingId: booking.id,
      storedCredentialUsage: "UNSCHEDULED",
      consentSource: "mobile_saved_card_booking",
    }
    await tx.payment.update({
      where: { id: payment.id },
      data: { checkoutContext },
    })
    const chargeInput = {
      paymentId: payment.id,
      operationKey: `mobile-card-booking:${payment.id}`,
      studioId: studio.id,
      clientId: client.id,
      accountScopeId: route.accountScopeId,
      providerCustomerId: authority.providerCustomerId,
      providerPaymentMethodId: authority.providerPaymentMethodId,
      initialProviderPaymentId: consent.initialProviderPaymentId,
      usage: "UNSCHEDULED" as const,
      amountMinor: selection.amountMinor,
      currency: selection.currency,
      description:
        `${classSession.classType.name} - ${client.firstName} ${client.lastName}`.trim(),
      checkoutContext,
    }
    await tx.paymentOperation.create({
      data: buildRyftStoredPaymentOperationReservation(chargeInput),
    })
    return {
      kind: "RESERVED" as const,
      payment,
      booking,
      checkoutContext,
      chargeInput,
    }
  })

  if (reservation.kind === "FULL") {
    return { kind: "ERROR" as const, status: 409, message: "Class is full" }
  }
  if (reservation.kind === "DUPLICATE") {
    return {
      kind: "ERROR" as const,
      status: 409,
      message: "You are already booked in this class",
    }
  }

  let chargeSucceeded = false
  try {
    const charge = await chargeRyftStoredPaymentMethod(reservation.chargeInput)
    if (charge.state !== "SUCCEEDED") {
      return {
        kind: "ERROR" as const,
        status: 409,
        message:
          "The Ryft charge is still being confirmed. Do not pay again; the reserved booking remains pending.",
        paymentId: reservation.payment.id,
        pending: true,
        doNotRetry: true,
      }
    }
    chargeSucceeded = true

    const decision = await db.$transaction(async (tx) => {
      await lockClassSession(tx, classSession.id)
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Booking" WHERE id = ${reservation.booking.id} FOR UPDATE`
      )
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${reservation.payment.id} FOR UPDATE`
      )
      const [booking, payment, refunds] = await Promise.all([
        tx.booking.findUnique({ where: { id: reservation.booking.id } }),
        tx.payment.findUnique({ where: { id: reservation.payment.id } }),
        tx.paymentRefund.findMany({
          where: { paymentId: reservation.payment.id },
          orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
        }),
      ])
      if (
        !booking ||
        !payment ||
        booking.paymentId !== payment.id ||
        booking.studioId !== studio.id ||
        booking.clientId !== client.id ||
        booking.classSessionId !== classSession.id
      ) {
        throw new Error("Ryft saved-card booking identity changed during confirmation")
      }
      const existingRollback = refunds.find((refund) =>
        isExactBookingConfirmationRollback(refund, payment.id)
      )
      const hasRefundConflict =
        payment.status === "REFUNDED" ||
        payment.status === "PARTIALLY_REFUNDED" ||
        hasCommittedConflictingPaymentRefund(refunds, payment.id)
      if (
        booking.status === "CANCELLED" ||
        booking.status === "NO_SHOW" ||
        existingRollback ||
        hasRefundConflict
      ) {
        if (booking.status !== "CANCELLED") {
          await tx.booking.update({
            where: { id: booking.id },
            data: {
              status: "CANCELLED",
              cancelledAt: new Date(),
              cancellationReason:
                "Ryft payment completed after the booking was stopped",
            },
          })
        }
        if (!existingRollback && hasRefundConflict) {
          return { kind: "PAYMENT_REFUND_CONFLICT" as const }
        }
        const rollback = await reservePaymentRefundAttempt(tx, {
          paymentId: payment.id,
          amountMinor: existingRollback?.amountMinor ?? selection.amountMinor,
          operationKey:
            existingRollback?.operationKey ||
            bookingConfirmationRollbackOperationKey(payment.id),
          source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
          reason: existingRollback?.reason || "CANCELLED_DURING_CARD_CONFIRMATION",
        })
        return {
          kind: "ROLLBACK_RESERVED" as const,
          refundAttemptId: rollback.attempt.id,
        }
      }
      if (booking.status === "CONFIRMED") {
        return {
          kind: "BOOKED" as const,
          booking: { id: booking.id, status: booking.status },
          paymentId: payment.id,
        }
      }
      if (booking.status !== "PENDING") {
        throw new Error(`Ryft booking is ${booking.status} and cannot be confirmed`)
      }

      const updatedBooking = await tx.booking.update({
        where: { id: booking.id },
        data: { status: "CONFIRMED" },
        select: { id: true, status: true },
      })
      if (selection.bookingType === "pack") {
        const packExpiresAt =
          selection.packExpiresAfterDays && selection.packExpiresAfterDays > 0
            ? new Date(
                Date.now() +
                  selection.packExpiresAfterDays * 24 * 60 * 60 * 1000
              )
            : null
        await grantClientCredits(tx, {
          studio,
          studioId: studio.id,
          clientId: client.id,
          locationId: classSession.locationId,
          amount: selection.creditsPurchased,
          ledger: {
            reason: "pack_purchase",
            source: "ryft",
            bookingId: updatedBooking.id,
            paymentId: payment.id,
          },
          grant: {
            kind: ClientCreditGrantKind.PACK,
            title: selection.offerLabel,
            startsAt: new Date(),
            expiresAt: packExpiresAt,
            amountPaid: selection.totalPrice,
            currency: selection.currency,
          },
        })
        const debit = await decrementClientCredit(tx, {
          studio,
          studioId: studio.id,
          clientId: client.id,
          locationId: classSession.locationId,
          ledger: {
            reason: "pack_booking",
            source: "mobile_card_on_file_booking",
            bookingId: updatedBooking.id,
            paymentId: payment.id,
          },
        })
        if (!debit.ok) throw new Error("Pack credit could not be applied")
      }
      return {
        kind: "BOOKED" as const,
        booking: updatedBooking,
        paymentId: payment.id,
      }
    })

    if (decision.kind === "BOOKED") return decision
    if (decision.kind === "PAYMENT_REFUND_CONFLICT") {
      return {
        kind: "ERROR" as const,
        status: 409,
        message:
          "The payment is already refunded or has a refund in progress. The booking was not confirmed; do not pay again.",
      }
    }
    await executeReservedPaymentRefund(decision.refundAttemptId)
    return {
      kind: "ERROR" as const,
      status: 409,
      message:
        "The booking stopped while payment completed. The charge is being refunded and no booking was created.",
    }
  } catch (error) {
    const currentPayment = await db.payment.findUnique({
      where: { id: reservation.payment.id },
    })
    if (chargeSucceeded || currentPayment?.status === "SUCCEEDED") {
      try {
        const recovery = await db.$transaction(async (tx) => {
          await lockClassSession(tx, classSession.id)
          const booking = await tx.booking.findUnique({
            where: { id: reservation.booking.id },
          })
          if (booking?.status === "CONFIRMED") {
            return { kind: "BOOKED" as const, booking, paymentId: reservation.payment.id }
          }
          if (booking && booking.status !== "CANCELLED") {
            await tx.booking.update({
              where: { id: booking.id },
              data: {
                status: "CANCELLED",
                cancelledAt: new Date(),
                cancellationReason:
                  "Ryft charge succeeded but booking finalization failed",
              },
            })
          }
          const rollback = await reservePaymentRefundAttempt(tx, {
            paymentId: reservation.payment.id,
            amountMinor: selection.amountMinor,
            operationKey: bookingConfirmationRollbackOperationKey(
              reservation.payment.id
            ),
            source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
            reason: "CREATION_ERROR",
          })
          return {
            kind: "ROLLBACK_RESERVED" as const,
            refundAttemptId: rollback.attempt.id,
          }
        })
        if (recovery.kind === "BOOKED") return recovery
        await executeReservedPaymentRefund(recovery.refundAttemptId)
        return {
          kind: "ERROR" as const,
          status: 409,
          message:
            "Payment completed, but the booking could not be finalized. No booking was created and the charge is being refunded.",
        }
      } catch (recoveryError) {
        console.error("Ryft saved-card booking rollback is pending:", recoveryError)
        return {
          kind: "ERROR" as const,
          status: 409,
          message:
            "Payment completed, but the booking was not created. Refund reconciliation is pending; do not pay again.",
          paymentId: reservation.payment.id,
          pending: true,
          doNotRetry: true,
        }
      }
    }

    if (
      currentPayment?.status === "PENDING" ||
      currentPayment?.status === "PROCESSING"
    ) {
      return {
        kind: "ERROR" as const,
        status: 409,
        message:
          "The Ryft charge could not be classified safely and is being reconciled. Do not pay again; the reserved booking remains pending.",
        paymentId: reservation.payment.id,
        pending: true,
        doNotRetry: true,
      }
    }

    const message = error instanceof Error ? error.message : "Ryft charge failed"
    await db.$transaction([
      db.payment.update({
        where: { id: reservation.payment.id },
        data: {
          status: "FAILED",
          failureMessage: message,
        },
      }),
      db.booking.update({
        where: { id: reservation.booking.id },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason: "Ryft card on file payment failed",
        },
      }),
    ])
    return createMobileRyftPaymentSheet({
      studio,
      client,
      classSession,
      selection,
      route,
    })
  }
}

export async function POST(request: NextRequest) {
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

    if (decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Only clients can book classes" }, { status: 403 })
    }

    const studio = await db.studio.findUnique({
      where: { id: auth.studio.id },
      select: {
        id: true,
        subdomain: true,
        paymentProvider: true,
        ownerId: true,
        name: true,
        locationScopedCreditsEnabled: true,
        stripeAccountId: true,
        stripeChargesEnabled: true,
        backupStripeEnabled: true,
        stripePayoutsEnabled: true,
        stripeOnboardingComplete: true,
        stripeCurrency: true,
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
          },
        },
      },
    })

    if (!studio || studio.subdomain !== auth.studio.subdomain) {
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const body = await request.json().catch(() => ({}))
    const classSessionId = String(body?.classSessionId || "").trim()

    if (!classSessionId) {
      return NextResponse.json({ error: "classSessionId is required" }, { status: 400 })
    }

    const clientId = decoded.clientId || decoded.sub

    const client = await db.client.findFirst({
      where: {
        id: clientId,
        studioId: studio.id,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        studioId: true,
        credits: true,
        stripeCustomerId: true,
      },
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const classSession = await db.classSession.findFirst({
      where: {
        id: classSessionId,
        studioId: studio.id,
      },
      include: {
        classType: {
          select: { id: true, name: true, price: true, bookingFlowConfig: true },
        },
        location: {
          select: { id: true, name: true },
        },
        teacher: {
          select: {
            id: true,
            userId: true,
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
        _count: {
          select: {
            bookings: {
              where: {
                status: {
                  in: ["PENDING", "CONFIRMED", "COMPLETED"],
                },
              },
            },
          },
        },
      },
    })

    if (!classSession) {
      return NextResponse.json({ error: "Class session not found" }, { status: 404 })
    }

    if (classSession.startTime < new Date()) {
      return NextResponse.json({ error: "Cannot book a class in the past" }, { status: 400 })
    }

    let paymentProvider: "STRIPE" | "RYFT"
    let bookingSelection: MobileBookingSelection
    let stripeBookingSelection: StripeMobileBookingSelection | null = null
    let ryftPaymentRoute: RyftPaymentRoute | null = null
    try {
      paymentProvider = resolvePaymentProviderForStudio(studio)
      if (paymentProvider === "RYFT") {
        ryftPaymentRoute = await resolveRyftPaymentRoute({
          studioId: studio.id,
          locationId: classSession.locationId,
        })
        bookingSelection = resolveMobileBookingSelection({
          studio,
          classSession,
          currency: ryftPaymentRoute.currency,
          rawBookingType: body?.bookingType,
          rawOfferId: body?.offerId,
          rawPackSize: body?.packSize,
          rawAutoRenew: body?.autoRenew,
        })
      } else {
        const stripePaymentRoute = resolveStripePaymentRoute(studio, {
          locationId: classSession.locationId,
          currency: studio.stripeCurrency,
        })
        assertStripePaymentRouteCanCharge(stripePaymentRoute)
        bookingSelection = resolveMobileBookingSelection({
          studio,
          classSession,
          currency: stripePaymentRoute.currency || studio.stripeCurrency || "gbp",
          rawBookingType: body?.bookingType,
          rawOfferId: body?.offerId,
          rawPackSize: body?.packSize,
          rawAutoRenew: body?.autoRenew,
        })
        stripeBookingSelection = {
          ...bookingSelection,
          paymentAccountId: stripePaymentRoute.accountScopeId!,
          connectedAccountId: stripePaymentRoute.connectedAccountId,
          stripeProcessor: stripePaymentRoute.processor,
          publishableKey: stripePaymentRoute.publishableKey,
        }
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "This studio cannot accept payments for the selected location"
      const configurationFailure =
        /provider|Ryft|Stripe|payment onboarding|connected|configured/i.test(message)
      return NextResponse.json(
        { error: message },
        { status: configurationFailure ? 503 : 400 }
      )
    }

    try {
      // Keep validation errors distinct from provider configuration errors.
      if (!bookingSelection.bookingOffer) {
        throw new Error("This class does not have a matching booking offer")
      }
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "This booking option is not available" },
        { status: 400 }
      )
    }

    const availableCredits = await getClientCreditBalance(db, {
      studio,
      studioId: studio.id,
      clientId: client.id,
      locationId: classSession.locationId,
    })
    const futureMembershipPreview =
      bookingSelection.bookingType === "single" && body?.useCredit === true && availableCredits <= 0
        ? await resolveFutureMembershipBookingReservation(db, {
            studio,
            studioId: studio.id,
            clientId: client.id,
            locationId: classSession.locationId,
            classStartTime: classSession.startTime,
          })
        : null
    const canUseCredit =
      bookingSelection.bookingType === "single" &&
      body?.useCredit === true &&
      (availableCredits > 0 || Boolean(futureMembershipPreview))

    const existingBooking = await db.booking.findFirst({
      where: {
        clientId,
        classSessionId: classSession.id,
      },
      select: {
        id: true,
        status: true,
        payment: {
          select: {
            id: true,
            provider: true,
            status: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    })

    if (existingBooking) {
      if (
        existingBooking.status === "PENDING" &&
        existingBooking.payment?.provider === "RYFT" &&
        ["PENDING", "PROCESSING", "SUCCEEDED"].includes(
          existingBooking.payment.status
        )
      ) {
        return NextResponse.json(
          {
            error:
              "This Ryft payment is still being confirmed. Do not start another payment.",
            paymentId: existingBooking.payment.id,
            pending: true,
            doNotRetry: true,
          },
          { status: 409 }
        )
      }
      if (existingBooking.status === "CANCELLED" || existingBooking.status === "NO_SHOW") {
        const reactivationData: {
          status: "CONFIRMED"
          cancelledAt: null
          cancellationReason: null
          paidAmount?: number
        } = {
          status: "CONFIRMED",
          cancelledAt: null,
          cancellationReason: null,
        }

        if (bookingSelection.amountMinor > 0 && canUseCredit) {
          reactivationData.paidAmount = bookingSelection.totalPrice
        }

        const reactivationDecision = await db.$transaction(async (tx) => {
          await lockClassSession(tx, classSession.id)

          const activeBookingCount = await tx.booking.count({
            where: {
              classSessionId: classSession.id,
              status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
            },
          })

          if (activeBookingCount >= classSession.capacity) {
            return { kind: "FULL" as const }
          }

          let autoRenewPackPlanId: string | null = null
          let futureMembershipReservation: Awaited<ReturnType<typeof resolveFutureMembershipBookingReservation>> = null
          if (bookingSelection.amountMinor > 0) {
            const currentCredits = await getClientCreditBalance(tx, {
              studio,
              studioId: studio.id,
              clientId: client.id,
              locationId: classSession.locationId,
            })

            if (currentCredits <= 0) {
              futureMembershipReservation = await resolveFutureMembershipBookingReservation(tx, {
                studio,
                studioId: studio.id,
                clientId: client.id,
                locationId: classSession.locationId,
                classStartTime: classSession.startTime,
              })
              if (!futureMembershipReservation) {
                return { kind: "NO_CREDIT" as const }
              }
            }

            if (currentCredits === 1 && !futureMembershipReservation) {
              const autoRenewPack = await findAutoRenewPackPlanForCreditBalance(tx, {
                studio,
                studioId: studio.id,
                clientId: client.id,
                locationId: classSession.locationId,
              })
              autoRenewPackPlanId = autoRenewPack?.id || null
            }
          }

          const booking = await tx.booking.update({
            where: { id: existingBooking.id },
            data: reactivationData,
          })

          if (bookingSelection.amountMinor > 0 && futureMembershipReservation) {
            await createFutureMembershipBookingReservation(tx, {
              studio,
              studioId: studio.id,
              clientId: client.id,
              locationId: classSession.locationId,
              bookingId: booking.id,
              reservation: futureMembershipReservation,
              source: "mobile_client_booking",
            })
          } else if (bookingSelection.amountMinor > 0) {
            const creditUpdate = await decrementClientCredit(tx, {
              studio,
              studioId: studio.id,
              clientId: client.id,
              locationId: classSession.locationId,
              ledger: {
                reason: "booking",
                source: "mobile_client_booking",
                bookingId: booking.id,
              },
            })

            if (!creditUpdate.ok) {
              return { kind: "NO_CREDIT" as const }
            }
          }

          return { kind: "BOOKED" as const, booking, autoRenewPackPlanId }
        })

        if (reactivationDecision.kind === "FULL") {
          return NextResponse.json({ error: "Class is full" }, { status: 409 })
        }

        if (reactivationDecision.kind === "NO_CREDIT") {
          return NextResponse.json(
            { error: "No class credits available. Please complete checkout to book this class." },
            { status: 400 }
          )
        }

        const reactivated = reactivationDecision.booking

        try {
          const targetUserIds = Array.from(new Set([studio.ownerId, classSession.teacher.userId]))
          await sendMobilePushNotification({
            studioId: studio.id,
            userIds: targetUserIds,
            category: "BOOKINGS",
            title: "Booking reactivated",
            body: `${client.firstName} ${client.lastName} rebooked ${classSession.classType.name} (${formatStartTime(classSession.startTime)})`,
            data: {
              type: "mobile_booking_reactivated",
              bookingId: reactivated.id,
              classSessionId: classSession.id,
              clientId: client.id,
            },
          })
        } catch (pushError) {
          console.error("Mobile booking reactivated push failed:", pushError)
        }

        if (reactivationDecision.autoRenewPackPlanId) {
          const renewalResult = await triggerClientPackAutoRenew(reactivationDecision.autoRenewPackPlanId)
          if (!renewalResult.renewed) {
            console.error("Mobile class pack auto-renew did not complete:", renewalResult)
          }
        }

        void scheduleAutomationJobsForBookingCreated(reactivated.id).catch((automationError) => {
          console.error("Failed to schedule automation jobs for reactivated booking:", automationError)
        })

        return NextResponse.json({ success: true, bookingId: reactivated.id, status: reactivated.status })
      }

      return NextResponse.json({ error: "You are already booked in this class" }, { status: 409 })
    }

    if (bookingSelection.amountMinor > 0 && !canUseCredit) {
      const paidBooking =
        paymentProvider === "RYFT"
          ? await tryBookPaidClassWithRyft({
              studio,
              client,
              classSession,
              selection: bookingSelection,
              route: ryftPaymentRoute!,
            })
          : await tryBookPaidClassWithSavedCard({
              studio,
              client,
              classSession,
              selection: stripeBookingSelection!,
            })

      if (paidBooking.kind === "PAYMENT_SHEET_REQUIRED") {
        return NextResponse.json({
          success: false,
          requiresPaymentSheet: true,
          paymentSheet: paidBooking.paymentSheet,
          message: "Complete payment to book this class.",
        })
      }

      if (paidBooking.kind === "ERROR") {
        return NextResponse.json(
          {
            error: paidBooking.message,
            ...("paymentId" in paidBooking && paidBooking.paymentId
              ? { paymentId: paidBooking.paymentId }
              : {}),
            ...("pending" in paidBooking && paidBooking.pending
              ? { pending: true }
              : {}),
            ...("doNotRetry" in paidBooking && paidBooking.doNotRetry
              ? { doNotRetry: true }
              : {}),
          },
          { status: paidBooking.status }
        )
      }

      const booking = paidBooking.booking

      void scheduleAutomationJobsForBookingCreated(booking.id).catch((automationError) => {
        console.error("Failed to schedule automation jobs for mobile paid booking:", automationError)
      })

      try {
        const targetUserIds = Array.from(new Set([studio.ownerId, classSession.teacher.userId]))
        await sendMobilePushNotification({
          studioId: studio.id,
          userIds: targetUserIds,
          category: "BOOKINGS",
          title: "New class booking",
          body: `${client.firstName} ${client.lastName} booked ${classSession.classType.name} (${formatStartTime(classSession.startTime)})`,
          data: {
            type: "mobile_booking_created",
            bookingId: booking.id,
            classSessionId: classSession.id,
            clientId: client.id,
          },
        })
      } catch (pushError) {
        console.error("Mobile paid booking push failed:", pushError)
      }

      return NextResponse.json({
        success: true,
        bookingId: booking.id,
        status: booking.status,
        chargedCardOnFile: true,
        paymentId: paidBooking.paymentId,
      })
    }

    const bookingDecision = await db.$transaction(async (tx) => {
      await lockClassSession(tx, classSession.id)

      const activeBookingCount = await tx.booking.count({
        where: {
          classSessionId: classSession.id,
          status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
        },
      })

      if (activeBookingCount >= classSession.capacity) {
        return { kind: "FULL" as const }
      }

      let autoRenewPackPlanId: string | null = null
      let futureMembershipReservation: Awaited<ReturnType<typeof resolveFutureMembershipBookingReservation>> = null
      if (bookingSelection.amountMinor > 0) {
        const currentCredits = await getClientCreditBalance(tx, {
          studio,
          studioId: studio.id,
          clientId: client.id,
          locationId: classSession.locationId,
        })

        if (currentCredits <= 0) {
          futureMembershipReservation = await resolveFutureMembershipBookingReservation(tx, {
            studio,
            studioId: studio.id,
            clientId,
            locationId: classSession.locationId,
            classStartTime: classSession.startTime,
          })
          if (!futureMembershipReservation) {
            return { kind: "NO_CREDIT" as const }
          }
        }

        if (currentCredits === 1 && !futureMembershipReservation) {
          const autoRenewPack = await findAutoRenewPackPlanForCreditBalance(tx, {
            studio,
            studioId: studio.id,
            clientId: client.id,
            locationId: classSession.locationId,
          })
          autoRenewPackPlanId = autoRenewPack?.id || null
        }
      }

      const booking = await tx.booking.create({
        data: {
          studioId: studio.id,
          clientId,
          classSessionId: classSession.id,
          status: "CONFIRMED",
          paidAmount: bookingSelection.amountMinor > 0 && canUseCredit ? bookingSelection.totalPrice : 0,
        },
        select: {
          id: true,
          status: true,
        },
      })

      if (bookingSelection.amountMinor > 0 && futureMembershipReservation) {
        await createFutureMembershipBookingReservation(tx, {
          studio,
          studioId: studio.id,
          clientId,
          locationId: classSession.locationId,
          bookingId: booking.id,
          reservation: futureMembershipReservation,
          source: "mobile_client_booking",
        })
      } else if (bookingSelection.amountMinor > 0) {
        const creditUpdate = await decrementClientCredit(tx, {
          studio,
          studioId: studio.id,
          clientId,
          locationId: classSession.locationId,
          ledger: {
            reason: "booking",
            source: "mobile_client_booking",
            bookingId: booking.id,
          },
        })

        if (!creditUpdate.ok) {
          return { kind: "NO_CREDIT" as const }
        }
      }

      return { kind: "BOOKED" as const, booking, autoRenewPackPlanId }
    })

    if (bookingDecision.kind === "FULL") {
      return NextResponse.json({ error: "Class is full" }, { status: 409 })
    }

    if (bookingDecision.kind === "NO_CREDIT") {
      return NextResponse.json(
        { error: "No class credits available. Please complete checkout to book this class." },
        { status: 400 }
      )
    }

    const booking = bookingDecision.booking

    void scheduleAutomationJobsForBookingCreated(booking.id).catch((automationError) => {
      console.error("Failed to schedule automation jobs for mobile booking:", automationError)
    })

    try {
      const targetUserIds = Array.from(new Set([studio.ownerId, classSession.teacher.userId]))
      await sendMobilePushNotification({
        studioId: studio.id,
        userIds: targetUserIds,
        category: "BOOKINGS",
        title: "New class booking",
        body: `${client.firstName} ${client.lastName} booked ${classSession.classType.name} (${formatStartTime(classSession.startTime)})`,
        data: {
          type: "mobile_booking_created",
          bookingId: booking.id,
          classSessionId: classSession.id,
          clientId: client.id,
        },
      })
    } catch (pushError) {
      console.error("Mobile booking push failed:", pushError)
    }

    if (bookingDecision.autoRenewPackPlanId) {
      const renewalResult = await triggerClientPackAutoRenew(bookingDecision.autoRenewPackPlanId)
      if (!renewalResult.renewed) {
        console.error("Mobile class pack auto-renew did not complete:", renewalResult)
      }
    }

    return NextResponse.json({
      success: true,
      bookingId: booking.id,
      status: booking.status,
      usedCredit: bookingSelection.amountMinor > 0 && canUseCredit,
    })
  } catch (error) {
    console.error("Mobile schedule book error:", error)
    const message = error instanceof Error ? error.message : "Failed to book class"
    if (message === "No future membership credits available") {
      return NextResponse.json({ error: "No future membership credits available." }, { status: 400 })
    }
    return NextResponse.json({ error: "Failed to book class" }, { status: 500 })
  }
}
