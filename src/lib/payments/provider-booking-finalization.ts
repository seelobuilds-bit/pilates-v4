import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { sendBookingConfirmationEmail } from "@/lib/email"
import {
  finalizeBookingPaymentSettlement,
  hashProviderBookingMembershipRenewalTerms,
  hashBookingSettlementPlan,
  parseBookingSettlementPlan,
} from "@/lib/booking-payment-settlement"
import { scheduleAutomationJobsForBookingsCreated } from "@/lib/automation-jobs"
import {
  normalizeCurrencyCode,
  toMajorCurrencyAmount,
  toMinorCurrencyAmount,
} from "@/lib/currency-minor-units"
import {
  createVerifiedProviderBillingAgreement,
  recordVerifiedStoredPaymentAuthority,
} from "./provider-recurring-billing-service"
import {
  checkoutRequestIsOnePaidPeriod,
  parsePersistedRecurringConsent,
} from "./provider-recurring-checkout"
import { getPaymentProviderExecutionResolver } from "./provider-platform-runtime"
import {
  markProviderInitialRecurringSetupRequired,
  markProviderRecurringPurchaseOnePaidPeriod,
} from "./provider-initial-recurring-setup"
import type { PaymentProviderName } from "./provider-types"
import { parsePersistedCustomerSavedMethodConsent } from "./provider-customer-saved-method-consent"
import { recordVerifiedCustomerSavedPaymentMethod } from "./provider-customer-saved-method"

export class ProviderBookingFinalizationError extends Error {
  constructor(
    readonly code:
      | "BOOKING_CHECKOUT_NOT_FOUND"
      | "BOOKING_CHECKOUT_NOT_SUCCEEDED"
      | "BOOKING_CHECKOUT_IDENTITY_MISMATCH"
      | "BOOKING_RENEWAL_AGREEMENT_REQUIRED"
      | "BOOKING_RENEWAL_METHOD_REQUIRED"
      | "BOOKING_SETTLEMENT_REVIEW_REQUIRED",
    message: string
  ) {
    super(message)
    this.name = "ProviderBookingFinalizationError"
  }
}

function responseReference(value: unknown, field: string) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const reference = (value as Record<string, unknown>)[field]
  return typeof reference === "string" && reference.trim()
    ? reference.trim()
    : null
}

function recurringConsentFromCheckoutRequest(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const context = (value as Record<string, unknown>).context
  if (!context || typeof context !== "object" || Array.isArray(context)) return null
  return parsePersistedRecurringConsent(
    (context as Record<string, unknown>).recurringConsent
  )
}

export function customerSavedMethodConsentFromCheckoutRequest(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const context = (value as Record<string, unknown>).context
  if (!context || typeof context !== "object" || Array.isArray(context)) return null
  return parsePersistedCustomerSavedMethodConsent(
    (context as Record<string, unknown>).customerSavedMethodConsent
  )
}

export async function verifyAndPersistCustomerSavedMethod(input: {
  operation: {
    id: string
    studioId: string
    credentialVersionId: string | null
    requestMetadata: unknown
    responseMetadata: unknown
    providerAccount: { id: string; provider: PaymentProviderName }
  }
  payment: {
    id: string
    studioId: string
    clientId: string
    locationId: string | null
    providerCustomerRefId: string | null
    providerTransactionId: string | null
  }
}) {
  const consent = customerSavedMethodConsentFromCheckoutRequest(
    input.operation.requestMetadata
  )
  if (!consent) return null
  const externalCustomerId = responseReference(
    input.operation.responseMetadata,
    "customerId"
  )
  const externalPaymentMethodId = responseReference(
    input.operation.responseMetadata,
    "paymentMethodId"
  )
  if (
    !externalCustomerId ||
    !externalPaymentMethodId ||
    !input.payment.providerCustomerRefId ||
    !input.payment.providerTransactionId
  ) {
    throw new Error("The processor did not return a saved payment method")
  }
  let customer = await db.providerCustomer.findFirst({
    where: {
      id: input.payment.providerCustomerRefId,
      providerAccountId: input.operation.providerAccount.id,
      studioId: input.payment.studioId,
      clientId: input.payment.clientId,
      status: "ACTIVE",
    },
  })
  if (!customer) {
    throw new Error("The saved payment customer does not match the checkout")
  }
  const adoptsPayPalGeneratedCustomer =
    customer.externalCustomerId !== externalCustomerId &&
      input.operation.providerAccount.provider === "PAYPAL" &&
      /^current_[a-f0-9]{14}$/.test(customer.externalCustomerId) &&
      !/^current_/.test(externalCustomerId)
  if (
    customer.externalCustomerId !== externalCustomerId &&
    !adoptsPayPalGeneratedCustomer
  ) {
    throw new Error("The saved payment customer does not match the checkout")
  }
  const originalExternalCustomerId = customer.externalCustomerId
  if (adoptsPayPalGeneratedCustomer) {
    const conflicting = await db.providerCustomer.findUnique({
      where: {
        providerAccountId_externalCustomerId: {
          providerAccountId: input.operation.providerAccount.id,
          externalCustomerId,
        },
      },
      select: { id: true },
    })
    if (conflicting && conflicting.id !== customer.id) {
      throw new Error("The PayPal vault customer is already linked elsewhere")
    }
  }
  const execution = await getPaymentProviderExecutionResolver().resolve({
    providerAccountId: input.operation.providerAccount.id,
    credentialVersionId: input.operation.credentialVersionId,
    expectedStudioId: input.payment.studioId,
    locationId: input.payment.locationId,
    purpose: "PINNED_OPERATION",
    requiredCapability: "SAVED_PAYMENT_METHODS",
  })
  if (!execution.adapter.listPaymentMethods) {
    throw new Error("The processor cannot verify saved payment methods")
  }
  const methods = await execution.adapter.listPaymentMethods(
    execution.context,
    externalCustomerId
  )
  const exact = methods.filter(
    (method) =>
      method.providerPaymentMethodId === externalPaymentMethodId &&
      method.providerCustomerId === externalCustomerId &&
      method.status === "ACTIVE" &&
      method.customerInitiatedReusable === true
  )
  if (exact.length !== 1) {
    throw new Error("The processor did not verify one exact customer-reusable card")
  }
  if (adoptsPayPalGeneratedCustomer) {
    const adopted = await db.providerCustomer.updateMany({
      where: {
        id: customer.id,
        providerAccountId: input.operation.providerAccount.id,
        externalCustomerId: originalExternalCustomerId,
        status: "ACTIVE",
      },
      data: { externalCustomerId },
    })
    if (adopted.count !== 1) {
      throw new Error("The PayPal vault customer changed during finalization")
    }
    customer = { ...customer, externalCustomerId }
  }
  return recordVerifiedCustomerSavedPaymentMethod({
    studioId: input.payment.studioId,
    clientId: input.payment.clientId,
    providerAccountId: input.operation.providerAccount.id,
    providerCustomerRefId: input.payment.providerCustomerRefId,
    externalCustomerId,
    paymentId: input.payment.id,
    providerTransactionId: input.payment.providerTransactionId,
    method: exact[0],
    consent,
  })
}

export async function verifyAndPersistRecurringAuthority(input: {
  operation: {
    id: string
    studioId: string
    credentialVersionId: string | null
    requestMetadata: unknown
    responseMetadata: unknown
    providerAccount: {
      id: string
      provider: PaymentProviderName
    }
  }
  payment: {
    id: string
    studioId: string
    clientId: string
    locationId: string | null
    providerCustomerRefId: string | null
    providerTransactionId: string | null
  }
}) {
  const consent = recurringConsentFromCheckoutRequest(
    input.operation.requestMetadata
  )
  const externalCustomerId = responseReference(
    input.operation.responseMetadata,
    "customerId"
  )
  const externalPaymentMethodId = responseReference(
    input.operation.responseMetadata,
    "paymentMethodId"
  )
  const externalMandateId = responseReference(
    input.operation.responseMetadata,
    "mandateId"
  )
  if (
    !consent ||
    !externalCustomerId ||
    !externalPaymentMethodId ||
    !input.payment.providerCustomerRefId ||
    !input.payment.providerTransactionId
  ) {
    throw new ProviderBookingFinalizationError(
      "BOOKING_RENEWAL_METHOD_REQUIRED",
      "The provider did not return complete reusable payment authority"
    )
  }
  const providerCustomer = await db.providerCustomer.findFirst({
    where: {
      id: input.payment.providerCustomerRefId,
      providerAccountId: input.operation.providerAccount.id,
      studioId: input.payment.studioId,
      clientId: input.payment.clientId,
      externalCustomerId,
      status: "ACTIVE",
    },
  })
  if (!providerCustomer) {
    throw new ProviderBookingFinalizationError(
      "BOOKING_RENEWAL_METHOD_REQUIRED",
      "The completed payment customer does not match the pinned provider customer"
    )
  }
  const execution = await getPaymentProviderExecutionResolver().resolve({
    providerAccountId: input.operation.providerAccount.id,
    credentialVersionId: input.operation.credentialVersionId,
    expectedStudioId: input.payment.studioId,
    locationId: input.payment.locationId,
    purpose: "PINNED_OPERATION",
    requiredCapability: "SAVED_PAYMENT_METHODS",
  })
  if (!execution.adapter.listPaymentMethods) {
    throw new ProviderBookingFinalizationError(
      "BOOKING_RENEWAL_METHOD_REQUIRED",
      "The provider cannot verify saved payment methods"
    )
  }
  const methods = await execution.adapter.listPaymentMethods(
    execution.context,
    externalCustomerId
  )
  const exactMethods = methods.filter(
    (method) =>
      method.providerPaymentMethodId === externalPaymentMethodId &&
      method.providerCustomerId === externalCustomerId
  )
  if (
    exactMethods.length !== 1 ||
    exactMethods[0].status !== "ACTIVE" ||
    !exactMethods[0].reusable
  ) {
    throw new ProviderBookingFinalizationError(
      "BOOKING_RENEWAL_METHOD_REQUIRED",
      "The provider did not verify one exact reusable payment method"
    )
  }
  const method = exactMethods[0]
  const mandate = await recordVerifiedStoredPaymentAuthority({
    studioId: input.payment.studioId,
    clientId: input.payment.clientId,
    providerAccountId: input.operation.providerAccount.id,
    externalCustomerId,
    externalPaymentMethodId,
    paymentMethodType: method.type,
    brand: method.brand || null,
    last4: method.last4 || null,
    expiryMonth: method.expiryMonth || null,
    expiryYear: method.expiryYear || null,
    externalMandateId,
    initialPaymentId: input.payment.id,
    initialProviderTransactionId: input.payment.providerTransactionId,
    usage: "RECURRING",
    consent: {
      version: consent.version,
      source: consent.source,
      termsTextHash: consent.termsTextHash,
      termsUrl: consent.termsUrl,
      consentedAt: consent.consentedAt,
    },
    evidence: {
      ...consent.evidence,
      checkoutOperationId: input.operation.id,
      providerCustomerVerified: true,
      providerPaymentMethodVerified: true,
    },
  })
  return {
    consent,
    mandate,
    providerCustomer,
    method,
    externalCustomerId,
    externalPaymentMethodId,
  }
}

function responseReceiptUrl(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const receiptUrl = (value as Record<string, unknown>).receiptUrl
  return typeof receiptUrl === "string" && receiptUrl.startsWith("https://")
    ? receiptUrl
    : null
}

function checkoutReturnUrl(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const clientReturnUrl = (value as Record<string, unknown>).clientReturnUrl
  return typeof clientReturnUrl === "string" && clientReturnUrl.startsWith("https://")
    ? clientReturnUrl
    : null
}

function jsonRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

const PROVIDER_BOOKING_RENEWAL_REVIEW_MESSAGE =
  "Your paid booking and credits are available, but automatic renewal could not be activated. The studio must review the payment method before future charges."
const PROVIDER_BOOKING_RECURRING_SETUP_MESSAGE =
  "Your paid booking and credits are available. Automatic renewal is off until you finish secure payment-method setup in your account."

async function markProviderBookingRenewalActivationReview(input: {
  planId: string
  paymentId: string
  settlementPlanHash: string
  reviewReason: "AUTHORITY_UNAVAILABLE" | "AGREEMENT_ACTIVATION_FAILED"
}) {
  await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} FOR UPDATE`
    )
    const localPlan = await tx.clientBookingPlan.findFirst({
      where: {
        id: input.planId,
        kind: { in: ["MEMBERSHIP", "PACK"] },
        status: "pending_payment",
        autoRenew: false,
        stripeProcessor: "PROVIDER_NEUTRAL",
        source: "provider_neutral_setup",
        metadata: {
          path: ["initialPaymentId"],
          equals: input.paymentId,
        },
      },
      select: { id: true, metadata: true },
    })
    if (!localPlan) return

    const metadata = jsonRecord(localPlan.metadata)
    if (metadata.bookingSettlementPlanHash !== input.settlementPlanHash) return
    const identity = jsonRecord(metadata.providerBookingRenewalIdentity)
    if (identity.intentOwner !== true) return

    await tx.clientBookingPlan.updateMany({
      where: {
        id: localPlan.id,
        status: "pending_payment",
        autoRenew: false,
        source: "provider_neutral_setup",
      },
      data: {
        status: "manual_review",
        autoRenew: false,
        nextChargeAt: null,
        source: "provider_neutral_review",
        billingFailureMessage: PROVIDER_BOOKING_RENEWAL_REVIEW_MESSAGE,
        failedBillingAt: new Date(),
        metadata: {
          ...metadata,
          providerBookingRenewalIdentity: {
            ...identity,
            intentOwner: true,
            activationState: "AUTHORITY_REVIEW_REQUIRED",
            reviewReason: input.reviewReason,
            reviewedAt: new Date().toISOString(),
          },
        },
      },
    })
  })
}

export async function finalizeGenericBookingCheckout(operationId: string) {
  const operation = await db.paymentOperation.findUnique({
    where: { id: operationId },
    include: {
      providerAccount: { select: { id: true, provider: true, studioId: true } },
      payment: true,
      studio: { select: { id: true, name: true, subdomain: true } },
    },
  })
  const payment = operation?.payment
  if (!operation || !payment || operation.type !== "CREATE_PAYMENT") {
    throw new ProviderBookingFinalizationError(
      "BOOKING_CHECKOUT_NOT_FOUND",
      "Booking checkout was not found"
    )
  }
  if (operation.status !== "SUCCEEDED" || payment.status !== "SUCCEEDED") {
    throw new ProviderBookingFinalizationError(
      "BOOKING_CHECKOUT_NOT_SUCCEEDED",
      "Booking payment has not succeeded"
    )
  }
  if (
    payment.studioId !== operation.studioId ||
    payment.studioId !== operation.providerAccount.studioId ||
    payment.provider !== operation.providerAccount.provider ||
    payment.providerAccountId !== operation.providerAccount.id ||
    !payment.providerTransactionId ||
    operation.providerResourceId !== payment.providerTransactionId ||
    operation.amountMinor !== payment.amount ||
    operation.currency?.toLowerCase() !== payment.currency.toLowerCase() ||
    !payment.bookingSettlementPlan ||
    !payment.bookingSettlementPlanHash
  ) {
    throw new ProviderBookingFinalizationError(
      "BOOKING_CHECKOUT_IDENTITY_MISMATCH",
      "Booking payment identity does not match its pinned checkout"
    )
  }

  const plan = parseBookingSettlementPlan(payment.bookingSettlementPlan)
  if (
    hashBookingSettlementPlan(plan) !== payment.bookingSettlementPlanHash ||
    plan.studioId !== payment.studioId ||
    plan.clientId !== payment.clientId ||
    plan.locationId !== payment.locationId ||
    plan.paymentAmountMinor !== payment.amount
  ) {
    throw new ProviderBookingFinalizationError(
      "BOOKING_CHECKOUT_IDENTITY_MISMATCH",
      "Booking settlement plan does not match the pinned payment"
    )
  }
  const settlement = await finalizeBookingPaymentSettlement({
    paymentId: payment.id,
    provider: {
      kind: "GENERIC",
      provider: operation.providerAccount.provider,
      providerAccountId: operation.providerAccount.id,
      transactionId: payment.providerTransactionId,
      chargeId: payment.providerChargeId,
      status: "SUCCEEDED",
      amountMinor: payment.amount,
      amountReceivedMinor: payment.amount,
      currency: payment.currency,
      receiptUrl: responseReceiptUrl(operation.responseMetadata),
      settlementPlanHash: payment.bookingSettlementPlanHash,
      paymentMethodId: responseReference(
        operation.responseMetadata,
        "paymentMethodId"
      ),
      customerId: responseReference(operation.responseMetadata, "customerId"),
      providerCustomerRefId: payment.providerCustomerRefId,
      providerPaymentMethodRefId: payment.providerPaymentMethodRefId,
      storedPaymentMandateId: null,
    },
  })

  // Saving a card is a convenience attached to an already-successful
  // purchase. A provider-side vault delay or wallet payment must never undo
  // the class booking or cause the customer to pay twice.
  await verifyAndPersistCustomerSavedMethod({ operation, payment }).catch(
    (error) => {
      console.error(
        "[BOOKING] Payment succeeded but the customer-present saved method was not recorded:",
        error
      )
    }
  )

  if (
    settlement.kind === "PARTIAL_SETTLEMENT_CONFLICT" ||
    settlement.kind === "PAYMENT_STATE_CONFLICT" ||
    settlement.kind === "ROLLBACK" ||
    settlement.kind === "ROLLBACK_RETRY_REQUIRED"
  ) {
    throw new ProviderBookingFinalizationError(
      "BOOKING_SETTLEMENT_REVIEW_REQUIRED",
      `Booking settlement did not complete (${settlement.kind})`
    )
  }

  if (
    plan.renewal &&
    (settlement.kind === "BOOKED" || settlement.kind === "ALREADY_SETTLED")
  ) {
    if (!settlement.creditGrantId) {
      throw new ProviderBookingFinalizationError(
        "BOOKING_RENEWAL_AGREEMENT_REQUIRED",
        "The recurring checkout has no payment-backed credit grant"
      )
    }
    const linkedGrant = await db.clientCreditGrant.findFirst({
      where: {
        id: settlement.creditGrantId,
        paymentId: payment.id,
        studioId: payment.studioId,
        clientId: payment.clientId,
        clientBookingPlanId: { not: null },
      },
      include: {
        clientBookingPlan: {
          select: {
            id: true,
            kind: true,
            status: true,
            autoRenew: true,
            source: true,
            stripeProcessor: true,
            locationId: true,
            metadata: true,
            pricePerCycle: true,
            currency: true,
            creditsPerRenewal: true,
            creditsPerInterval: true,
            billingInterval: true,
            billingIntervalCount: true,
            currentIntervalStart: true,
            currentIntervalEnd: true,
          },
        },
      },
    })
    const localPlan = linkedGrant?.clientBookingPlan
    const expectedKind =
      plan.renewal.kind === "MEMBERSHIP" ? "MEMBERSHIP" : "PACK"
    const metadata = jsonRecord(localPlan?.metadata)
    const renewalIdentity = jsonRecord(
      metadata.providerBookingRenewalIdentity
    )
    const renewalAmountMinor = toMinorCurrencyAmount(
      plan.renewal.pricePerCycleMajor,
      plan.currency
    )
    const membershipRenewalFingerprint =
      plan.renewal.kind === "MEMBERSHIP"
        ? hashProviderBookingMembershipRenewalTerms({
            ...plan.renewal,
            currency: plan.currency,
          })
        : null
    if (
      !localPlan ||
      localPlan.kind !== expectedKind ||
      localPlan.stripeProcessor !== "PROVIDER_NEUTRAL" ||
      localPlan.locationId !== plan.locationId ||
      metadata.initialPaymentId !== payment.id ||
      metadata.bookingSettlementPlanHash !==
        payment.bookingSettlementPlanHash ||
      metadata.provider !== operation.providerAccount.provider ||
      metadata.providerAccountId !== operation.providerAccount.id ||
      renewalIdentity.version !== 1 ||
      renewalIdentity.planKind !== expectedKind ||
      renewalIdentity.locationId !== plan.locationId ||
      renewalIdentity.currency !== plan.currency ||
      renewalIdentity.renewalAmountMinor !== renewalAmountMinor ||
      renewalIdentity.benefitCredits !== plan.benefit?.creditsPurchased ||
      (membershipRenewalFingerprint &&
        renewalIdentity.renewalFingerprint !==
          membershipRenewalFingerprint) ||
      (localPlan.status === "active" &&
        (localPlan.autoRenew !== true ||
          renewalIdentity.intentOwner !== true))
    ) {
      throw new ProviderBookingFinalizationError(
        "BOOKING_RENEWAL_AGREEMENT_REQUIRED",
        "The recurring booking plan does not exactly match its initial payment"
      )
    }

    // Bought through a one-off-only processor: one paid period, no renewal.
    const onePaidPeriod = checkoutRequestIsOnePaidPeriod(operation.requestMetadata)
    const activationEligible =
      localPlan.status === "pending_payment" &&
      localPlan.autoRenew === false &&
      localPlan.source === "provider_neutral_setup" &&
      renewalIdentity.intentOwner === true
    if (activationEligible && onePaidPeriod) {
      await markProviderRecurringPurchaseOnePaidPeriod({
        studioId: payment.studioId,
        clientId: payment.clientId,
        planId: localPlan.id,
        planKind: expectedKind,
        paymentId: payment.id,
        providerAccountId: operation.providerAccount.id,
        settlementPlanHash: payment.bookingSettlementPlanHash,
        settlementPlanHashKey: "bookingSettlementPlanHash",
        identityKey: "providerBookingRenewalIdentity",
      })
    } else if (activationEligible) {
      const activationTermsMatch =
        localPlan.pricePerCycle !== null &&
        normalizeCurrencyCode(localPlan.currency) === plan.currency &&
        toMinorCurrencyAmount(
          localPlan.pricePerCycle,
          localPlan.currency
        ) === renewalAmountMinor &&
        (plan.renewal.kind === "PACK"
          ? localPlan.creditsPerRenewal === plan.renewal.creditsPerRenewal
          : localPlan.creditsPerInterval ===
              plan.renewal.creditsPerInterval &&
            localPlan.billingInterval === plan.renewal.billingInterval &&
            localPlan.billingIntervalCount ===
              plan.renewal.billingIntervalCount &&
            localPlan.currentIntervalStart?.toISOString() ===
              plan.renewal.currentIntervalStart &&
            localPlan.currentIntervalEnd?.toISOString() ===
              plan.renewal.currentIntervalEnd)
      if (!activationTermsMatch) {
        throw new ProviderBookingFinalizationError(
          "BOOKING_RENEWAL_AGREEMENT_REQUIRED",
          "The pending recurring plan terms changed before activation"
        )
      }
      const currentPeriodStart =
        plan.renewal.kind === "MEMBERSHIP"
          ? new Date(plan.renewal.currentIntervalStart)
          : plan.benefit
            ? new Date(plan.benefit.startsAt)
            : null
      const currentPeriodEnd =
        plan.renewal.kind === "MEMBERSHIP"
          ? new Date(plan.renewal.currentIntervalEnd)
          : plan.benefit?.expiresAt
            ? new Date(plan.benefit.expiresAt)
            : null
      let recurringAuthority: Awaited<
        ReturnType<typeof verifyAndPersistRecurringAuthority>
      > | null = null
      try {
        recurringAuthority = await verifyAndPersistRecurringAuthority({
          operation,
          payment,
        })
      } catch (error) {
        console.error(
          "[BOOKING] Paid booking settled but recurring authority could not be activated:",
          error
        )
        const setupPaused = payment.providerCustomerRefId
          ? await markProviderInitialRecurringSetupRequired({
              studioId: payment.studioId,
              clientId: payment.clientId,
              planId: localPlan.id,
              planKind: expectedKind,
              paymentId: payment.id,
              providerAccountId: operation.providerAccount.id,
              providerCustomerId: payment.providerCustomerRefId,
              settlementPlanHash: payment.bookingSettlementPlanHash,
              settlementPlanHashKey: "bookingSettlementPlanHash",
              identityKey: "providerBookingRenewalIdentity",
              currentPeriodStart,
              currentPeriodEnd,
              reviewMessage: PROVIDER_BOOKING_RECURRING_SETUP_MESSAGE,
            })
              .then(() => true)
              .catch((setupError) => {
                console.error(
                  "[BOOKING] Failed to preserve the separate recurring setup bridge:",
                  setupError
                )
                return false
              })
          : false
        if (!setupPaused) {
          await markProviderBookingRenewalActivationReview({
            planId: localPlan.id,
            paymentId: payment.id,
            settlementPlanHash: payment.bookingSettlementPlanHash,
            reviewReason: "AUTHORITY_UNAVAILABLE",
          }).catch((reviewError) => {
            console.error(
              "[BOOKING] Failed to mark recurring plan for review:",
              reviewError
            )
          })
        }
      }

      if (recurringAuthority) {
        try {
          const agreement = await createVerifiedProviderBillingAgreement({
            studioId: payment.studioId,
            clientId: payment.clientId,
            clientBookingPlanId: localPlan.id,
            providerAccountId: operation.providerAccount.id,
            providerCustomerRefId:
              recurringAuthority.mandate.providerCustomerId,
            providerPaymentMethodRefId:
              recurringAuthority.mandate.providerPaymentMethodId,
            storedPaymentMandateId: recurringAuthority.mandate.id,
            billingMode: "CURRENT_SCHEDULED",
            effectiveFrom:
              currentPeriodStart || recurringAuthority.consent.consentedAt,
            currentPeriodStart,
            currentPeriodEnd,
            metadata: {
              version: 1,
              source: "provider_booking_checkout",
              initialPaymentId: payment.id,
              checkoutOperationId: operation.id,
              bookingSettlementPlanHash: payment.bookingSettlementPlanHash,
              planKind: expectedKind,
            },
          })
          if (agreement.status !== "ACTIVE") {
            throw new Error("Recurring billing agreement did not become active")
          }
        } catch (error) {
          console.error(
            "[BOOKING] Paid booking settled but recurring agreement activation failed:",
            error
          )
          await markProviderBookingRenewalActivationReview({
            planId: localPlan.id,
            paymentId: payment.id,
            settlementPlanHash: payment.bookingSettlementPlanHash,
            reviewReason: "AGREEMENT_ACTIVATION_FAILED",
          }).catch((reviewError) => {
            console.error(
              "[BOOKING] Failed to mark recurring plan for review:",
              reviewError
            )
          })
        }
      }
    }
  }

  if (settlement.kind === "BOOKED") {
    const booking = settlement.booking
    const manageBookingUrl = checkoutReturnUrl(operation.requestMetadata)
    try {
      if (!manageBookingUrl) {
        throw new Error("Provider checkout return URL is unavailable")
      }
      await sendBookingConfirmationEmail({
        studioId: operation.studio.id,
        studioName: operation.studio.name,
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
          timeZone:
            booking.classSession.timezone ||
            booking.classSession.location.timezone ||
            undefined,
          amount: toMajorCurrencyAmount(payment.amount, payment.currency),
          status: booking.status,
        },
        manageBookingUrl,
      })
    } catch (error) {
      console.error("[BOOKING] Provider-neutral confirmation email failed:", error)
    }
    void scheduleAutomationJobsForBookingsCreated(
      settlement.bookings.map((bookedSeat) => bookedSeat.id)
    ).catch((error) => {
      console.error("[BOOKING] Provider-neutral automation scheduling failed:", error)
    })
  }

  return settlement
}
