import { NextRequest, NextResponse } from "next/server"
import { isClientIntroEligible, loadIntroOfferEligibility } from "@/lib/intro-offer-eligibility"
import { waiverBlockForBooking } from "@/lib/studio-waiver"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import type Stripe from "stripe"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { sendMobilePushNotification } from "@/lib/mobile-push"
import {
  createFutureMembershipBookingReservation,
  resyncClientBookingPlanAutomationsForClient,
  resolveFutureMembershipBookingReservation,
  triggerClientPackAutoRenew,
  upsertClientPackAutoRenewPlan,
} from "@/lib/client-booking-plans"
import { scheduleAutomationJobsForBookingCreated } from "@/lib/automation-jobs"
import { lockClassSession } from "@/lib/db-locks"
import { OneClassADayError } from "@/lib/one-class-a-day-credits"
import { PLACE_HOLDING_BOOKING_STATUSES } from "@/lib/class-capacity"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { requireCustomerCardOnFilePaymentMethodForRuntime } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import {
  assertStripePaymentRouteCanCharge,
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntime,
  isBackupStripeRequestedForStudio,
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
  applyClientBookingEligibility,
  type BookingFlowMode,
  calculateBookingFlowPrice,
  isBookingTypeAllowed,
  resolveBookingFlowOffer,
  resolveClassBookingFlowForLocation,
} from "@/lib/booking-flow-config"
import { newCustomersOnlyRuleError } from "@/lib/class-access-check"
import { CLASS_NEW_CUSTOMERS_ONLY_CODE } from "@/lib/class-access-rules"
import {
  buildBookingSettlementPlan,
  hashBookingSettlementPlan,
} from "@/lib/booking-payment-settlement"
import {
  listAvailablePaymentRoutes,
  paymentLocationScopeKey,
  resolveStrictPaymentRoute,
} from "@/lib/payments/payment-routing"
import {
  getProviderCheckoutService,
  paymentProviderRuntimeEnvironment,
} from "@/lib/payments/provider-platform-runtime"
import { mobileBookingOperationKeyBase } from "@/lib/payments/payment-attempt-keys"
import { resolveCustomerPaymentAttempt } from "@/lib/payments/customer-payment-attempt"
import {
  PAYMENT_ROUTE_CANDIDATE_INCLUDE,
  paymentRouteRenewalsConfigured,
  toPaymentRouteCandidate,
} from "@/lib/payments/payment-routing-service"
import { resolveProviderAwareMobileCheckoutPresentation } from "@/lib/payments/mobile-checkout-presentation"
import {
  PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
  executeReservedPaymentRefund,
  reservePaymentRefundAttempt,
  syncPaymentBackedClientPlan,
} from "@/lib/payment-refund-service"
import { prepareProviderCustomerSavedMethodCheckout } from "@/lib/payments/provider-customer-saved-method"
import {
  createProviderRecurringConsentEvidence,
  ONE_PAID_PERIOD_RECURRING_ACQUISITION,
  prepareProviderRecurringCheckoutCustomer,
  providerRecurringConsentTermsHash,
} from "@/lib/payments/provider-recurring-checkout"
import {
  isProviderRecurringConsentRequest,
  PROVIDER_RECURRING_CONSENT_VERSION,
} from "@/lib/payments/provider-recurring-consent"
import {
  createProviderCustomerSavedMethodConsentEvidence,
  isProviderCustomerSavedMethodConsentRequest,
  PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION,
  providerCustomerSavedMethodTermsHash,
} from "@/lib/payments/provider-customer-saved-method-consent"
import { dateLocaleFor } from "@/lib/date-locale"

function bookingConfirmationRollbackOperationKey(paymentId: string) {
  return `booking-confirm:${paymentId}:rollback:v1`
}

const COMMITTED_PAYMENT_REFUND_STATUSES = new Set([
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
])

const MOBILE_CREDIT_UNAVAILABLE_ERROR =
  "No class credits available. Please complete checkout to book this class."
const MOBILE_FUTURE_MEMBERSHIP_UNAVAILABLE_ERROR =
  "The selected next membership credit is no longer available."
const MOBILE_CURRENT_CREDIT_FIRST_ERROR =
  "Current credits are available and must be used before next membership credits. Refresh and try again."
const MOBILE_FUTURE_MEMBERSHIP_PLAN_ID_PATTERN = /^[A-Za-z0-9_-]{1,191}$/
const MOBILE_PAYMENT_ATTEMPT_ID_PATTERN = /^[A-Za-z0-9_-]{8,100}$/
const MOBILE_NATIVE_RETURN_URL_PATTERN =
  /^[a-z][a-z0-9+.-]*:\/\/stripe-redirect$/i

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
  return new Intl.DateTimeFormat(dateLocaleFor(), {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(value)
}

type MobilePaidBookingStudio = {
  id: string
  name: string
  subdomain: string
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
  phone: string | null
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
  paymentAccountId: string
  connectedAccountId: string | null
  stripeProcessor: StripeProcessor
  publishableKey: string
  packExpiresAfterDays?: number | null
}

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

function buildMobileRecurringWebCheckoutUrl({
  request,
  studioSubdomain,
  classSessionId,
  bookingType,
  offerId,
  autoRenew,
}: {
  request: NextRequest
  studioSubdomain: string
  classSessionId: string
  bookingType: BookingFlowMode
  offerId: string
  autoRenew: boolean
}) {
  const configuredBaseUrl = process.env.PAYMENT_CHECKOUT_BASE_URL?.trim()
  const baseUrl = configuredBaseUrl || request.nextUrl.origin
  const checkoutUrl = new URL(
    `/${encodeURIComponent(studioSubdomain)}/book`,
    baseUrl
  )
  if (
    checkoutUrl.protocol !== "https:" &&
    checkoutUrl.hostname !== "localhost" &&
    checkoutUrl.hostname !== "127.0.0.1"
  ) {
    throw new Error("Mobile web checkout must use HTTPS")
  }
  checkoutUrl.searchParams.set("source", "mobile")
  checkoutUrl.searchParams.set("classSessionId", classSessionId)
  checkoutUrl.searchParams.set("bookingType", bookingType)
  checkoutUrl.searchParams.set("offerId", offerId)
  if (bookingType === "pack" && autoRenew) {
    checkoutUrl.searchParams.set("autoRenew", "true")
  }
  checkoutUrl.searchParams.set("recurringConsent", "required")
  return checkoutUrl.toString()
}

function resolveMobileBookingSelection({
  studio,
  classSession,
  rawBookingType,
  rawOfferId,
  rawPackSize,
  rawAutoRenew,
  genericCurrency,
  skipLegacyPaymentRoute,
  introEligible,
}: {
  studio: MobilePaidBookingStudio
  classSession: MobilePaidBookingSession
  rawBookingType: unknown
  rawOfferId: unknown
  rawPackSize: unknown
  rawAutoRenew: unknown
  genericCurrency?: string | null
  skipLegacyPaymentRoute?: boolean
  introEligible: boolean
}) {
  const paymentRoute = genericCurrency || skipLegacyPaymentRoute
    ? null
    : resolveStripePaymentRoute(studio, {
        locationId: classSession.locationId,
        currency: studio.stripeCurrency,
      })
  if (paymentRoute) assertStripePaymentRouteCanCharge(paymentRoute)

  const bookingFlow = applyClientBookingEligibility(
    resolveClassBookingFlowForLocation({
      studioConfig: studio.appConfig?.bookingFlowConfig,
      classOverride: classSession.classType.bookingFlowConfig,
      locationId: classSession.locationId,
      locationName: classSession.location.name,
    }),
    { introEligible }
  )
  const requestedBookingType = normalizeRequestedBookingType(rawBookingType, bookingFlow.defaultMode)
  const bookingType = isBookingTypeAllowed(bookingFlow, requestedBookingType)
    ? requestedBookingType
    : bookingFlow.defaultSelection.mode

  if (!isBookingTypeAllowed(bookingFlow, bookingType)) {
    throw new Error("This class does not allow that booking option")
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
    (bookingType === "pack" || bookingType === "intro") && "packSize" in bookingOffer
      ? bookingOffer.packSize
      : normalizeRequestedPackSize(rawPackSize, bookingFlow.packSizes)
  const autoRenew: boolean =
    bookingType === "pack" && "autoRenewEnabled" in bookingOffer
      ? Boolean(bookingOffer.autoRenewEnabled) && rawAutoRenew === true
      : bookingType === "pack"
        ? bookingFlow.autoRenewPackEnabled && rawAutoRenew === true
        : false
  const currency = normalizeCurrencyCode(
    genericCurrency || paymentRoute?.currency || studio.stripeCurrency
  )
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
      bookingType === "pack" || bookingType === "intro"
        ? packSize
        : bookingType === "recurring" && "creditsPerInterval" in bookingOffer
          ? bookingOffer.creditsPerInterval || 1
          : 1,
    totalPrice,
    amountMinor: toMinorCurrencyAmount(totalPrice, currency),
    currency,
    unitClassPriceMinor: toMinorCurrencyAmount(classSession.classType.price, currency),
    paymentAccountId: paymentRoute?.accountScopeId || "",
    connectedAccountId: paymentRoute?.connectedAccountId || null,
    stripeProcessor: paymentRoute?.processor || ("PRIMARY" as const),
    publishableKey: paymentRoute?.publishableKey || "",
    packExpiresAfterDays:
      (bookingType === "pack" || bookingType === "intro") &&
      "expiresAfterDays" in bookingOffer
        ? bookingOffer.expiresAfterDays || null
        : null,
    bookingOffer,
  }
}

function storedBenefitStartsAt(plan: unknown) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return null
  const benefit = (plan as { benefit?: unknown }).benefit
  if (!benefit || typeof benefit !== "object" || Array.isArray(benefit)) {
    return null
  }
  const startsAt = (benefit as { startsAt?: unknown }).startsAt
  if (typeof startsAt !== "string") return null
  const parsed = new Date(startsAt)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

async function createMobileProviderCheckout({
  studio,
  client,
  classSession,
  selection: requestedSelection,
  paymentAttemptId,
  savePaymentMethod,
  customerSavedMethodConsentRequest,
  recurringConsentRequest,
  checkoutPresentation,
  nativeReturnUrl,
}: {
  studio: MobilePaidBookingStudio
  client: MobilePaidBookingClient
  classSession: MobilePaidBookingSession
  selection: ReturnType<typeof resolveMobileBookingSelection>
  paymentAttemptId: string
  savePaymentMethod: boolean
  customerSavedMethodConsentRequest: unknown
  recurringConsentRequest: unknown
  checkoutPresentation: "HOSTED_REDIRECT" | "EMBEDDED_WEB" | "NATIVE_SDK"
  nativeReturnUrl: string | null
}) {
  // A one-off-only processor (no renewal route) sells memberships one paid
  // period at a time and auto-renew packs as ordinary packs.
  const renewsPayments = await paymentRouteRenewalsConfigured({
    studioId: studio.id,
    locationId: classSession.locationId,
    currency: requestedSelection.currency,
    environment: paymentProviderRuntimeEnvironment(),
  })
  const selection = renewsPayments || !requestedSelection.autoRenew
    ? requestedSelection
    : { ...requestedSelection, autoRenew: false }
  const onePaidPeriod = !renewsPayments && selection.bookingType === "recurring"
  const recurringRequested =
    (selection.bookingType === "recurring" || selection.autoRenew) && !onePaidPeriod
  const presentationPreference = checkoutPresentation
  if (recurringRequested && savePaymentMethod) {
    return {
      kind: "ERROR" as const,
      status: 400,
      code: "PAYMENT_CONSENT_CONFLICT",
      message:
        "Recurring payment authorisation already includes saving the payment method.",
    }
  }

  const bookingCashAllocations = buildBookingCashAllocations({
    seats: [
      {
        classSessionId: classSession.id,
        seatNumber: 1,
        priceMajor: classSession.classType.price,
      },
    ],
    creditFundedSeatCount: selection.bookingType === "single" ? 0 : 1,
    currency: selection.currency,
  })
  // The app re-sends one attempt id per class until it books. Reusing the
  // start date stored on that attempt keeps a repeat tap for the same choice
  // identical, so it reopens the same checkout instead of conflicting.
  const attempt = await resolveCustomerPaymentAttempt({
    studioId: studio.id,
    baseKey: mobileBookingOperationKeyBase({
      studioId: studio.id,
      clientId: client.id,
      paymentAttemptId,
    }),
  })
  const benefitStartsAt =
    storedBenefitStartsAt(attempt.storedSettlementPlan) || new Date()
  const recurringOffer =
    selection.bookingType === "recurring" &&
    "billingInterval" in selection.bookingOffer
      ? selection.bookingOffer
      : null
  const recurringIntervalEnd = recurringOffer
    ? (() => {
        const end = new Date(benefitStartsAt)
        if (recurringOffer.billingInterval === "month") {
          end.setMonth(end.getMonth() + recurringOffer.intervalCount)
        } else {
          end.setDate(end.getDate() + recurringOffer.intervalCount * 7)
        }
        return end
      })()
    : null
  const benefitExpiresAt =
    recurringIntervalEnd ||
    ((selection.bookingType === "pack" || selection.bookingType === "intro") &&
    selection.packExpiresAfterDays
      ? new Date(
          benefitStartsAt.getTime() +
            selection.packExpiresAfterDays * 24 * 60 * 60 * 1000
        )
      : null)
  const bookingSettlementPlan = buildBookingSettlementPlan({
    studioId: studio.id,
    clientId: client.id,
    locationId: classSession.locationId,
    currency: selection.currency,
    paymentAmountMinor: selection.amountMinor,
    bookingType: selection.bookingType,
    seats: [
      {
        classSessionId: classSession.id,
        seatNumber: 1,
        cashAmountMinor: bookingCashAllocations[0]?.amountMinor || 0,
        creditFunding:
          selection.bookingType === "pack" || selection.bookingType === "intro"
            ? ("PURCHASED" as const)
            : selection.bookingType === "recurring"
              ? ("PURCHASED" as const)
            : ("NONE" as const),
        existingCreditGrantId: null,
      },
    ],
    waitlistClaimId: null,
    introEligibilityRequired: selection.bookingType === "intro",
    benefit:
      selection.bookingType === "pack" || selection.bookingType === "intro"
        ? {
            kind: "PACK",
            title: selection.offerLabel,
            creditsPurchased: selection.creditsPurchased,
            startsAt: benefitStartsAt.toISOString(),
            expiresAt: benefitExpiresAt?.toISOString() || null,
            amountPaidMajor: selection.totalPrice,
          }
        : selection.bookingType === "recurring"
          ? {
              kind: "MEMBERSHIP",
              title: selection.offerLabel,
              creditsPurchased: selection.creditsPurchased,
              startsAt: benefitStartsAt.toISOString(),
              expiresAt: benefitExpiresAt?.toISOString() || null,
              amountPaidMajor: selection.totalPrice,
            }
        : null,
    renewal: recurringOffer && recurringIntervalEnd
      ? {
          kind: "MEMBERSHIP",
          title: selection.offerLabel,
          description: recurringOffer.description,
          pricePerCycleMajor: selection.totalPrice,
          billingInterval: recurringOffer.billingInterval,
          billingIntervalCount: recurringOffer.intervalCount,
          creditsPerInterval: selection.creditsPurchased,
          currentIntervalStart: benefitStartsAt.toISOString(),
          currentIntervalEnd: recurringIntervalEnd.toISOString(),
          nextChargeAt: recurringIntervalEnd.toISOString(),
        }
      : selection.autoRenew
        ? {
            kind: "PACK",
            creditsPerRenewal: selection.creditsPurchased,
            pricePerCycleMajor: selection.totalPrice,
            expiresAfterDays: selection.packExpiresAfterDays || null,
          }
        : null,
  })
  const bookingSettlementPlanHash = hashBookingSettlementPlan(
    bookingSettlementPlan
  )
  const configuredBaseUrl = process.env.PAYMENT_CHECKOUT_BASE_URL?.trim()
  if (!configuredBaseUrl) {
    throw new Error("Provider checkout base URL is not configured")
  }
  const returnUrl = new URL(
    `/${encodeURIComponent(studio.subdomain)}/account`,
    configuredBaseUrl
  )
  returnUrl.searchParams.set("payment_return", "booking")
  returnUrl.searchParams.set("source", "mobile")

  const customerSavedMethodConsent = savePaymentMethod
    ? createProviderCustomerSavedMethodConsentEvidence({
        request: customerSavedMethodConsentRequest,
        checkoutBaseUrl: configuredBaseUrl,
        source: "mobile_booking",
        evidence: {
          purchaseKind: "booking",
          bookingType: selection.bookingType,
          offerId: selection.offerId,
          locationId: classSession.locationId,
          currency: selection.currency,
          amountMinor: selection.amountMinor,
          bookingSettlementPlanHash,
        },
      })
    : null
  const customerSavedMethods = !recurringRequested
    ? await prepareProviderCustomerSavedMethodCheckout({
        studioId: studio.id,
        client: {
          id: client.id,
          email: client.email,
          firstName: client.firstName,
          lastName: client.lastName,
          phone: client.phone,
        },
        locationId: classSession.locationId,
        currency: selection.currency,
        saveRequested: Boolean(customerSavedMethodConsent),
      })
    : null
  const recurringSetup = recurringRequested
    ? {
        consent: createProviderRecurringConsentEvidence({
          request: recurringConsentRequest,
          checkoutBaseUrl: configuredBaseUrl,
          source: "mobile_booking",
          evidence: {
            bookingType: selection.bookingType,
            offerId: selection.offerId,
            locationId: classSession.locationId,
            currency: selection.currency,
            amountMinor: selection.amountMinor,
            creditsPerRenewal: selection.creditsPurchased,
            bookingSettlementPlanHash,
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
          locationId: classSession.locationId,
          currency: selection.currency,
          presentationPreference,
        }),
      }
    : null

  const requestFingerprintPayload = {
    version: 1,
    studioId: studio.id,
    clientId: client.id,
    classSessionId: classSession.id,
    locationId: classSession.locationId,
    amountMinor: selection.amountMinor,
    currency: selection.currency,
    bookingSettlementPlanHash,
    paymentAttemptId,
    recurringConsentVersion: recurringSetup?.consent.version || null,
    recurringConsentTermsHash:
      recurringSetup?.consent.termsTextHash || null,
    customerSavedMethodConsentVersion:
      customerSavedMethodConsent?.version || null,
    customerSavedMethodConsentTermsHash:
      customerSavedMethodConsent?.termsTextHash || null,
  }
  const checkout = await getProviderCheckoutService().start({
    studioId: studio.id,
    clientId: client.id,
    locationId: classSession.locationId,
    amountMinor: selection.amountMinor,
    currency: selection.currency,
    description: `${classSession.classType.name} - ${selection.offerLabel}`,
    purpose: "BOOKING",
    origin: "BOOKING",
    collectionMethod: "ONLINE",
    operationKey: attempt.operationKey,
    metadata: {
      bookingSettlementPlanHash,
      classSessionId: classSession.id,
      locationId: classSession.locationId,
      bookingType: selection.bookingType,
      source: "mobile_native_checkout",
    },
    requestFingerprintPayload,
    clientReturnUrl: returnUrl.toString(),
    clientCancelUrl: returnUrl.toString(),
    environment: paymentProviderRuntimeEnvironment(),
    presentationPreference,
    merchantDisplayName: studio.name,
    nativeReturnUrl: nativeReturnUrl || undefined,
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
      surface: "mobile_schedule",
      bookingSettlementPlanHash,
      ...(recurringSetup
        ? {
            recurringConsent: {
              version: recurringSetup.consent.version,
              source: recurringSetup.consent.source,
              termsTextHash: recurringSetup.consent.termsTextHash,
              termsUrl: recurringSetup.consent.termsUrl,
              consentedAt: recurringSetup.consent.consentedAt.toISOString(),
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
    },
    paymentData: {
      subtotalAmountMinor: selection.amountMinor,
      discountAmountMinor: 0,
      bookingCashAllocations:
        bookingCashAllocations as Prisma.InputJsonValue,
      bookingSettlementPlan:
        bookingSettlementPlan as Prisma.InputJsonValue,
      bookingSettlementPlanHash,
      initialProviderCustomerRefId:
        recurringSetup?.customer.providerCustomerRefId ||
        customerSavedMethods?.providerCustomerRefId,
    },
  })

  return {
    kind: "PROVIDER_CHECKOUT_REQUIRED" as const,
    paymentId: checkout.paymentId,
    checkout: checkout.checkout,
  }
}

async function createMobilePaymentSheet({
  studio,
  client,
  classSession,
  stripeCustomerId,
  selection,
  savePaymentMethod = false,
}: {
  studio: MobilePaidBookingStudio
  client: MobilePaidBookingClient
  classSession: MobilePaidBookingSession
  stripeCustomerId: string
  selection: MobileBookingSelection
  savePaymentMethod?: boolean
}) {
  const runtime = getStripeRuntime(selection.stripeProcessor, selection.paymentAccountId)
  const publishableKey = runtime.publishableKey
  if (!publishableKey) {
    return { kind: "ERROR" as const, status: 500, message: "Stripe publishable key is not configured" }
  }
  const customerSavedMethodConsentedAt = savePaymentMethod
    ? new Date().toISOString()
    : null

  // Even the legacy PaymentSheet tail reserves the local money record before
  // any provider write. This gives an ambiguous Stripe response a durable
  // payment to reconcile instead of leaving an unowned PaymentIntent.
  const payment = await db.payment.create({
    data: {
      amount: selection.amountMinor,
      currency: selection.currency,
      status: "PENDING",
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

  let ephemeralKey
  try {
    ephemeralKey = await runtime.stripe.ephemeralKeys.create(
      { customer: stripeCustomerId },
      getStripeRequestOptions(runtime, {
        apiVersion: "2025-12-15.clover",
      })
    )
  } catch {
    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: "FAILED",
        failureMessage: "Stripe PaymentSheet could not be prepared before payment creation.",
      },
    })
    return { kind: "ERROR" as const, status: 503, message: "Payment could not be prepared" }
  }

  let paymentIntent: Stripe.PaymentIntent
  try {
    paymentIntent = await runtime.stripe.paymentIntents.create(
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
          : savePaymentMethod
            ? { setup_future_usage: "on_session" as const }
            : {}),
        metadata: {
          paymentId: payment.id,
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
          packSize:
            selection.bookingType === "pack" || selection.bookingType === "intro"
              ? String(selection.packSize)
              : "",
          autoRenew:
            selection.bookingType === "pack" ? String(selection.autoRenew) : "false",
          packExpiresAfterDays:
            (selection.bookingType === "pack" || selection.bookingType === "intro") &&
            selection.packExpiresAfterDays
              ? String(selection.packExpiresAfterDays)
              : "",
          unitClassPriceMinor: String(selection.unitClassPriceMinor),
          source: "mobile_payment_sheet_booking",
          customerSavedMethodConsentVersion: savePaymentMethod
            ? String(PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION)
            : "",
          customerSavedMethodConsentSource: savePaymentMethod
            ? "mobile_booking"
            : "",
          customerSavedMethodConsentTermsHash: savePaymentMethod
            ? providerCustomerSavedMethodTermsHash()
            : "",
          customerSavedMethodConsentAuthority: savePaymentMethod
            ? "CUSTOMER_INITIATED_ONLY"
            : "",
          customerSavedMethodConsentedAt:
            customerSavedMethodConsentedAt || "",
          ...getStripeMetadata(selection.stripeProcessor),
        },
      },
      getStripeRequestOptions(runtime, {
        idempotencyKey: `mobile-payment-sheet:${payment.id}`,
      })
    )
  } catch {
    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: "PROCESSING",
        failureMessage:
          "Stripe PaymentIntent creation outcome is unknown; do not create another payment until reconciled.",
      },
    })
    return {
      kind: "ERROR" as const,
      status: 409,
      message:
        "Payment creation is still being confirmed. Do not try to pay again.",
    }
  }
  await db.payment.update({
    where: { id: payment.id },
    data: { stripePaymentIntentId: paymentIntent.id },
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
  selection: ReturnType<typeof resolveMobileBookingSelection>
}) {
  if (!selection.bookingOffer || !("billingInterval" in selection.bookingOffer)) {
    return { kind: "ERROR" as const, status: 400, message: "This class does not have a matching membership offer" }
  }

  // Match the web checkout guard across processors. In particular, a studio
  // temporarily routed to BACKUP must not sell a second copy of a membership
  // whose PRIMARY renewal is merely paused for the outage.
  const existingMembership = await db.clientBookingPlan.findFirst({
    where: {
      studioId: studio.id,
      clientId: client.id,
      kind: "MEMBERSHIP",
      title: selection.offerLabel,
      locationId: classSession.locationId,
      status: { in: ["active", "pending_payment", "ending", "billing"] },
    },
    select: { id: true },
  })
  if (existingMembership) {
    return {
      kind: "ERROR" as const,
      status: 409,
      message: "You already have this membership on your account",
    }
  }

  const runtime = getStripeRuntime(selection.stripeProcessor, selection.paymentAccountId)
  const publishableKey = runtime.publishableKey
  if (!publishableKey) {
    return { kind: "ERROR" as const, status: 500, message: "Stripe publishable key is not configured" }
  }
  const recurringConsentedAt = new Date().toISOString()

  const payment = await db.payment.create({
    data: {
      amount: selection.amountMinor,
      currency: selection.currency,
      status: "PENDING",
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
  let ephemeralKey
  try {
    ephemeralKey = await runtime.stripe.ephemeralKeys.create(
      { customer: stripeCustomerId },
      getStripeRequestOptions(runtime, {
        apiVersion: "2025-12-15.clover",
      })
    )
  } catch {
    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: "FAILED",
        failureMessage: "Stripe membership PaymentSheet could not be prepared.",
      },
    })
    return { kind: "ERROR" as const, status: 503, message: "Payment could not be prepared" }
  }
  const intervalStart = new Date()
  const intervalEnd = new Date(intervalStart)
  if (selection.bookingOffer.billingInterval === "month") {
    intervalEnd.setMonth(intervalEnd.getMonth() + selection.bookingOffer.intervalCount)
  } else {
    intervalEnd.setDate(intervalEnd.getDate() + selection.bookingOffer.intervalCount * 7)
  }

  let paymentIntent: Stripe.PaymentIntent
  try {
    paymentIntent = await runtime.stripe.paymentIntents.create(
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
          paymentId: payment.id,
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
          recurringConsentVersion: String(PROVIDER_RECURRING_CONSENT_VERSION),
          recurringConsentSource: "mobile_booking",
          recurringConsentTermsHash: providerRecurringConsentTermsHash(),
          recurringConsentedAt,
          ...getStripeMetadata(selection.stripeProcessor),
        },
      },
      getStripeRequestOptions(runtime, {
        idempotencyKey: `mobile-subscription-sheet:${payment.id}`,
      })
    )
  } catch {
    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: "PROCESSING",
        failureMessage:
          "Stripe membership PaymentIntent outcome is unknown; do not create another payment until reconciled.",
      },
    })
    return {
      kind: "ERROR" as const,
      status: 409,
      message:
        "Membership payment creation is still being confirmed. Do not try to pay again.",
    }
  }
  await db.payment.update({
    where: { id: payment.id },
    data: { stripePaymentIntentId: paymentIntent.id },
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
  presentPaymentSheet,
  savePaymentMethod,
}: {
  studio: MobilePaidBookingStudio
  client: MobilePaidBookingClient
  classSession: MobilePaidBookingSession
  selection: ReturnType<typeof resolveMobileBookingSelection>
  presentPaymentSheet: boolean
  savePaymentMethod: boolean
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

  if (presentPaymentSheet || selection.bookingType === "intro") {
    return createMobilePaymentSheet({
      studio,
      client,
      classSession,
      stripeCustomerId,
      selection,
      savePaymentMethod,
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
  const savedCardPaymentMethodId = paymentMethodId

  const syncSavedCardPackPlan = async (input: {
    paymentId: string
    bookingId: string
    knownCreditGrantId: string | null
  }) => {
    if (selection.bookingType !== "pack" || !selection.autoRenew) return

    try {
      const expectedGrant = {
        kind: "PACK" as const,
        title: selection.offerLabel,
        locationId: classSession.locationId,
        bookingId: input.bookingId,
      }
      let creditGrantId = input.knownCreditGrantId
      if (!creditGrantId) {
        const replayGrants = await db.clientCreditGrant.findMany({
          where: {
            paymentId: input.paymentId,
            studioId: studio.id,
            clientId: client.id,
            kind: expectedGrant.kind,
            title: expectedGrant.title,
            locationId: expectedGrant.locationId,
            status: { in: ["ACTIVE", "USED"] },
            ledger: {
              some: {
                bookingId: expectedGrant.bookingId,
                paymentId: input.paymentId,
                studioId: studio.id,
                clientId: client.id,
              },
            },
          },
          orderBy: [{ grantedAt: "asc" }, { id: "asc" }],
          take: 2,
          select: { id: true },
        })
        if (replayGrants.length !== 1) {
          console.warn(
            `Saved-card pack plan was not synchronized: expected one payment-backed credit grant, found ${replayGrants.length}`
          )
          return
        }
        creditGrantId = replayGrants[0].id
      }

      const syncResult = await syncPaymentBackedClientPlan({
        paymentId: input.paymentId,
        creditGrantId,
        expectedGrant,
        syncPlan: (tx) =>
          upsertClientPackAutoRenewPlan(
            {
              studioId: studio.id,
              clientId: client.id,
              classTypeName: classSession.classType.name,
              teacherName: `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`,
              locationName: classSession.location.name,
              locationId: classSession.locationId,
              creditsPerRenewal: selection.creditsPurchased,
              pricePerCycle: selection.totalPrice,
              currency: selection.currency,
              stripePaymentMethodId: savedCardPaymentMethodId,
              stripeConnectedAccountId: selection.paymentAccountId,
              stripeCustomerId,
              stripeProcessor: selection.stripeProcessor,
              expiresAfterDays: selection.packExpiresAfterDays || undefined,
            },
            { tx }
          ),
      })
      if (syncResult.kind === "SYNCED") {
        await resyncClientBookingPlanAutomationsForClient(studio.id, client.id)
      } else if (syncResult.kind === "SKIPPED") {
        console.warn(`Saved-card pack auto-renew was not activated: ${syncResult.reason}`)
      }
    } catch (planError) {
      // The booking remains confirmed. Plan activation and entitlement linking
      // share one transaction, so a retry can recover a null link safely.
      console.error("Failed to sync mobile pack auto-renew plan:", planError)
    }
  }

  const reservation = await db.$transaction(async (tx) => {
    await lockClassSession(tx, classSession.id)

    const [activeBookingCount, lockedSession] = await Promise.all([
      tx.booking.count({
        where: {
          classSessionId: classSession.id,
          status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] },
        },
      }),
      tx.classSession.findUnique({ where: { id: classSession.id }, select: { capacity: true } }),
    ])

    if (!lockedSession || activeBookingCount >= lockedSession.capacity) {
      return { kind: "FULL" as const }
    }

    const existingBooking = await tx.booking.findFirst({
      where: {
        clientId: client.id,
        classSessionId: classSession.id,
        status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
      },
      select: { id: true },
    })

    if (existingBooking) {
      return { kind: "DUPLICATE" as const }
    }

    const payment = await tx.payment.create({
      data: {
        studioId: studio.id,
        clientId: client.id,
        amount: selection.amountMinor,
        currency: selection.currency,
        status: "PROCESSING",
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
    await syncSavedCardPackPlan({
      paymentId: payment.id,
      bookingId: booking.id,
      knownCreditGrantId: creditGrantId,
    })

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
          await syncSavedCardPackPlan({
            paymentId: recovery.paymentId,
            bookingId: recovery.booking.id,
            knownCreditGrantId: null,
          })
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
    const useCredit = body?.useCredit === true
    const requireProviderCheckout = body?.requireProviderCheckout === true
    const savePaymentMethod = body?.savePaymentMethod === true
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
    const paymentAttemptId =
      typeof body?.paymentAttemptId === "string"
        ? body.paymentAttemptId.trim()
        : ""

    if (body?.useCredit !== undefined && typeof body.useCredit !== "boolean") {
      return NextResponse.json({ error: "useCredit must be a boolean" }, { status: 400 })
    }
    if (
      body?.requireProviderCheckout !== undefined &&
      typeof body.requireProviderCheckout !== "boolean"
    ) {
      return NextResponse.json(
        { error: "requireProviderCheckout must be a boolean" },
        { status: 400 }
      )
    }
    if (
      body?.savePaymentMethod !== undefined &&
      typeof body.savePaymentMethod !== "boolean"
    ) {
      return NextResponse.json(
        { error: "savePaymentMethod must be a boolean" },
        { status: 400 }
      )
    }
    if (
      body?.nativeReturnUrl !== undefined &&
      (!nativeReturnUrl || !MOBILE_NATIVE_RETURN_URL_PATTERN.test(nativeReturnUrl))
    ) {
      return NextResponse.json(
        { error: "nativeReturnUrl is invalid" },
        { status: 400 }
      )
    }
    if (
      savePaymentMethod &&
      !isProviderCustomerSavedMethodConsentRequest(
        body?.customerSavedMethodConsent
      )
    ) {
      return NextResponse.json(
        { error: "Accept the save-payment-method option before continuing" },
        { status: 400 }
      )
    }

    const rawFutureMembershipPlanId = body?.futureMembershipPlanId
    let futureMembershipPlanId: string | null = null
    if (rawFutureMembershipPlanId !== undefined && rawFutureMembershipPlanId !== null) {
      if (typeof rawFutureMembershipPlanId !== "string") {
        return NextResponse.json(
          { error: "futureMembershipPlanId must be a string" },
          { status: 400 }
        )
      }
      futureMembershipPlanId = rawFutureMembershipPlanId.trim()
      if (!MOBILE_FUTURE_MEMBERSHIP_PLAN_ID_PATTERN.test(futureMembershipPlanId)) {
        return NextResponse.json(
          { error: "futureMembershipPlanId is invalid" },
          { status: 400 }
        )
      }
    }

    if (futureMembershipPlanId && !useCredit) {
      return NextResponse.json(
        { error: "futureMembershipPlanId requires useCredit" },
        { status: 400 }
      )
    }

    if (!classSessionId) {
      return NextResponse.json({ error: "classSessionId is required" }, { status: 400 })
    }

    const clientId = decoded.clientId || decoded.sub

    // Terms and waiver: the app has no agreement screen yet, so a customer who still has to agree
    // is sent to the booking page for this class (the app already opens web checkout links).
    const waiverBlock = await waiverBlockForBooking({ studioId: studio.id, clientId })
    if (waiverBlock) {
      const checkoutUrl = new URL(`/${encodeURIComponent(studio.subdomain)}/book`, request.nextUrl.origin)
      checkoutUrl.searchParams.set("source", "mobile")
      checkoutUrl.searchParams.set("classSessionId", classSessionId)
      return NextResponse.json({
        success: false,
        requiresWebCheckout: true,
        checkoutUrl: checkoutUrl.toString(),
        error: waiverBlock.error,
        code: waiverBlock.code,
      })
    }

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
        phone: true,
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
                  in: [...PLACE_HOLDING_BOOKING_STATUSES],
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

    // Events are booked on the web event checkout (their own price only; credits only when the
    // event allows them), which the app already opens for web payments.
    if (classEventSettingsFromConfig(classSession.classType.bookingFlowConfig).isEvent) {
      const checkoutUrl = new URL(`/${encodeURIComponent(studio.subdomain)}/book`, request.nextUrl.origin)
      checkoutUrl.searchParams.set("source", "mobile")
      checkoutUrl.searchParams.set("classSessionId", classSessionId)
      return NextResponse.json({
        success: false,
        requiresWebCheckout: true,
        checkoutUrl: checkoutUrl.toString(),
        message: "Events are booked at their own price on the booking page.",
      })
    }

    if (classSession.startTime < new Date()) {
      return NextResponse.json({ error: "Cannot book a class in the past" }, { status: 400 })
    }

    // A class switched to "new customers only" (off for every class unless a studio turns it on).
    const newCustomersOnlyError = await newCustomersOnlyRuleError(db, {
      studioId: studio.id,
      clientId: client.id,
      classes: [{ classSessionId: classSession.id, classType: classSession.classType }],
    })
    if (newCustomersOnlyError) {
      return NextResponse.json({ error: newCustomersOnlyError, code: CLASS_NEW_CUSTOMERS_ONLY_CODE }, { status: 400 })
    }

    const introEligible = await isClientIntroEligible(db, {
      studioId: studio.id,
      clientId: client.id,
      rule: await loadIntroOfferEligibility(db, studio.id),
    })

    const providerEnvironment = paymentProviderRuntimeEnvironment()
    const configuredGenericRoutes = await db.paymentRoute.findMany({
      where: {
        studioId: studio.id,
        locationId: classSession.locationId,
        locationScopeKey: paymentLocationScopeKey(classSession.locationId),
        purpose: "ON_SESSION",
        environment: providerEnvironment,
      },
      include: PAYMENT_ROUTE_CANDIDATE_INCLUDE,
    })
    const availableGenericRoutes = listAvailablePaymentRoutes(
      configuredGenericRoutes.map(toPaymentRouteCandidate)
    )
    const emergencyBackupRequested =
      isBackupStripeRequestedForStudio(studio)
    const providerLayerConfigured =
      configuredGenericRoutes.length > 0 && !emergencyBackupRequested
    const genericRouteConfigured =
      availableGenericRoutes.length > 0 && !emergencyBackupRequested
    let genericCurrency: string | null = null
    const providerPaymentNotExpected =
      useCredit || classSession.classType.price <= 0
    if (providerLayerConfigured && providerPaymentNotExpected) {
      // Credits and free bookings are internal entitlements, not provider
      // payment methods. A broken or multi-currency processor configuration
      // must not make an already-earned credit or free class unusable.
      genericCurrency = normalizeCurrencyCode(studio.stripeCurrency)
    } else if (genericRouteConfigured) {
      const configuredCurrencies = Array.from(
        new Set(
          availableGenericRoutes.map((route) =>
            normalizeCurrencyCode(route.currency)
          )
        )
      )
      const studioCurrency = normalizeCurrencyCode(studio.stripeCurrency)
      if (configuredCurrencies.includes(studioCurrency)) {
        genericCurrency = studioCurrency
      } else if (configuredCurrencies.length === 1) {
        genericCurrency = configuredCurrencies[0]
      } else {
        return NextResponse.json(
          {
            error:
              "More than one payment currency is configured for this location. The studio must choose a mobile booking currency.",
            code: "PAYMENT_ROUTE_CURRENCY_AMBIGUOUS",
          },
          { status: 409 }
        )
      }
    }

    let bookingSelection: ReturnType<typeof resolveMobileBookingSelection>
    try {
      bookingSelection = resolveMobileBookingSelection({
        studio,
        classSession,
        rawBookingType: useCredit ? "single" : body?.bookingType,
        rawOfferId: body?.offerId,
        rawPackSize: body?.packSize,
        rawAutoRenew: body?.autoRenew,
        genericCurrency,
        skipLegacyPaymentRoute: providerPaymentNotExpected,
        introEligible,
      })
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "This booking option is not available" },
        { status: 400 }
      )
    }

    if (useCredit && bookingSelection.bookingType !== "single") {
      return NextResponse.json(
        { error: "Credits can only be used for a single-class booking" },
        { status: 400 }
      )
    }

    if (futureMembershipPlanId && bookingSelection.amountMinor <= 0) {
      return NextResponse.json(
        { error: "A future membership credit is not required for this class" },
        { status: 400 }
      )
    }

    const availableCredits = await getClientCreditBalance(db, {
      studio,
      studioId: studio.id,
      clientId: client.id,
      locationId: classSession.locationId,
    })
    if (futureMembershipPlanId && availableCredits > 0) {
      return NextResponse.json(
        { error: MOBILE_CURRENT_CREDIT_FIRST_ERROR },
        { status: 400 }
      )
    }
    const futureMembershipPreview =
      bookingSelection.bookingType === "single" &&
      useCredit &&
      futureMembershipPlanId &&
      availableCredits <= 0
        ? await resolveFutureMembershipBookingReservation(db, {
            studio,
            studioId: studio.id,
            clientId: client.id,
            locationId: classSession.locationId,
            classStartTime: classSession.startTime,
          })
        : null

    if (
      futureMembershipPlanId &&
      (!futureMembershipPreview || futureMembershipPreview.planId !== futureMembershipPlanId)
    ) {
      return NextResponse.json(
        { error: MOBILE_FUTURE_MEMBERSHIP_UNAVAILABLE_ERROR },
        { status: 400 }
      )
    }

    const canUseCredit =
      bookingSelection.bookingType === "single" &&
      useCredit &&
      (futureMembershipPlanId
        ? futureMembershipPreview?.planId === futureMembershipPlanId
        : availableCredits > 0)

    if (bookingSelection.amountMinor > 0 && useCredit && !canUseCredit) {
      return NextResponse.json({ error: MOBILE_CREDIT_UNAVAILABLE_ERROR }, { status: 400 })
    }

    if (classSession._count.bookings >= classSession.capacity) {
      return NextResponse.json({ error: "Class is full" }, { status: 409 })
    }

    const existingBooking = await db.booking.findFirst({
      where: {
        clientId,
        classSessionId: classSession.id,
        status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
      },
      select: {
        id: true,
      },
    })

    if (existingBooking) {
      return NextResponse.json({ error: "You are already booked in this class" }, { status: 409 })
    }

    const recurringPaymentRequested =
      bookingSelection.bookingType === "recurring" ||
      bookingSelection.autoRenew
    const nativeRecurringConsentAccepted =
      isProviderRecurringConsentRequest(body?.recurringConsent)

    if (recurringPaymentRequested && savePaymentMethod) {
      return NextResponse.json(
        {
          error:
            "Recurring payment authorisation already includes saving the payment method.",
        },
        { status: 400 }
      )
    }

    // A one-off-only processor sells memberships paid once. The app's
    // future-payments consent would be wrong there, so the web checkout
    // (which says "paid once") takes these purchases.
    const oneOffOnlyProcessor =
      genericRouteConfigured &&
      recurringPaymentRequested &&
      !(await paymentRouteRenewalsConfigured({
        studioId: studio.id,
        locationId: classSession.locationId,
        currency: bookingSelection.currency,
        environment: paymentProviderRuntimeEnvironment(),
      }))

    if (
      !canUseCredit &&
      recurringPaymentRequested &&
      (!nativeRecurringConsentAccepted || oneOffOnlyProcessor)
    ) {
      // Mobile does not collect the versioned recurring-payment consent used
      // by the provider-neutral billing agreement flow. Hand the exact
      // selection to the web checkout before creating any provider state,
      // including when today's amount is zero but future charges are possible.
      // That flow is server-routed, so changing providers never requires a
      // mobile app release and an old client cannot report a false booking.
      const checkoutUrl = buildMobileRecurringWebCheckoutUrl({
        request,
        studioSubdomain: studio.subdomain,
        classSessionId: classSession.id,
        bookingType: bookingSelection.bookingType,
        offerId: bookingSelection.offerId,
        autoRenew: bookingSelection.autoRenew,
      })
      return NextResponse.json({
        success: false,
        requiresWebCheckout: true,
        checkoutUrl,
        message: oneOffOnlyProcessor
          ? "Continue in secure web checkout to pay. This membership is paid once and doesn't renew automatically."
          : "Continue in secure web checkout to review and accept the recurring payment terms.",
      })
    }

    if (bookingSelection.amountMinor > 0 && !canUseCredit) {

      if (
        requireProviderCheckout &&
        !genericRouteConfigured &&
        !emergencyBackupRequested
      ) {
        return NextResponse.json(
          {
            error:
              "The studio's payment route changed. Refresh the schedule before trying again.",
            code: "PROVIDER_PAYMENT_ROUTE_CHANGED",
          },
          { status: 409 }
        )
      }
      if (providerLayerConfigured && !genericRouteConfigured) {
        return NextResponse.json(
          {
            error:
              "This studio's payment account is not currently available for new bookings. No backup merchant account was used.",
            code: "PROVIDER_PAYMENT_ROUTE_UNAVAILABLE",
          },
          { status: 503 }
        )
      }
      if (genericRouteConfigured) {
        if (!MOBILE_PAYMENT_ATTEMPT_ID_PATTERN.test(paymentAttemptId)) {
          return NextResponse.json(
            {
              error: "Refresh this class and try payment again.",
              code: "PAYMENT_ATTEMPT_ID_REQUIRED",
            },
            { status: 400 }
          )
        }
        try {
          const resolvedProviderRoute = resolveStrictPaymentRoute({
            studioId: studio.id,
            locationId: classSession.locationId,
            currency: bookingSelection.currency,
            purpose: "ON_SESSION",
            environment: providerEnvironment,
            routes: configuredGenericRoutes.map(toPaymentRouteCandidate),
          })
          const checkoutPresentation =
            resolveProviderAwareMobileCheckoutPresentation({
              requested: requestedCheckoutPresentation,
              provider: resolvedProviderRoute.provider,
              nativeReturnUrl,
            })
          const providerCheckout = await createMobileProviderCheckout({
            studio,
            client,
            classSession,
            selection: bookingSelection,
            paymentAttemptId,
            savePaymentMethod,
            customerSavedMethodConsentRequest:
              body?.customerSavedMethodConsent,
            recurringConsentRequest: body?.recurringConsent,
            checkoutPresentation,
            nativeReturnUrl,
          })
          if (providerCheckout.kind === "ERROR") {
            return NextResponse.json(
              {
                error: providerCheckout.message,
                code: providerCheckout.code,
              },
              { status: providerCheckout.status }
            )
          }
          return NextResponse.json(
            {
              success: false,
              requiresProviderCheckout: true,
              paymentId: providerCheckout.paymentId,
              checkout: providerCheckout.checkout,
              message: "Complete payment to book this class.",
            },
          )
        } catch (error) {
          const code =
            error && typeof error === "object" && "code" in error
              ? String(error.code)
              : "PROVIDER_CHECKOUT_UNAVAILABLE"
          console.error("Mobile provider checkout unavailable", {
            code,
            studio: studio.subdomain,
            requestedCheckoutPresentation,
          })
          const outcomeUnknown =
            code === "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN"
          // An earlier checkout for this class is still open (for example
          // for a different pack). It is never closed early, because the
          // customer may still be paying it; it closes itself within the hour.
          const earlierCheckoutOpen = code === "PAYMENT_OPERATION_CONFLICT"
          return NextResponse.json(
            {
              error: outcomeUnknown
                ? "The payment provider may have received this checkout. Do not start another payment; reopen this class to check the same attempt."
                : earlierCheckoutOpen
                  ? "You already have a payment open for this class. Finish that one, or choose the same option again to reopen it. A different option can be picked once it closes, within the hour."
                  : "The selected provider cannot open a safe mobile checkout right now. No legacy payment account was used.",
              code,
            },
            { status: outcomeUnknown || earlierCheckoutOpen ? 409 : 503 }
          )
        }
      }

      const paidBooking = await tryBookPaidClassWithSavedCard({
        studio,
        client,
        classSession,
        selection: bookingSelection,
        presentPaymentSheet: true,
        savePaymentMethod,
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
        return NextResponse.json({ error: paidBooking.message }, { status: paidBooking.status })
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

      const [activeBookingCount, lockedSession] = await Promise.all([
        tx.booking.count({
          where: {
            classSessionId: classSession.id,
            status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] },
          },
        }),
        tx.classSession.findUnique({ where: { id: classSession.id }, select: { capacity: true } }),
      ])

      if (!lockedSession || activeBookingCount >= lockedSession.capacity) {
        return { kind: "FULL" as const }
      }

      const concurrentExistingBooking = await tx.booking.findFirst({
        where: {
          clientId,
          classSessionId: classSession.id,
          status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
        },
        select: { id: true },
      })
      if (concurrentExistingBooking) {
        return { kind: "DUPLICATE" as const }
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
        if (futureMembershipPlanId && currentCredits > 0) {
          throw new Error(MOBILE_CURRENT_CREDIT_FIRST_ERROR)
        }
        if (futureMembershipPlanId && currentCredits <= 0) {
          futureMembershipReservation = await resolveFutureMembershipBookingReservation(tx, {
            studio,
            studioId: studio.id,
            clientId,
            locationId: classSession.locationId,
            classStartTime: classSession.startTime,
          })
          if (
            !futureMembershipReservation ||
            futureMembershipReservation.planId !== futureMembershipPlanId
          ) {
            throw new Error(MOBILE_FUTURE_MEMBERSHIP_UNAVAILABLE_ERROR)
          }
        }

        if (!futureMembershipReservation && currentCredits <= 0) {
          return { kind: "NO_CREDIT" as const }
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
          enforceOneClassADay: true,
        })

        if (!creditUpdate.ok) {
          // A one-class-a-day pass (an "unlimited for N days" offer) already pays for that day.
          if (creditUpdate.oneClassADay) throw new OneClassADayError(creditUpdate.oneClassADay)
          throw new Error(MOBILE_CREDIT_UNAVAILABLE_ERROR)
        }
      }

      return { kind: "BOOKED" as const, booking, autoRenewPackPlanId }
    })

    if (bookingDecision.kind === "FULL") {
      return NextResponse.json({ error: "Class is full" }, { status: 409 })
    }

    if (bookingDecision.kind === "DUPLICATE") {
      return NextResponse.json({ error: "You are already booked in this class" }, { status: 409 })
    }

    if (bookingDecision.kind === "NO_CREDIT") {
      return NextResponse.json({ error: MOBILE_CREDIT_UNAVAILABLE_ERROR }, { status: 400 })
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
    if (error instanceof OneClassADayError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 })
    }
    const message = error instanceof Error ? error.message : "Failed to book class"
    if (
      message === "No future membership credits available" ||
      message === "This membership is no longer available for future bookings" ||
      message === "This class is outside the reserved membership period" ||
      message === MOBILE_FUTURE_MEMBERSHIP_UNAVAILABLE_ERROR ||
      message === MOBILE_CURRENT_CREDIT_FIRST_ERROR ||
      message === MOBILE_CREDIT_UNAVAILABLE_ERROR
    ) {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    return NextResponse.json({ error: "Failed to book class" }, { status: 500 })
  }
}
