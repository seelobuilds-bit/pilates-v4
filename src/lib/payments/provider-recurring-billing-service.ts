import { createHash, randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  internalRebillingSafetyConfig,
  readMembershipPauseState,
  releaseUnpaidFutureMembershipReservationBookings,
  resolveInternalRebillingAccess,
  sendMembershipDunningMemberNotification,
  settleSucceededProviderNeutralMembershipRenewal,
  type ProviderNeutralMembershipRenewalSettlementResult,
} from "@/lib/client-booking-plans"
import { toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import {
  MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS,
  MEMBERSHIP_RETRY_WINDOW_HOURS,
  membershipRetryScheduledAt,
  resolveMembershipBillingPeriodEnd,
} from "@/lib/membership-dunning"
import { assertStoredPaymentAuthority } from "./stored-payment-authority"
import {
  assertProviderNeutralRenewalIsDue,
  assertRecurringAgreementShape,
  assertSavedMethodChargeResult,
  assertStoredPaymentConsent,
  planProviderNeutralMembershipFailure,
  providerRenewalStatus,
  recurringAgreementParentAllowsActivation,
  type StoredPaymentConsentEvidence,
} from "./provider-recurring-billing-safety"
import { getPaymentProviderExecutionResolver } from "./provider-platform-runtime"
import { isDefinitiveProviderPaymentFailure } from "./provider-errors"
import {
  providerPaymentMethodWebhookInvalidatesAuthority,
} from "./provider-lifecycle-webhooks"
import { providerPaymentMethodAuthorityLockKey } from "./provider-payment-method-authority-lock"
import { providerAccountRetirementBlocksExecution } from "./provider-account-retirement"
import { resolveSingleProviderBillingAuthority } from "./provider-billing-authority"
import { isProviderPaymentMethodRecoveryPurpose } from "./provider-payment-method-recovery-proof"
import { paymentProviderAccountHasUsableCredential } from "./payment-routing"
import { normalizePaymentCurrency, assertMinorAmount } from "./provider-types"
import { boundedRecurringBillingProviderCallBudget } from "./recurring-billing-provider-call-budget"
import { replacingLinkHoldsRenewalWhere } from "./membership-arrangement-renewal-guard"
import { isBackupStripeRequestedForStudio } from "../stripe-payment-processor"
import {
  clearProviderSettlementRetryRequired,
  markProviderSettlementRetryRequired,
  PROVIDER_SETTLEMENT_RETRY_REQUIRED,
} from "./provider-settlement-retry"

export const PROVIDER_MEMBERSHIP_PRE_OPERATION_LEASE_MS = 2 * 60 * 1000
export const PROVIDER_MEMBERSHIP_WRITE_LEASE_MS = 5 * 60 * 1000

export function providerMembershipPreOperationRecoveryDecision(input: {
  attemptStatus: string
  attemptedAt: Date | null
  paymentId: string | null
  paymentOperationId: string | null
  paymentOperationStatus: string | null
  paymentOperationNextRetryAt?: Date | null
  now: Date
}) {
  if (
    input.attemptStatus !== "PROCESSING" ||
    !input.attemptedAt ||
    input.attemptedAt.getTime() +
      PROVIDER_MEMBERSHIP_PRE_OPERATION_LEASE_MS >
      input.now.getTime()
  ) {
    return "BLOCKED" as const
  }
  if (input.paymentId === null && input.paymentOperationId === null) {
    return "RECLAIM_BEFORE_RESERVATION" as const
  }
  if (!input.paymentId || !input.paymentOperationId) return "BLOCKED" as const
  if (input.paymentOperationStatus === "RESERVED") {
    return "RESUME_RESERVED" as const
  }
  if (
    input.paymentOperationStatus === "RETRYABLE_FAILED" &&
    (!input.paymentOperationNextRetryAt ||
      input.paymentOperationNextRetryAt.getTime() <= input.now.getTime())
  ) {
    return "RESUME_RETRYABLE" as const
  }
  return "BLOCKED" as const
}

async function ownsProviderMembershipWriteLease(
  tx: Prisma.TransactionClient,
  input: {
    operationId: string
    leaseOwner: string
    attemptCount: number
  }
) {
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.operationId} FOR UPDATE`
  )
  const operation = await tx.paymentOperation.findUnique({
    where: { id: input.operationId },
    select: { status: true, leaseOwner: true, attemptCount: true },
  })
  return Boolean(
    operation?.status === "IN_PROGRESS" &&
      operation.leaseOwner === input.leaseOwner &&
      operation.attemptCount === input.attemptCount
  )
}

async function markProviderMembershipReservationCleanupCompleted(input: {
  membershipBillingAttemptId: string
  intervalStart: Date
  intervalEnd: Date
  completedAt: Date
}) {
  await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "MembershipBillingAttempt" WHERE id = ${input.membershipBillingAttemptId} FOR UPDATE`
    )
    const attempt = await tx.membershipBillingAttempt.findUnique({
      where: { id: input.membershipBillingAttemptId },
      select: { metadata: true },
    })
    if (!attempt) return
    await tx.membershipBillingAttempt.update({
      where: { id: input.membershipBillingAttemptId },
      data: {
        metadata: {
          ...jsonRecord(attempt.metadata),
          providerFutureReservationCleanup: {
            version: 1,
            completed: true,
            intervalStart: input.intervalStart.toISOString(),
            intervalEnd: input.intervalEnd.toISOString(),
            completedAt: input.completedAt.toISOString(),
          },
        },
      },
    })
  })
}

type VerifiedStoredAuthorityCommonInput = Readonly<{
  studioId: string
  clientId: string
  providerAccountId: string
  externalCustomerId: string
  externalPaymentMethodId: string
  paymentMethodType: string
  brand?: string | null
  last4?: string | null
  expiryMonth?: number | null
  expiryYear?: number | null
  externalMandateId?: string | null
  usage: "RECURRING" | "UNSCHEDULED"
  consent: StoredPaymentConsentEvidence
  evidence?: Prisma.InputJsonValue
}>

export type VerifiedStoredAuthorityInput = VerifiedStoredAuthorityCommonInput &
  (
    | Readonly<{
        initialPaymentId: string
        initialProviderTransactionId: string
        setupPaymentOperationId?: never
        providerSetupId?: never
      }>
    | Readonly<{
        initialPaymentId?: never
        initialProviderTransactionId?: never
        setupPaymentOperationId: string
        providerSetupId: string
      }>
  )

function safeReference(value: string, field: string) {
  const normalized = value.trim()
  if (!normalized || normalized.length > 255 || /\p{Cc}/u.test(normalized)) {
    throw new Error(`${field} is invalid`)
  }
  return normalized
}

function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null"
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`
  }
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(
        ([key, entry]) =>
          `${JSON.stringify(key)}:${canonicalJson(entry)}`
      )
      .join(",")}}`
  }
  return JSON.stringify(value)
}

function authorityJsonRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function providerMembershipPauseMatchesInterval(input: {
  metadata: Prisma.JsonValue | null | undefined
  intervalStart: Date
  intervalEnd: Date
}) {
  const pause = readMembershipPauseState(input.metadata)
  return Boolean(
    pause &&
      new Date(pause.intervalStart).getTime() ===
        input.intervalStart.getTime() &&
      new Date(pause.intervalEnd).getTime() === input.intervalEnd.getTime()
  )
}

function clearAppliedMembershipPause(
  metadata: Prisma.JsonValue | null | undefined,
  input: { intervalStart: Date; intervalEnd: Date; appliedAt: Date }
) {
  const base = authorityJsonRecord(metadata) || {}
  delete base.membershipPause
  return {
    ...base,
    providerMembershipPauseApplied: {
      version: 1,
      intervalStart: input.intervalStart.toISOString(),
      intervalEnd: input.intervalEnd.toISOString(),
      appliedAt: input.appliedAt.toISOString(),
      providerCallAttempted: false,
    },
  } satisfies Prisma.InputJsonObject
}

export async function recordVerifiedStoredPaymentAuthority(
  input: VerifiedStoredAuthorityInput
) {
  const consent = assertStoredPaymentConsent(input.consent)
  const externalCustomerId = safeReference(input.externalCustomerId, "Provider customer")
  const externalPaymentMethodId = safeReference(
    input.externalPaymentMethodId,
    "Provider payment method"
  )
  const usesSetupProof = typeof input.setupPaymentOperationId === "string"
  const initialProviderTransactionId = usesSetupProof
    ? null
    : safeReference(
        input.initialProviderTransactionId as string,
        "Initial provider transaction"
      )
  const setupPaymentOperationId = usesSetupProof
    ? safeReference(input.setupPaymentOperationId, "Setup payment operation")
    : null
  const providerSetupId = usesSetupProof
    ? safeReference(input.providerSetupId as string, "Provider setup")
    : null
  const paymentMethodType = input.paymentMethodType.trim() || "CARD"
  const externalMandateId = input.externalMandateId || null
  const termsUrl = consent.termsUrl || null
  const evidenceFingerprint = canonicalJson(input.evidence)

  return db.$transaction(async (tx) => {
    const now = new Date()
    const authorityLockKey = providerPaymentMethodAuthorityLockKey({
      providerAccountId: input.providerAccountId,
      externalPaymentMethodId,
    })
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${authorityLockKey}, 0))::text AS "lockAcquired"`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentProviderAccount" WHERE id = ${input.providerAccountId} FOR UPDATE`
    )
    const account = await tx.paymentProviderAccount.findFirst({
      where: {
        id: input.providerAccountId,
        studioId: input.studioId,
        ownership: "STUDIO_OWNED",
        connectionType: { not: "LEGACY_CONNECT" },
        status: "ACTIVE",
        acceptsNewPayments: true,
        disabledAt: null,
      },
      select: {
        id: true,
        provider: true,
        externalMerchantAccountId: true,
        credentialVersions: {
          where: {
            status: "ACTIVE",
            validFrom: { lte: now },
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          orderBy: { version: "desc" },
          select: {
            id: true,
            authScheme: true,
            status: true,
            validFrom: true,
            expiresAt: true,
            revokedAt: true,
          },
        },
        capabilities: {
          where: {
            capability: {
              in: ["SAVED_PAYMENT_METHODS", "OFF_SESSION_PAYMENTS"],
            },
            status: "AVAILABLE",
          },
          select: { capability: true },
        },
      },
    })
    if (
      !account ||
      !paymentProviderAccountHasUsableCredential(account, now) ||
      !new Set(account.capabilities.map((entry) => entry.capability)).has(
        "SAVED_PAYMENT_METHODS"
      ) ||
      !new Set(account.capabilities.map((entry) => entry.capability)).has(
        "OFF_SESSION_PAYMENTS"
      )
    ) {
      throw new Error(
        "Active studio-owned provider authority context was not found"
      )
    }

    const priorMethodEvents = await tx.providerWebhookEvent.findMany({
      where: {
        providerAccountId: input.providerAccountId,
        AND: [
          {
            payload: {
              path: ["_current", "resourceType"],
              equals: "PAYMENT_METHOD",
            },
          },
          {
            payload: {
              path: ["_current", "resourceId"],
              equals: externalPaymentMethodId,
            },
          },
        ],
      },
      select: { payload: true, eventType: true },
    })
    if (
      priorMethodEvents.some((event) =>
        providerPaymentMethodWebhookInvalidatesAuthority({
          payload: event.payload,
          eventType: event.eventType,
          externalPaymentMethodId,
        })
      )
    ) {
      throw new Error("PROVIDER_PAYMENT_METHOD_AUTHORITY_INVALIDATED")
    }

    let payment: {
      id: string
      status: string
      providerCustomerRefId: string | null
      providerPaymentMethodRefId: string | null
      paymentOperations: Array<{ id: string }>
    } | null = null
    if (usesSetupProof) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${setupPaymentOperationId as string} FOR UPDATE`
      )
      const setupOperation = await tx.paymentOperation.findFirst({
        where: {
          id: setupPaymentOperationId as string,
          studioId: input.studioId,
          providerAccountId: input.providerAccountId,
          type: "SETUP_PAYMENT_METHOD",
          status: "SUCCEEDED",
          providerResourceId: providerSetupId,
          credentialVersionId: {
            in: account.credentialVersions.map((credential) => credential.id),
          },
        },
        select: {
          requestMetadata: true,
          responseMetadata: true,
        },
      })
      const requestMetadata = authorityJsonRecord(setupOperation?.requestMetadata)
      const responseMetadata = authorityJsonRecord(setupOperation?.responseMetadata)
      if (
        !setupOperation ||
        !isProviderPaymentMethodRecoveryPurpose(requestMetadata?.purpose) ||
        requestMetadata.studioId !== input.studioId ||
        requestMetadata.clientId !== input.clientId ||
        requestMetadata.providerAccountId !== input.providerAccountId ||
        requestMetadata.externalCustomerId !== externalCustomerId ||
        requestMetadata.usage !== input.usage ||
        requestMetadata.consentVersion !== consent.version ||
        requestMetadata.consentTextHash !== consent.termsTextHash ||
        requestMetadata.consentSource !== consent.source ||
        requestMetadata.consentedAt !== consent.consentedAt.toISOString() ||
        (requestMetadata.termsUrl || null) !== termsUrl ||
        responseMetadata?.canonicalReadVerified !== true ||
        responseMetadata.provider !== account.provider ||
        responseMetadata.accountScopeId !== account.externalMerchantAccountId ||
        responseMetadata.providerSetupId !== providerSetupId ||
        responseMetadata.providerCustomerId !== externalCustomerId ||
        responseMetadata.providerPaymentMethodId !== externalPaymentMethodId ||
        responseMetadata.usage !== input.usage ||
        responseMetadata.methodStatus !== "ACTIVE" ||
        responseMetadata.methodReusable !== true ||
        responseMetadata.consentVersion !== consent.version ||
        responseMetadata.consentTextHash !== consent.termsTextHash
      ) {
        throw new Error(
          "A canonically retrieved provider setup with exact recurring consent is required"
        )
      }
    } else {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${input.initialPaymentId as string} FOR UPDATE`
      )
      payment = await tx.payment.findFirst({
        where: {
          id: input.initialPaymentId as string,
          studioId: input.studioId,
          clientId: input.clientId,
          providerAccountId: input.providerAccountId,
          providerTransactionId: initialProviderTransactionId as string,
          status: "SUCCEEDED",
          refunds: {
            none: { status: { notIn: ["FAILED", "CANCELED"] } },
          },
        },
        select: {
          id: true,
          status: true,
          providerCustomerRefId: true,
          providerPaymentMethodRefId: true,
          paymentOperations: {
            where: {
              providerAccountId: input.providerAccountId,
              studioId: input.studioId,
              type: "CREATE_PAYMENT",
              status: "SUCCEEDED",
              providerResourceId: initialProviderTransactionId as string,
              credentialVersionId: { not: null },
              credentialVersion: {
                is: { providerAccountId: input.providerAccountId },
              },
            },
            take: 1,
            select: { id: true },
          },
        },
      })
      if (!payment || payment.paymentOperations.length !== 1) {
        throw new Error("A verified customer-initiated payment is required before saving a method")
      }
    }

    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderCustomer" WHERE "providerAccountId" = ${input.providerAccountId} AND "clientId" = ${input.clientId} FOR UPDATE`
    )
    const existingCustomer = await tx.providerCustomer.findUnique({
      where: {
        providerAccountId_clientId: {
          providerAccountId: input.providerAccountId,
          clientId: input.clientId,
        },
      },
    })
    if (
      existingCustomer &&
      (existingCustomer.studioId !== input.studioId ||
        existingCustomer.externalCustomerId !== externalCustomerId ||
        existingCustomer.status !== "ACTIVE")
    ) {
      throw new Error(
        "Existing provider customer is not an exact active identity"
      )
    }
    const customer =
      existingCustomer ||
      (await tx.providerCustomer.create({
        data: {
          providerAccountId: input.providerAccountId,
          studioId: input.studioId,
          clientId: input.clientId,
          externalCustomerId,
          status: "ACTIVE",
        },
      }))
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderPaymentMethod" WHERE "providerAccountId" = ${input.providerAccountId} AND "externalPaymentMethodId" = ${externalPaymentMethodId} FOR UPDATE`
    )
    const existingMethod = await tx.providerPaymentMethod.findUnique({
      where: {
        providerAccountId_externalPaymentMethodId: {
          providerAccountId: input.providerAccountId,
          externalPaymentMethodId,
        },
      },
    })
    if (
      existingMethod &&
      (existingMethod.studioId !== input.studioId ||
        existingMethod.clientId !== input.clientId ||
        existingMethod.providerCustomerId !== customer.id ||
        existingMethod.status !== "ACTIVE" ||
        !existingMethod.reusable ||
        existingMethod.revokedAt !== null ||
        existingMethod.deletedAt !== null ||
        existingMethod.type !== paymentMethodType)
    ) {
      throw new Error(
        "Existing provider payment method is not exact active authority"
      )
    }
    const method =
      existingMethod ||
      (await tx.providerPaymentMethod.create({
        data: {
          providerAccountId: input.providerAccountId,
          providerCustomerId: customer.id,
          studioId: input.studioId,
          clientId: input.clientId,
          externalPaymentMethodId,
          status: "ACTIVE",
          reusable: true,
          type: paymentMethodType,
          brand: input.brand || null,
          last4: input.last4 || null,
          expiryMonth: input.expiryMonth || null,
          expiryYear: input.expiryYear || null,
          createdFromPaymentId: payment?.id || null,
        },
      }))
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "StoredPaymentMandate" WHERE "providerAccountId" = ${input.providerAccountId} AND "providerPaymentMethodId" = ${method.id} AND usage = CAST(${input.usage} AS "StoredPaymentMandateUsage") AND "consentVersion" = ${consent.version} FOR UPDATE`
    )
    const existingMandate = await tx.storedPaymentMandate.findUnique({
      where: {
        providerAccountId_providerPaymentMethodId_usage_consentVersion: {
          providerAccountId: input.providerAccountId,
          providerPaymentMethodId: method.id,
          usage: input.usage,
          consentVersion: consent.version,
        },
      },
    })
    // The same card already holds a standing permission from an earlier
    // purchase (a returning member buying again). One permission per card is
    // all the payment company keeps, so the new purchase reuses it as long as
    // it is still live and on the same terms. Until Dec 2026 this was refused,
    // which silently left re-bought memberships unable to renew. A replay of
    // the same purchase must still match exactly, and a withdrawn, replaced or
    // expired permission is never brought back.
    const existingMandateFromOtherOrigin =
      existingMandate &&
      (usesSetupProof
        ? existingMandate.setupPaymentOperationId !== setupPaymentOperationId
        : existingMandate.initialPaymentId !== (payment?.id || null))
    if (
      existingMandate &&
      existingMandateFromOtherOrigin &&
      storedPaymentMandateIsReusableStandingAuthority(existingMandate, {
        studioId: input.studioId,
        clientId: input.clientId,
        providerCustomerId: customer.id,
        termsTextHash: consent.termsTextHash,
        externalMandateId,
        now,
      })
    ) {
      await pinInitialPaymentToVerifiedMethod(tx, {
        payment,
        providerAccountId: input.providerAccountId,
        customerId: customer.id,
        methodId: method.id,
      })
      return existingMandate
    }
    if (
      existingMandate &&
      (existingMandate.studioId !== input.studioId ||
        existingMandate.clientId !== input.clientId ||
        existingMandate.providerCustomerId !== customer.id ||
        existingMandate.initialPaymentId !== (payment?.id || null) ||
        existingMandate.setupPaymentOperationId !== setupPaymentOperationId ||
        existingMandate.initialProviderTransactionId !== initialProviderTransactionId ||
        existingMandate.termsTextHash !== consent.termsTextHash ||
        existingMandate.status !== "ACTIVE" ||
        existingMandate.revokedAt !== null ||
        existingMandate.supersededById !== null ||
        Boolean(existingMandate.expiresAt && existingMandate.expiresAt <= now) ||
        (existingMandate.externalMandateId || null) !== externalMandateId ||
        existingMandate.consentSource !== consent.source ||
        (existingMandate.termsUrl || null) !== termsUrl ||
        existingMandate.consentedAt?.getTime() !== consent.consentedAt.getTime() ||
        canonicalJson(existingMandate.evidence) !== evidenceFingerprint)
    ) {
      throw new Error(
        "Existing stored payment consent is not exact active authority"
      )
    }
    const mandate =
      existingMandate ||
      (await tx.storedPaymentMandate.create({
        data: {
          providerAccountId: input.providerAccountId,
          providerCustomerId: customer.id,
          providerPaymentMethodId: method.id,
          studioId: input.studioId,
          clientId: input.clientId,
          externalMandateId,
          usage: input.usage,
          status: "ACTIVE",
          initialPaymentId: payment?.id || null,
          setupPaymentOperationId,
          initialProviderTransactionId,
          consentVersion: consent.version,
          consentSource: consent.source,
          termsUrl,
          termsTextHash: consent.termsTextHash,
          consentedAt: consent.consentedAt,
          evidence: input.evidence,
        },
      }))
    await pinInitialPaymentToVerifiedMethod(tx, {
      payment,
      providerAccountId: input.providerAccountId,
      customerId: customer.id,
      methodId: method.id,
    })
    return mandate
  })
}

/**
 * Pure: whether a card's existing permission can stand behind a new purchase
 * made with the same card. Only a live permission on the same terms counts.
 */
export function storedPaymentMandateIsReusableStandingAuthority(
  mandate: {
    studioId: string
    clientId: string
    providerCustomerId: string
    termsTextHash: string
    status: string
    revokedAt: Date | null
    supersededById: string | null
    expiresAt: Date | null
    externalMandateId: string | null
  },
  expected: {
    studioId: string
    clientId: string
    providerCustomerId: string
    termsTextHash: string
    externalMandateId: string | null
    now: Date
  }
) {
  return (
    mandate.studioId === expected.studioId &&
    mandate.clientId === expected.clientId &&
    mandate.providerCustomerId === expected.providerCustomerId &&
    mandate.termsTextHash === expected.termsTextHash &&
    mandate.status === "ACTIVE" &&
    mandate.revokedAt === null &&
    mandate.supersededById === null &&
    !(mandate.expiresAt && mandate.expiresAt <= expected.now) &&
    (mandate.externalMandateId || null) === (expected.externalMandateId || null)
  )
}

async function pinInitialPaymentToVerifiedMethod(
  tx: Prisma.TransactionClient,
  input: {
    payment: {
      id: string
      providerCustomerRefId: string | null
      providerPaymentMethodRefId: string | null
    } | null
    providerAccountId: string
    customerId: string
    methodId: string
  }
) {
  const { payment } = input
  if (!payment) return
  if (
    (payment.providerCustomerRefId &&
      payment.providerCustomerRefId !== input.customerId) ||
    (payment.providerPaymentMethodRefId &&
      payment.providerPaymentMethodRefId !== input.methodId)
  ) {
    throw new Error("Initial payment provider customer or method identity changed")
  }
  const pinnedPayment = await tx.payment.updateMany({
    where: {
      id: payment.id,
      providerAccountId: input.providerAccountId,
      OR: [
        { providerCustomerRefId: null },
        { providerCustomerRefId: input.customerId },
      ],
      AND: [
        {
          OR: [
            { providerPaymentMethodRefId: null },
            { providerPaymentMethodRefId: input.methodId },
          ],
        },
      ],
    },
    data: {
      providerCustomerRefId: input.customerId,
      providerPaymentMethodRefId: input.methodId,
    },
  })
  if (pinnedPayment.count !== 1) {
    throw new Error("Initial payment could not be pinned to the verified provider method")
  }
}

type VerifiedProviderBillingAgreementParent =
  | Readonly<{
      clientBookingPlanId: string
      vaultSubscriberId?: never
    }>
  | Readonly<{
      clientBookingPlanId?: never
      vaultSubscriberId: string
    }>

export type VerifiedProviderBillingAgreementInput = Readonly<{
  studioId: string
  clientId: string
  providerAccountId: string
  providerCustomerRefId: string
  providerPaymentMethodRefId: string
  storedPaymentMandateId: string
  billingMode: "CURRENT_SCHEDULED" | "PROVIDER_MANAGED"
  externalSubscriptionId?: string | null
  effectiveFrom: Date
  currentPeriodStart?: Date | null
  currentPeriodEnd?: Date | null
  metadata?: Prisma.InputJsonValue
}> &
  VerifiedProviderBillingAgreementParent

export async function createVerifiedProviderBillingAgreement(
  input: VerifiedProviderBillingAgreementInput
) {
  const clientBookingPlanId =
    typeof input.clientBookingPlanId === "string"
      ? input.clientBookingPlanId.trim()
      : null
  const vaultSubscriberId =
    typeof input.vaultSubscriberId === "string"
      ? input.vaultSubscriberId.trim()
      : null
  if (
    Number(Boolean(clientBookingPlanId)) + Number(Boolean(vaultSubscriberId)) !==
    1
  ) {
    throw new Error(
      "A recurring billing agreement must have exactly one supported parent"
    )
  }
  assertRecurringAgreementShape({
    ...input,
    externalSubscriptionId: input.externalSubscriptionId || null,
  })
  return db.$transaction(async (tx) => {
    const account = await tx.paymentProviderAccount.findFirst({
      where: {
        id: input.providerAccountId,
        studioId: input.studioId,
        ownership: "STUDIO_OWNED",
        status: "ACTIVE",
      },
      include: { capabilities: { select: { capability: true, status: true } } },
    })
    if (!account) throw new Error("Active studio-owned provider account was not found")
    const requiredCapability =
      input.billingMode === "PROVIDER_MANAGED"
        ? "PROVIDER_SUBSCRIPTIONS"
        : "OFF_SESSION_PAYMENTS"
    if (
      !account.capabilities.some(
        (capability) =>
          capability.capability === requiredCapability && capability.status === "AVAILABLE"
      )
    ) {
      throw new Error("Provider account has not verified the required recurring capability")
    }
    const mandateIdentity = await tx.storedPaymentMandate.findFirst({
      where: {
        id: input.storedPaymentMandateId,
        studioId: input.studioId,
        clientId: input.clientId,
        providerAccountId: input.providerAccountId,
        providerCustomerId: input.providerCustomerRefId,
        providerPaymentMethodId: input.providerPaymentMethodRefId,
        usage: "RECURRING",
        status: "ACTIVE",
        consentedAt: { not: null },
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: {
        initialPaymentId: true,
        setupPaymentOperationId: true,
      },
    })
    if (!mandateIdentity) {
      throw new Error("Active recurring payment authority was not found")
    }
    if (
      Boolean(mandateIdentity.initialPaymentId) ===
      Boolean(mandateIdentity.setupPaymentOperationId)
    ) {
      throw new Error("Recurring payment authority origin is ambiguous")
    }
    // Lock the immutable authority origin before its agreement parent, then
    // re-read every identity field below. Existing checkout authority keeps
    // the established Payment-first lock order.
    if (mandateIdentity.initialPaymentId) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${mandateIdentity.initialPaymentId} FOR UPDATE`
      )
    } else {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${mandateIdentity.setupPaymentOperationId as string} FOR UPDATE`
      )
    }
    if (clientBookingPlanId) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${clientBookingPlanId} FOR UPDATE`
      )
      const plan = await tx.clientBookingPlan.findFirst({
        where: {
          id: clientBookingPlanId,
          studioId: input.studioId,
          clientId: input.clientId,
          kind: { in: ["MEMBERSHIP", "PACK"] },
        },
        select: {
          id: true,
          status: true,
          autoRenew: true,
          source: true,
          stripeProcessor: true,
          stripeSubscriptionId: true,
          stripeConnectedAccountId: true,
          cancelledAt: true,
          metadata: true,
        },
      })
      if (!plan) throw new Error("Recurring booking plan was not found")
      const metadata = jsonRecord(plan.metadata)
      const possibleIntents = [
        jsonRecord(metadata.providerBookingRenewalIdentity),
        jsonRecord(metadata.providerCreditRenewalIdentity),
      ]
      const ownedIntents = possibleIntents.filter(
        (intent) => intent.intentOwner === true
      )
      if (
        !recurringAgreementParentAllowsActivation({
          kind: "CLIENT_BOOKING_PLAN",
          status: plan.status,
          autoRenew: plan.autoRenew,
          source: plan.source,
          stripeProcessor: plan.stripeProcessor,
          stripeSubscriptionId: plan.stripeSubscriptionId,
          stripeConnectedAccountId: plan.stripeConnectedAccountId,
          canceledAt: plan.cancelledAt,
          activationIntentOwned: ownedIntents.length === 1,
          intendedProviderAccountId:
            typeof metadata.providerAccountId === "string"
              ? metadata.providerAccountId
              : null,
          expectedProviderAccountId: input.providerAccountId,
        })
      ) {
        throw new Error(
          "Recurring booking plan no longer permits billing agreement activation"
        )
      }
    } else {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "VaultSubscriber" WHERE id = ${vaultSubscriberId as string} FOR UPDATE`
      )
      const subscriber = await tx.vaultSubscriber.findFirst({
        where: {
          id: vaultSubscriberId as string,
          clientId: input.clientId,
          teacherId: null,
          userId: null,
          plan: { studioId: input.studioId },
        },
        select: {
          id: true,
          status: true,
          stripeProcessor: true,
          stripeConnectedAccountId: true,
          cancelledAt: true,
          currentPeriodEnd: true,
        },
      })
      if (!subscriber) {
        throw new Error("Recurring Vault subscriber was not found")
      }
      if (
        !recurringAgreementParentAllowsActivation({
          kind: "VAULT_SUBSCRIBER",
          status: subscriber.status,
          stripeProcessor: subscriber.stripeProcessor,
          stripeConnectedAccountId: subscriber.stripeConnectedAccountId,
          canceledAt: subscriber.cancelledAt,
          currentPeriodEnd: subscriber.currentPeriodEnd,
          expectedProviderAccountId: input.providerAccountId,
          now: new Date(),
        })
      ) {
        throw new Error(
          "Recurring Vault subscriber no longer permits billing agreement activation"
        )
      }
    }
    const mandate = await tx.storedPaymentMandate.findFirst({
      where: {
        id: input.storedPaymentMandateId,
        studioId: input.studioId,
        clientId: input.clientId,
        providerAccountId: input.providerAccountId,
        providerCustomerId: input.providerCustomerRefId,
        providerPaymentMethodId: input.providerPaymentMethodRefId,
        usage: "RECURRING",
        status: "ACTIVE",
        consentedAt: { not: null },
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      include: {
        initialPayment: {
          select: {
            id: true,
            status: true,
            refunds: { select: { status: true } },
          },
        },
        setupPaymentOperation: {
          select: {
            id: true,
            type: true,
            status: true,
            studioId: true,
            providerAccountId: true,
            providerResourceId: true,
            requestMetadata: true,
            responseMetadata: true,
            credentialVersion: {
              select: { providerAccountId: true },
            },
          },
        },
        providerCustomer: { select: { externalCustomerId: true } },
        providerPaymentMethod: {
          select: {
            status: true,
            reusable: true,
            externalPaymentMethodId: true,
          },
        },
      },
    })
    if (
      !mandate ||
      (Boolean(mandate.initialPaymentId) &&
        (mandate.initialPayment?.status !== "SUCCEEDED" ||
          mandate.initialPayment.refunds.some(
            (refund) =>
              refund.status !== "FAILED" && refund.status !== "CANCELED"
          ))) ||
      mandate.providerPaymentMethod.status !== "ACTIVE" ||
      !mandate.providerPaymentMethod.reusable
    ) {
      throw new Error("Active recurring payment authority was not found")
    }
    assertStoredPaymentAuthority({
      authority: {
        provider: account.provider,
        providerAccountId: account.id,
        providerAccountScopeId: account.externalMerchantAccountId,
        studioId: input.studioId,
        clientId: input.clientId,
        providerCustomerRefId: input.providerCustomerRefId,
        externalProviderCustomerId:
          mandate.providerCustomer.externalCustomerId,
        providerPaymentMethodRefId: input.providerPaymentMethodRefId,
        externalProviderPaymentMethodId:
          mandate.providerPaymentMethod.externalPaymentMethodId,
        mandateId: mandate.id,
        mandateStatus: mandate.status,
        mandateUsage: mandate.usage,
        consentVersion: mandate.consentVersion,
        termsTextHash: mandate.termsTextHash,
        consentedAt: mandate.consentedAt,
        expiresAt: mandate.expiresAt,
        initialPaymentId: mandate.initialPaymentId,
        initialPaymentStatus: mandate.initialPayment?.status || null,
        initialProviderTransactionId:
          mandate.initialProviderTransactionId,
        setupPaymentOperationId: mandate.setupPaymentOperationId,
        setupOperation: mandate.setupPaymentOperation
          ? {
              id: mandate.setupPaymentOperation.id,
              type: mandate.setupPaymentOperation.type,
              status: mandate.setupPaymentOperation.status,
              studioId: mandate.setupPaymentOperation.studioId,
              providerAccountId:
                mandate.setupPaymentOperation.providerAccountId,
              providerResourceId:
                mandate.setupPaymentOperation.providerResourceId,
              credentialProviderAccountId:
                mandate.setupPaymentOperation.credentialVersion
                  ?.providerAccountId || null,
              requestMetadata: mandate.setupPaymentOperation.requestMetadata,
              responseMetadata: mandate.setupPaymentOperation.responseMetadata,
            }
          : null,
        paymentMethodStatus: mandate.providerPaymentMethod.status,
        paymentMethodReusable: mandate.providerPaymentMethod.reusable,
      },
      expectedProvider: account.provider,
      expectedProviderAccountId: account.id,
      expectedClientId: input.clientId,
      requiredUsage: "RECURRING",
    })
    const parentWhere = clientBookingPlanId
      ? { clientBookingPlanId }
      : { vaultSubscriberId: vaultSubscriberId as string }
    const existing = await tx.providerBillingAgreement.findFirst({
      where: parentWhere,
      orderBy: { version: "desc" },
    })
    const sameDate = (left: Date | null, right: Date | null | undefined) =>
      (left?.getTime() || null) === (right?.getTime() || null)
    if (existing) {
      const exactReplay =
        existing.providerAccountId === input.providerAccountId &&
        existing.providerCustomerId === input.providerCustomerRefId &&
        existing.providerPaymentMethodId === input.providerPaymentMethodRefId &&
        existing.storedPaymentMandateId === input.storedPaymentMandateId &&
        existing.billingMode === input.billingMode &&
        existing.externalSubscriptionId === (input.externalSubscriptionId || null) &&
        sameDate(existing.effectiveFrom, input.effectiveFrom) &&
        sameDate(existing.currentPeriodStart, input.currentPeriodStart) &&
        sameDate(existing.currentPeriodEnd, input.currentPeriodEnd)
      if (!exactReplay) {
        throw new Error("Recurring plan already has a different billing agreement")
      }
      // A browser return or webhook replay must never revive an agreement the
      // client later paused, cancelled, superseded, or broke during a switch.
      if (existing.status !== "ACTIVE" && existing.status !== "PENDING") {
        return existing
      }
      const active = existing.status === "ACTIVE"
        ? existing
        : await tx.providerBillingAgreement.update({
            where: { id: existing.id },
            data: { status: "ACTIVE" },
          })
      const activated = clientBookingPlanId
        ? await tx.clientBookingPlan.updateMany({
            where: {
              id: clientBookingPlanId,
              status: { in: ["pending_payment", "active"] },
            },
            data: {
              status: "active",
              autoRenew: true,
              source: "provider_neutral",
              stripeSubscriptionId: null,
              stripePaymentMethodId: null,
              stripeConnectedAccountId: null,
              stripeCustomerId: null,
              stripeProcessor: "PROVIDER_NEUTRAL",
              billingFailureMessage: null,
              failedBillingAt: null,
              cancelledAt: null,
            },
          })
        : await tx.vaultSubscriber.updateMany({
            where: {
              id: vaultSubscriberId as string,
              clientId: input.clientId,
              status: { in: ["pending_payment", "active"] },
            },
            data: {
              status: "active",
              stripeProcessor: "PROVIDER_NEUTRAL",
              cancelledAt: null,
            },
          })
      if (activated.count !== 1) {
        throw new Error("Recurring agreement parent changed before activation")
      }
      return active
    }
    const latest = await tx.providerBillingAgreement.findFirst({
      where: parentWhere,
      orderBy: { version: "desc" },
      select: { version: true },
    })
    const agreement = await tx.providerBillingAgreement.create({
      data: {
        studioId: input.studioId,
        clientBookingPlanId,
        vaultSubscriberId,
        providerAccountId: input.providerAccountId,
        providerCustomerId: input.providerCustomerRefId,
        providerPaymentMethodId: input.providerPaymentMethodRefId,
        storedPaymentMandateId: input.storedPaymentMandateId,
        version: (latest?.version || 0) + 1,
        billingMode: input.billingMode,
        externalSubscriptionId: input.externalSubscriptionId || null,
        status: "ACTIVE",
        effectiveFrom: input.effectiveFrom,
        currentPeriodStart: input.currentPeriodStart || null,
        currentPeriodEnd: input.currentPeriodEnd || null,
        metadata: input.metadata,
      },
    })
    const activated = clientBookingPlanId
      ? await tx.clientBookingPlan.updateMany({
          where: {
            id: clientBookingPlanId,
            status: { in: ["pending_payment", "active"] },
          },
          data: {
            status: "active",
            autoRenew: true,
            source: "provider_neutral",
            stripeSubscriptionId: null,
            stripePaymentMethodId: null,
            stripeConnectedAccountId: null,
            stripeCustomerId: null,
            stripeProcessor: "PROVIDER_NEUTRAL",
            billingFailureMessage: null,
            failedBillingAt: null,
            cancelledAt: null,
          },
        })
      : await tx.vaultSubscriber.updateMany({
          where: {
            id: vaultSubscriberId as string,
            clientId: input.clientId,
            status: { in: ["pending_payment", "active"] },
          },
          data: {
            status: "active",
            stripeProcessor: "PROVIDER_NEUTRAL",
            cancelledAt: null,
          },
        })
    if (activated.count !== 1) {
      throw new Error("Recurring booking plan changed before agreement activation")
    }
    return agreement
  })
}

function jsonRecord(value: Prisma.JsonValue | null | undefined) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : {}
}

function providerResultResponseMetadata(
  result: ReturnType<typeof assertSavedMethodChargeResult>
): Prisma.InputJsonObject {
  return {
    provider: result.provider,
    accountScopeId: result.accountScopeId,
    providerPaymentId: result.providerPaymentId,
    providerChargeId: result.providerChargeId || null,
    status: result.status,
    amountMinor: result.amountMinor,
    currency: result.currency,
    receiptUrl: result.receiptUrl || null,
    failureCode: result.failureCode || null,
    failureMessage: result.failureMessage || null,
    providerFailureCode: result.failureCode || null,
    providerFailureMessage: result.failureMessage || null,
    providerCreatedAt: result.providerCreatedAt?.toISOString() || null,
  }
}

function providerMembershipFailureFromOperation(operation: {
  lastErrorCode: string | null
  lastErrorMessage: string | null
  responseMetadata: Prisma.JsonValue | null
}) {
  const metadata = jsonRecord(operation.responseMetadata) as Record<
    string,
    unknown
  >
  const code =
    typeof metadata.providerFailureCode === "string"
      ? metadata.providerFailureCode
      : typeof metadata.failureCode === "string"
        ? metadata.failureCode
        : operation.lastErrorCode
  const message =
    typeof metadata.providerFailureMessage === "string"
      ? metadata.providerFailureMessage
      : typeof metadata.failureMessage === "string"
        ? metadata.failureMessage
        : operation.lastErrorMessage
  return { code, message }
}

function providerMembershipFailurePlanStatus(
  decision:
    | "MANUAL_REVIEW_REQUIRED"
    | "PAYMENT_METHOD_REQUIRED"
    | "AUTHENTICATION_REQUIRED"
    | "RETRY_SCHEDULED"
    | "SUBSCRIPTION_PAUSED"
) {
  switch (decision) {
    case "MANUAL_REVIEW_REQUIRED":
      return "manual_review" as const
    case "PAYMENT_METHOD_REQUIRED":
      return "payment_method_required" as const
    case "AUTHENTICATION_REQUIRED":
      return "authentication_required" as const
    case "SUBSCRIPTION_PAUSED":
      return "paused" as const
    case "RETRY_SCHEDULED":
      return "pending_payment" as const
  }
}

async function recordProviderNeutralMembershipFailureInTransaction(
  tx: Prisma.TransactionClient,
  input: {
    membershipBillingAttemptId: string
    providerBillingAgreementId: string
    studioId: string
    clientId: string
    planId: string
    paymentId: string
    paymentOperationId: string
    billingPeriodStart: Date
    billingPeriodEnd: Date
    attemptNumber: number
    failureCode?: string | null
    failureMessage?: string | null
    now: Date
  }
) {
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "MembershipBillingAttempt" WHERE id = ${input.membershipBillingAttemptId} FOR UPDATE`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} FOR UPDATE`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "clientBookingPlanId" = ${input.planId} AND "studioId" = ${input.studioId} ORDER BY id FOR UPDATE`
  )
  const [attempt, plan, planAgreements, firstFailedAttempt] = await Promise.all([
    tx.membershipBillingAttempt.findFirst({
      where: {
        id: input.membershipBillingAttemptId,
        providerBillingAgreementId: input.providerBillingAgreementId,
        studioId: input.studioId,
        clientId: input.clientId,
        clientBookingPlanId: input.planId,
        paymentId: input.paymentId,
        paymentOperationId: input.paymentOperationId,
        billingPeriodStart: input.billingPeriodStart,
        attemptNumber: input.attemptNumber,
        status: "PROCESSING",
      },
      select: {
        id: true,
        billingPeriodEnd: true,
        metadata: true,
      },
    }),
    tx.clientBookingPlan.findFirst({
      where: {
        id: input.planId,
        studioId: input.studioId,
        clientId: input.clientId,
        kind: "MEMBERSHIP",
      },
      select: {
        id: true,
        autoRenew: true,
        status: true,
        failedBillingAt: true,
      },
    }),
    tx.providerBillingAgreement.findMany({
      where: {
        clientBookingPlanId: input.planId,
        studioId: input.studioId,
      },
      select: {
        id: true,
        status: true,
        billingMode: true,
        cancelAtPeriodEnd: true,
        canceledAt: true,
      },
    }),
    tx.membershipBillingAttempt.findFirst({
      where: {
        clientBookingPlanId: input.planId,
        billingPeriodStart: input.billingPeriodStart,
        attemptNumber: { lt: input.attemptNumber },
        status: "FAILED",
        completedAt: { not: null },
      },
      orderBy: { attemptNumber: "asc" },
      select: { completedAt: true },
    }),
  ])
  if (
    !attempt ||
    !plan ||
    attempt.billingPeriodEnd?.getTime() !== input.billingPeriodEnd.getTime()
  ) {
    throw new Error("Provider membership failure identity is invalid")
  }

  const activeCurrentAuthorities = planAgreements.filter(
    (agreement) =>
      agreement.status === "ACTIVE" &&
      agreement.billingMode === "CURRENT_SCHEDULED" &&
      !agreement.cancelAtPeriodEnd &&
      agreement.canceledAt === null
  )
  const exactAuthorityCanContinue =
    activeCurrentAuthorities.length === 1 &&
    activeCurrentAuthorities[0]?.id === input.providerBillingAgreementId
  const planCanContinue =
    exactAuthorityCanContinue &&
    plan.autoRenew &&
    !new Set(["ending", "cancelled"]).has(plan.status)
  const originalFailureAt = firstFailedAttempt?.completedAt || input.now
  const plannedFailure = planProviderNeutralMembershipFailure({
    attemptNumber: input.attemptNumber,
    originalFailureAt,
    failureCode: input.failureCode,
    outcomeType: "failed",
  })
  const action = planCanContinue
    ? plannedFailure.action
    : { decision: "MANUAL_REVIEW_REQUIRED" as const, nextRetryAt: null }
  const nextAttemptNumber =
    action.nextRetryAt && planCanContinue
      ? plannedFailure.nextAttemptNumber
      : null

  if (nextAttemptNumber && action.nextRetryAt) {
    const existingNextAttempt = await tx.membershipBillingAttempt.findUnique({
      where: {
        clientBookingPlanId_billingPeriodStart_attemptNumber: {
          clientBookingPlanId: input.planId,
          billingPeriodStart: input.billingPeriodStart,
          attemptNumber: nextAttemptNumber,
        },
      },
      select: {
        id: true,
        studioId: true,
        clientId: true,
        providerBillingAgreementId: true,
        billingPeriodEnd: true,
        scheduledFor: true,
        status: true,
        paymentId: true,
        paymentOperationId: true,
      },
    })
    if (
      existingNextAttempt &&
      (existingNextAttempt.studioId !== input.studioId ||
        existingNextAttempt.clientId !== input.clientId ||
        existingNextAttempt.providerBillingAgreementId !==
          input.providerBillingAgreementId ||
        existingNextAttempt.billingPeriodEnd?.getTime() !==
          input.billingPeriodEnd.getTime() ||
        existingNextAttempt.scheduledFor.getTime() !==
          action.nextRetryAt.getTime() ||
        existingNextAttempt.status !== "SCHEDULED" ||
        existingNextAttempt.paymentId !== null ||
        existingNextAttempt.paymentOperationId !== null)
    ) {
      throw new Error("Next provider membership retry identity is invalid")
    }
    if (!existingNextAttempt) {
      await tx.membershipBillingAttempt.create({
        data: {
          studioId: input.studioId,
          clientId: input.clientId,
          clientBookingPlanId: input.planId,
          providerBillingAgreementId: input.providerBillingAgreementId,
          billingPeriodStart: input.billingPeriodStart,
          billingPeriodEnd: input.billingPeriodEnd,
          attemptNumber: nextAttemptNumber,
          scheduledFor: action.nextRetryAt,
          status: "SCHEDULED",
          metadata: {
            source: "provider_neutral_membership_retry",
            previousAttemptId: input.membershipBillingAttemptId,
            originalFailureAt: originalFailureAt.toISOString(),
          },
        },
      })
    }
  }

  const message =
    input.failureMessage?.trim() || "The membership renewal payment was declined."
  const status = providerMembershipFailurePlanStatus(action.decision)
  const billingFailureMessage = action.nextRetryAt
    ? `${message} Retry ${input.attemptNumber + 1} of ${MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS} is scheduled for ${action.nextRetryAt.toISOString()}.`
    : `${message} Automatic retrying has stopped; ${status.replaceAll("_", " ")}.`
  await tx.membershipBillingAttempt.update({
    where: { id: input.membershipBillingAttemptId },
    data: {
      status: "FAILED",
      completedAt: input.now,
      errorCode: plannedFailure.classification.errorCode,
      outcomeType: plannedFailure.classification.outcomeType,
      failureBucket: plannedFailure.classification.bucket,
      retryDecision: action.decision,
      unrecognizedCode: plannedFailure.classification.unrecognizedCode,
      metadata: {
        ...jsonRecord(attempt.metadata),
        providerFailure: {
          code: input.failureCode || null,
          message,
          recordedAt: input.now.toISOString(),
          originalFailureAt: originalFailureAt.toISOString(),
          nextAttemptNumber,
          nextRetryAt: action.nextRetryAt?.toISOString() || null,
        },
      },
    },
  })
  if (planCanContinue) {
    await tx.clientBookingPlan.update({
      where: { id: input.planId },
      data: {
        status,
        nextChargeAt: action.nextRetryAt,
        lastBillingAttemptAt: input.now,
        failedBillingAt: plan.failedBillingAt || originalFailureAt,
        billingFailureMessage,
      },
    })
  }
  return {
    decision: action.decision,
    nextAttemptNumber,
    nextRetryAt: action.nextRetryAt,
  }
}

async function markProviderNeutralMembershipSettlementForReview(input: {
  membershipBillingAttemptId: string
  studioId: string
  clientId: string
  planId: string
  paymentId: string
  paymentOperationId: string
  reason: string
  now: Date
  attemptStatus?: "PROCESSING" | "FAILED"
  retryDecision?: "MANUAL_REVIEW_REQUIRED" | "PROVIDER_OUTCOME_UNKNOWN"
  billingFailureMessage?: string
}) {
  await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "MembershipBillingAttempt" WHERE id = ${input.membershipBillingAttemptId} FOR UPDATE`
    )
    const attempt = await tx.membershipBillingAttempt.findFirst({
      where: {
        id: input.membershipBillingAttemptId,
        studioId: input.studioId,
        clientId: input.clientId,
        clientBookingPlanId: input.planId,
        paymentId: input.paymentId,
        paymentOperationId: input.paymentOperationId,
      },
      select: { status: true, metadata: true },
    })
    if (!attempt || attempt.status === "SUCCEEDED") return

    await tx.membershipBillingAttempt.update({
      where: { id: input.membershipBillingAttemptId },
      data: {
        status: input.attemptStatus || "PROCESSING",
        completedAt: input.attemptStatus === "FAILED" ? input.now : null,
        retryDecision: input.retryDecision || "MANUAL_REVIEW_REQUIRED",
        metadata: {
          ...jsonRecord(attempt.metadata),
          providerSettlementReview: {
            reason: input.reason,
            recordedAt: input.now.toISOString(),
          },
        },
      },
    })
    await tx.clientBookingPlan.updateMany({
      where: {
        id: input.planId,
        studioId: input.studioId,
        clientId: input.clientId,
        autoRenew: true,
        status: { notIn: ["ending", "cancelled"] },
      },
      data: {
        status: "manual_review",
        autoRenew: false,
        nextChargeAt: null,
        failedBillingAt: input.now,
        lastBillingAttemptAt: input.now,
        billingFailureMessage:
          input.billingFailureMessage ||
          "This provider renewal could not be settled safely. No credits were granted and manual reconciliation is required.",
      },
    })
  }, { maxWait: 10_000, timeout: 30_000 })
}

type ProviderMembershipSettlementContext = {
  agreementId: string
  membershipBillingAttemptId: string
  studioId: string
  clientId: string
  planId: string
  providerAccountId: string
  provider: Parameters<typeof settleSucceededProviderNeutralMembershipRenewal>[0]["provider"]
  accountScopeId: string
  paymentId: string
  paymentOperationId: string
  amountMinor: number
  currency: string
  credits: number
  intervalStart: Date
  intervalEnd: Date
  attemptNumber: number
}

async function settlePersistedSucceededProviderMembershipRenewal(
  context: ProviderMembershipSettlementContext,
  completedAt: Date
): Promise<ProviderNeutralMembershipRenewalSettlementResult> {
  const payment = await db.payment.findUnique({
    where: { id: context.paymentId },
    select: {
      status: true,
      provider: true,
      providerAccountId: true,
      providerTransactionId: true,
      providerChargeId: true,
      amountMinor: true,
      currency: true,
      receiptUrl: true,
    },
  })
  if (
    !payment ||
    !new Set(["SUCCEEDED", "REFUNDED", "PARTIALLY_REFUNDED"]).has(
      payment.status
    ) ||
    payment.provider !== context.provider ||
    payment.providerAccountId !== context.providerAccountId ||
    !payment.providerTransactionId ||
    payment.amountMinor !== context.amountMinor ||
    normalizePaymentCurrency(payment.currency) !== context.currency
  ) {
    throw new Error("Persisted provider renewal payment identity is invalid")
  }
  return settleSucceededProviderNeutralMembershipRenewal({
    studioId: context.studioId,
    clientId: context.clientId,
    planId: context.planId,
    paymentId: context.paymentId,
    paymentOperationId: context.paymentOperationId,
    membershipBillingAttemptId: context.membershipBillingAttemptId,
    providerBillingAgreementId: context.agreementId,
    providerAccountId: context.providerAccountId,
    provider: context.provider,
    result: {
      provider: context.provider,
      accountScopeId: context.accountScopeId,
      providerPaymentId: payment.providerTransactionId,
      providerChargeId: payment.providerChargeId,
      status: "SUCCEEDED",
      amountMinor: context.amountMinor,
      currency: context.currency,
      receiptUrl: payment.receiptUrl,
      providerCreatedAt: completedAt,
    },
    amountMinor: context.amountMinor,
    currency: context.currency,
    credits: context.credits,
    intervalStart: context.intervalStart,
    intervalEnd: context.intervalEnd,
    attemptNumber: context.attemptNumber,
    completedAt,
  })
}

async function completeProviderMembershipEntitlement(
  context: ProviderMembershipSettlementContext,
  completedAt: Date
) {
  try {
    const settlement =
      await settlePersistedSucceededProviderMembershipRenewal(
        context,
        completedAt
      )
    if (
      settlement.kind === "REFUND_CONFLICT" ||
      settlement.kind === "IDENTITY_MISMATCH"
    ) {
      await markProviderNeutralMembershipSettlementForReview({
        membershipBillingAttemptId: context.membershipBillingAttemptId,
        studioId: context.studioId,
        clientId: context.clientId,
        planId: context.planId,
        paymentId: context.paymentId,
        paymentOperationId: context.paymentOperationId,
        reason: settlement.kind,
        now: completedAt,
      })
    }
    return settlement
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message.slice(0, 500)
        : "Provider renewal entitlement settlement failed"
    await markProviderNeutralMembershipSettlementForReview({
      membershipBillingAttemptId: context.membershipBillingAttemptId,
      studioId: context.studioId,
      clientId: context.clientId,
      planId: context.planId,
      paymentId: context.paymentId,
      paymentOperationId: context.paymentOperationId,
      reason: message,
      now: completedAt,
    })
    return { kind: "MANUAL_REVIEW_REQUIRED" as const, message }
  }
}

/**
 * Replays entitlement settlement from a PaymentOperation that a webhook or
 * reconciliation pass has already verified as SUCCEEDED. This function never
 * calls a provider and never changes an uncertain operation to succeeded.
 */
export async function settleSucceededProviderNeutralMembershipRenewalOperation(input: {
  paymentOperationId: string
  completedAt?: Date
}) {
  const operation = await db.paymentOperation.findUnique({
    where: { id: input.paymentOperationId },
    select: {
      id: true,
      type: true,
      status: true,
      studioId: true,
      providerAccountId: true,
      providerBillingAgreementId: true,
      paymentId: true,
      providerResourceId: true,
      amountMinor: true,
      currency: true,
      completedAt: true,
      payment: {
        select: {
          id: true,
          studioId: true,
          clientId: true,
          provider: true,
          providerAccountId: true,
          providerTransactionId: true,
          amountMinor: true,
          currency: true,
        },
      },
      providerAccount: {
        select: {
          id: true,
          studioId: true,
          provider: true,
          ownership: true,
          externalMerchantAccountId: true,
        },
      },
      providerBillingAgreement: {
        select: {
          id: true,
          studioId: true,
          providerAccountId: true,
          clientBookingPlanId: true,
          billingMode: true,
        },
      },
      membershipBillingAttempt: {
        select: {
          id: true,
          studioId: true,
          clientId: true,
          clientBookingPlanId: true,
          providerBillingAgreementId: true,
          paymentId: true,
          paymentOperationId: true,
          billingPeriodStart: true,
          billingPeriodEnd: true,
          attemptNumber: true,
          status: true,
        },
      },
    },
  })
  const payment = operation?.payment
  const account = operation?.providerAccount
  const agreement = operation?.providerBillingAgreement
  const attempt = operation?.membershipBillingAttempt
  if (
    !operation ||
    operation.type !== "CHARGE_SAVED_METHOD" ||
    operation.status !== "SUCCEEDED" ||
    !operation.completedAt ||
    !operation.providerResourceId ||
    !operation.paymentId ||
    !operation.providerBillingAgreementId ||
    !operation.amountMinor ||
    operation.amountMinor <= 0 ||
    !operation.currency ||
    !payment ||
    payment.id !== operation.paymentId ||
    payment.studioId !== operation.studioId ||
    payment.providerAccountId !== operation.providerAccountId ||
    payment.providerTransactionId !== operation.providerResourceId ||
    payment.amountMinor !== operation.amountMinor ||
    normalizePaymentCurrency(payment.currency) !==
      normalizePaymentCurrency(operation.currency) ||
    !account ||
    account.studioId !== operation.studioId ||
    account.ownership !== "STUDIO_OWNED" ||
    payment.provider !== account.provider ||
    !agreement ||
    agreement.id !== operation.providerBillingAgreementId ||
    agreement.studioId !== operation.studioId ||
    agreement.providerAccountId !== operation.providerAccountId ||
    agreement.billingMode !== "CURRENT_SCHEDULED" ||
    !agreement.clientBookingPlanId ||
    !attempt ||
    attempt.paymentOperationId !== operation.id ||
    attempt.paymentId !== payment.id ||
    attempt.providerBillingAgreementId !== agreement.id ||
    attempt.studioId !== operation.studioId ||
    attempt.clientId !== payment.clientId ||
    attempt.clientBookingPlanId !== agreement.clientBookingPlanId ||
    !attempt.billingPeriodEnd ||
    !Number.isSafeInteger(attempt.attemptNumber) ||
    attempt.attemptNumber <= 0 ||
    (attempt.status !== "PROCESSING" && attempt.status !== "SUCCEEDED")
  ) {
    throw new Error(
      "Succeeded provider membership operation does not have exact settlement identity"
    )
  }

  const plan = await db.clientBookingPlan.findFirst({
    where: {
      id: agreement.clientBookingPlanId,
      studioId: operation.studioId,
      clientId: payment.clientId,
      kind: "MEMBERSHIP",
    },
    select: { id: true, creditsPerInterval: true },
  })
  if (!plan?.creditsPerInterval || plan.creditsPerInterval <= 0) {
    throw new Error("Succeeded provider membership operation has no credit entitlement")
  }

  return completeProviderMembershipEntitlement(
    {
      agreementId: agreement.id,
      membershipBillingAttemptId: attempt.id,
      studioId: operation.studioId,
      clientId: payment.clientId,
      planId: plan.id,
      providerAccountId: account.id,
      provider: account.provider,
      accountScopeId: account.externalMerchantAccountId,
      paymentId: payment.id,
      paymentOperationId: operation.id,
      amountMinor: operation.amountMinor,
      currency: normalizePaymentCurrency(operation.currency),
      credits: plan.creditsPerInterval,
      intervalStart: attempt.billingPeriodStart,
      intervalEnd: attempt.billingPeriodEnd,
      attemptNumber: attempt.attemptNumber,
    },
    input.completedAt || operation.completedAt
  )
}

/**
 * Finishes a provider result that arrived asynchronously after the original
 * request returned PROCESSING/REQUIRES_ACTION. This path never calls a payment
 * provider; it only applies the exact persisted failed/canceled result to its
 * one membership attempt and the matching dunning or manual-review policy.
 */
export async function settleFailedProviderNeutralMembershipRenewalOperation(input: {
  paymentOperationId: string
  completedAt?: Date
}) {
  const snapshot = await db.paymentOperation.findUnique({
    where: { id: input.paymentOperationId },
    select: {
      id: true,
      studioId: true,
      paymentId: true,
      providerBillingAgreementId: true,
      membershipBillingAttempt: {
        select: {
          id: true,
          clientId: true,
          clientBookingPlanId: true,
          billingPeriodStart: true,
          billingPeriodEnd: true,
          attemptNumber: true,
        },
      },
    },
  })
  const snapshotAttempt = snapshot?.membershipBillingAttempt
  if (
    !snapshot ||
    !snapshot.paymentId ||
    !snapshot.providerBillingAgreementId ||
    !snapshotAttempt?.billingPeriodEnd
  ) {
    throw new Error(
      "Failed provider membership operation does not have settlement identity"
    )
  }
  const snapshotPeriodEnd = snapshotAttempt.billingPeriodEnd
  const transition = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${snapshotAttempt.clientBookingPlanId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE id = ${snapshot.providerBillingAgreementId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "MembershipBillingAttempt" WHERE id = ${snapshotAttempt.id} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${snapshot.id} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${snapshot.paymentId} FOR UPDATE`
    )
    const operation = await tx.paymentOperation.findUnique({
      where: { id: snapshot.id },
      include: {
        payment: true,
        providerBillingAgreement: true,
        membershipBillingAttempt: true,
      },
    })
    const payment = operation?.payment
    const agreement = operation?.providerBillingAgreement
    const attempt = operation?.membershipBillingAttempt
    const requiresAction = operation?.status === "REQUIRES_ACTION"
    const processingManualReviewCutoff = Boolean(
      operation?.status === "OUTCOME_UNKNOWN" &&
        operation.lastErrorCode ===
          "PROVIDER_RECONCILIATION_PROCESSING_MANUAL_REVIEW"
    )
    const locallyReviewable = requiresAction || processingManualReviewCutoff
    const plan = attempt
      ? await tx.clientBookingPlan.findUnique({
          where: { id: attempt.clientBookingPlanId },
        })
      : null
    if (
      !operation ||
      operation.type !== "CHARGE_SAVED_METHOD" ||
      (!["TERMINAL_FAILED", "CANCELED", "REQUIRES_ACTION"].includes(
        operation.status
      ) &&
        !processingManualReviewCutoff) ||
      (locallyReviewable
        ? !operation.lastAttemptAt
        : !operation.completedAt) ||
      operation.studioId !== snapshot.studioId ||
      operation.paymentId !== snapshot.paymentId ||
      operation.providerBillingAgreementId !==
        snapshot.providerBillingAgreementId ||
      !payment ||
      payment.id !== operation.paymentId ||
      payment.status !== (locallyReviewable ? "PROCESSING" : "FAILED") ||
      payment.studioId !== operation.studioId ||
      payment.providerAccountId !== operation.providerAccountId ||
      !agreement ||
      agreement.id !== operation.providerBillingAgreementId ||
      agreement.studioId !== operation.studioId ||
      agreement.providerAccountId !== operation.providerAccountId ||
      agreement.billingMode !== "CURRENT_SCHEDULED" ||
      !agreement.clientBookingPlanId ||
      !attempt ||
      attempt.id !== snapshotAttempt.id ||
      attempt.paymentOperationId !== operation.id ||
      attempt.paymentId !== payment.id ||
      attempt.providerBillingAgreementId !== agreement.id ||
      attempt.studioId !== operation.studioId ||
      attempt.clientId !== payment.clientId ||
      attempt.clientBookingPlanId !== agreement.clientBookingPlanId ||
      !attempt.billingPeriodEnd ||
      attempt.billingPeriodStart.getTime() !==
        snapshotAttempt.billingPeriodStart.getTime() ||
      attempt.billingPeriodEnd.getTime() !==
        snapshotPeriodEnd.getTime() ||
      attempt.attemptNumber !== snapshotAttempt.attemptNumber ||
      !plan ||
      plan.id !== agreement.clientBookingPlanId ||
      plan.studioId !== operation.studioId ||
      plan.clientId !== payment.clientId ||
      plan.kind !== "MEMBERSHIP"
    ) {
      throw new Error(
        "Failed provider membership operation identity changed before settlement"
      )
    }
    const providerFailure = providerMembershipFailureFromOperation(operation)
    if (attempt.status === "FAILED") {
      return {
        kind: "ALREADY_FAILED" as const,
        decision: attempt.retryDecision,
        studioId: operation.studioId,
        clientId: attempt.clientId,
        planId: plan.id,
        attemptId: attempt.id,
        intervalStart: attempt.billingPeriodStart,
        intervalEnd: attempt.billingPeriodEnd,
        notifyMember: operation.status === "TERMINAL_FAILED",
      }
    }
    const settlementReview = jsonRecord(attempt.metadata)
      .providerSettlementReview
    const settlementReviewRecord =
      settlementReview &&
      typeof settlementReview === "object" &&
      !Array.isArray(settlementReview)
        ? (settlementReview as Record<string, unknown>)
        : null
    if (
      operation.status === "REQUIRES_ACTION" &&
      attempt.status === "PROCESSING" &&
      attempt.retryDecision === "MANUAL_REVIEW_REQUIRED" &&
      settlementReviewRecord?.reason === "PROVIDER_RESULT_REQUIRES_ACTION"
    ) {
      return {
        kind: "ALREADY_REVIEW_REQUIRED" as const,
        decision: attempt.retryDecision,
        studioId: operation.studioId,
        clientId: attempt.clientId,
        planId: plan.id,
        attemptId: attempt.id,
        intervalStart: attempt.billingPeriodStart,
        intervalEnd: attempt.billingPeriodEnd,
        notifyMember: false,
      }
    }
    if (attempt.status !== "PROCESSING") {
      throw new Error(
        "Failed provider membership attempt is not safely finalizable"
      )
    }
    const completedAt =
      input.completedAt ||
      operation.completedAt ||
      (processingManualReviewCutoff
        ? operation.updatedAt
        : operation.lastAttemptAt!)
    if (
      operation.status === "CANCELED" ||
      operation.status === "REQUIRES_ACTION" ||
      processingManualReviewCutoff
    ) {
      const actionRequired = operation.status === "REQUIRES_ACTION"
      const preservesUnsettledAttempt =
        actionRequired || processingManualReviewCutoff
      const failureMessage =
        operation.lastErrorMessage ||
        payment.failureMessage ||
        (actionRequired
          ? "This membership renewal requires customer authentication. Studio review is required."
          : processingManualReviewCutoff
            ? "The provider payment remained processing beyond the automatic reconciliation window. Manual review is required."
            : "The provider canceled this membership renewal. Studio review is required.")
      await tx.membershipBillingAttempt.update({
        where: { id: attempt.id },
        data: {
          status: preservesUnsettledAttempt ? "PROCESSING" : "FAILED",
          completedAt: preservesUnsettledAttempt ? null : completedAt,
          retryDecision: "MANUAL_REVIEW_REQUIRED",
          metadata: {
            ...jsonRecord(attempt.metadata),
            providerSettlementReview: {
              reason: actionRequired
                ? "PROVIDER_RESULT_REQUIRES_ACTION"
                : processingManualReviewCutoff
                  ? "PROVIDER_PROCESSING_RECONCILIATION_EXHAUSTED"
                  : "PROVIDER_RESULT_CANCELED",
              recordedAt: completedAt.toISOString(),
            },
          },
        },
      })
      await tx.clientBookingPlan.updateMany({
        where: {
          id: plan.id,
          studioId: operation.studioId,
          clientId: attempt.clientId,
          autoRenew: true,
          status: "billing",
        },
        data: {
          status: "manual_review",
          autoRenew: false,
          nextChargeAt: null,
          failedBillingAt: completedAt,
          lastBillingAttemptAt: completedAt,
          billingFailureMessage: failureMessage,
        },
      })
      return {
        kind: "FAILED" as const,
        decision: "MANUAL_REVIEW_REQUIRED" as const,
        studioId: operation.studioId,
        clientId: attempt.clientId,
        planId: plan.id,
        attemptId: attempt.id,
        intervalStart: attempt.billingPeriodStart,
        intervalEnd: attempt.billingPeriodEnd,
        notifyMember: false,
      }
    }
    const failure = await recordProviderNeutralMembershipFailureInTransaction(
      tx,
      {
        membershipBillingAttemptId: attempt.id,
        providerBillingAgreementId: agreement.id,
        studioId: operation.studioId,
        clientId: attempt.clientId,
        planId: plan.id,
        paymentId: payment.id,
        paymentOperationId: operation.id,
        billingPeriodStart: attempt.billingPeriodStart,
        billingPeriodEnd: attempt.billingPeriodEnd,
        attemptNumber: attempt.attemptNumber,
        failureCode: providerFailure.code,
        failureMessage:
          providerFailure.message || payment.failureMessage,
        now: completedAt,
      }
    )
    if (
      operation.lastErrorCode === PROVIDER_SETTLEMENT_RETRY_REQUIRED
    ) {
      await tx.paymentOperation.updateMany({
        where: {
          id: operation.id,
          status: "TERMINAL_FAILED",
          lastErrorCode: PROVIDER_SETTLEMENT_RETRY_REQUIRED,
        },
        data: {
          nextRetryAt: null,
          lastErrorCode:
            providerFailure.code || "MEMBERSHIP_RENEWAL_FAILED",
          lastErrorMessage:
            providerFailure.message ||
            "The membership renewal payment failed at the provider.",
        },
      })
    }
    return {
      kind: "FAILED" as const,
      decision: failure.decision,
      studioId: operation.studioId,
      clientId: attempt.clientId,
      planId: plan.id,
      attemptId: attempt.id,
      intervalStart: attempt.billingPeriodStart,
      intervalEnd: attempt.billingPeriodEnd,
      notifyMember: true,
    }
  }, { maxWait: 10_000, timeout: 30_000 })

  const releasedFutureBookingIds =
    transition.decision !== "RETRY_SCHEDULED"
      ? await releaseUnpaidFutureMembershipReservationBookings({
          studioId: transition.studioId,
          clientId: transition.clientId,
          planId: transition.planId,
          intervalStart: transition.intervalStart,
          intervalEnd: transition.intervalEnd,
          reason:
            "The membership renewal failed at the payment provider.",
          source: "provider_membership_async_terminal_failure",
        })
      : []
  if (transition.decision !== "RETRY_SCHEDULED") {
    await markProviderMembershipReservationCleanupCompleted({
      membershipBillingAttemptId: transition.attemptId,
      intervalStart: transition.intervalStart,
      intervalEnd: transition.intervalEnd,
      completedAt: new Date(),
    })
  }
  if (transition.notifyMember) {
    await sendMembershipDunningMemberNotification(transition.attemptId)
  }
  return { ...transition, releasedFutureBookingIds }
}

async function claimProviderNeutralMembershipBillingAttempt(input: {
  agreementId: string
  studioId: string
  clientId: string
  planId: string
  billingAttemptId?: string | null
  billingPeriodStart: Date
  billingPeriodEnd: Date
  attemptNumber: number
  scheduledFor: Date
  now: Date
  reclaimStalePreOperation?: boolean
}) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE id = ${input.agreementId} AND "studioId" = ${input.studioId} AND "clientBookingPlanId" = ${input.planId} FOR UPDATE`
    )
    if (input.billingAttemptId) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "MembershipBillingAttempt" WHERE id = ${input.billingAttemptId} FOR UPDATE`
      )
    }
    const [plan, agreement] = await Promise.all([
      tx.clientBookingPlan.findFirst({
        where: {
          id: input.planId,
          studioId: input.studioId,
          clientId: input.clientId,
          kind: "MEMBERSHIP",
          autoRenew: true,
          status: { in: ["active", "pending_payment", "billing"] },
        },
        select: {
          id: true,
          status: true,
          nextChargeAt: true,
          failedBillingAt: true,
          metadata: true,
          currentIntervalStart: true,
          currentIntervalEnd: true,
          creditsPerInterval: true,
        },
      }),
      tx.providerBillingAgreement.findFirst({
        where: {
          id: input.agreementId,
          studioId: input.studioId,
          clientBookingPlanId: input.planId,
          status: "ACTIVE",
          billingMode: "CURRENT_SCHEDULED",
        },
        select: { id: true, providerAccountId: true },
      }),
    ])
    if (
      !plan ||
      !agreement ||
      plan.nextChargeAt?.getTime() !== input.scheduledFor.getTime()
    ) {
      return { kind: "SKIPPED" as const }
    }

    let attempt = input.billingAttemptId
      ? await tx.membershipBillingAttempt.findFirst({
          where: {
            id: input.billingAttemptId,
            studioId: input.studioId,
            clientId: input.clientId,
            clientBookingPlanId: input.planId,
            providerBillingAgreementId: input.agreementId,
            billingPeriodStart: input.billingPeriodStart,
            attemptNumber: input.attemptNumber,
          },
          select: {
            id: true,
            billingPeriodEnd: true,
            scheduledFor: true,
            attemptedAt: true,
            status: true,
            paymentId: true,
            paymentOperationId: true,
            metadata: true,
            paymentOperation: {
              select: {
                status: true,
                nextRetryAt: true,
                studioId: true,
                paymentId: true,
                providerBillingAgreementId: true,
                providerAccountId: true,
                type: true,
                operationKey: true,
                attemptCount: true,
              },
            },
          },
        })
      : null

    if (
      providerMembershipPauseMatchesInterval({
        metadata: plan.metadata,
        intervalStart: input.billingPeriodStart,
        intervalEnd: input.billingPeriodEnd,
      })
    ) {
      const operationCanBeClosedWithoutProviderWrite = Boolean(
        attempt?.paymentOperation &&
          attempt.paymentOperation.status === "RESERVED" &&
          attempt.paymentOperation.attemptCount === 0
      )
      const attemptHasNoOperation = Boolean(
        attempt &&
          attempt.paymentId === null &&
          attempt.paymentOperationId === null
      )
      if (
        attempt &&
        !attemptHasNoOperation &&
        !operationCanBeClosedWithoutProviderWrite
      ) {
        return { kind: "SKIPPED" as const }
      }
      if (
        operationCanBeClosedWithoutProviderWrite &&
        attempt?.paymentOperationId
      ) {
        await tx.paymentOperation.update({
          where: { id: attempt.paymentOperationId },
          data: {
            status: "CANCELED",
            completedAt: input.now,
            leaseOwner: null,
            leaseExpiresAt: null,
            lastErrorCode: "MEMBERSHIP_PERIOD_PAUSED_BEFORE_WRITE",
            lastErrorMessage:
              "The exact membership period was paused before any provider attempt.",
          },
        })
        if (attempt.paymentId) {
          await tx.payment.updateMany({
            where: { id: attempt.paymentId, status: "PENDING" },
            data: {
              status: "FAILED",
              failureMessage:
                "Membership billing was paused before the provider was called.",
            },
          })
        }
      }
      if (attempt) {
        await tx.membershipBillingAttempt.update({
          where: { id: attempt.id },
          data: {
            status: "SKIPPED",
            completedAt: input.now,
            retryDecision: null,
            metadata: {
              ...jsonRecord(attempt.metadata),
              providerMembershipPause: {
                intervalStart: input.billingPeriodStart.toISOString(),
                intervalEnd: input.billingPeriodEnd.toISOString(),
                appliedAt: input.now.toISOString(),
                providerCallAttempted: false,
              },
            },
          },
        })
      }
      await tx.clientBookingPlan.update({
        where: { id: plan.id },
        data: {
          status: "active",
          currentIntervalStart: input.billingPeriodStart,
          currentIntervalEnd: input.billingPeriodEnd,
          nextChargeAt: input.billingPeriodEnd,
          creditsUsedInInterval: plan.creditsPerInterval || 0,
          lastBillingAttemptAt: input.now,
          failedBillingAt: null,
          billingFailureMessage: null,
          metadata: clearAppliedMembershipPause(plan.metadata, {
            intervalStart: input.billingPeriodStart,
            intervalEnd: input.billingPeriodEnd,
            appliedAt: input.now,
          }),
        },
      })
      await tx.providerBillingAgreement.update({
        where: { id: agreement.id },
        data: {
          currentPeriodStart: input.billingPeriodStart,
          currentPeriodEnd: input.billingPeriodEnd,
        },
      })
      return {
        kind: "PAUSED" as const,
        intervalStart: input.billingPeriodStart,
        intervalEnd: input.billingPeriodEnd,
      }
    }

    if (input.billingAttemptId) {
      const expectedOperationKey = [
        "membership-renewal",
        input.planId,
        input.billingPeriodStart.toISOString(),
        `attempt-${input.attemptNumber}`,
      ].join(":")
      const exactRecoveryOperation = attempt?.paymentOperation
      const recoveryOperationMatches = Boolean(
        exactRecoveryOperation &&
          exactRecoveryOperation.studioId === input.studioId &&
          exactRecoveryOperation.paymentId === attempt?.paymentId &&
          exactRecoveryOperation.providerBillingAgreementId ===
            input.agreementId &&
          exactRecoveryOperation.providerAccountId ===
            agreement?.providerAccountId &&
          exactRecoveryOperation.type === "CHARGE_SAVED_METHOD" &&
          exactRecoveryOperation.operationKey === expectedOperationKey
      )
      const recoveryDecision = attempt
        ? providerMembershipPreOperationRecoveryDecision({
            attemptStatus: attempt.status,
            attemptedAt: attempt.attemptedAt,
            paymentId: attempt.paymentId,
            paymentOperationId: attempt.paymentOperationId,
            paymentOperationStatus: recoveryOperationMatches
              ? attempt.paymentOperation?.status || null
              : null,
            paymentOperationNextRetryAt:
              attempt.paymentOperation?.nextRetryAt || null,
            now: input.now,
          })
        : "BLOCKED"
      if (
        !attempt ||
        attempt.billingPeriodEnd?.getTime() !== input.billingPeriodEnd.getTime() ||
        attempt.scheduledFor.getTime() !== input.scheduledFor.getTime() ||
        (input.reclaimStalePreOperation
          ? recoveryDecision === "BLOCKED"
          : attempt.status !== "SCHEDULED" ||
            attempt.paymentId !== null ||
            attempt.paymentOperationId !== null)
      ) {
        return { kind: "SKIPPED" as const }
      }
      const retryAge = input.now.getTime() - input.scheduledFor.getTime()
      if (
        !input.reclaimStalePreOperation &&
        retryAge > MEMBERSHIP_RETRY_WINDOW_HOURS * 60 * 60 * 1000
      ) {
        const firstFailure = await tx.membershipBillingAttempt.findFirst({
          where: {
            clientBookingPlanId: input.planId,
            billingPeriodStart: input.billingPeriodStart,
            status: "FAILED",
            completedAt: { not: null },
          },
          orderBy: { attemptNumber: "asc" },
          select: { completedAt: true },
        })
        const originalFailureAt = firstFailure?.completedAt
        const nextAttemptNumber =
          input.attemptNumber < MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS
            ? ((input.attemptNumber + 1) as 2 | 3)
            : null
        const nextRetryAt =
          originalFailureAt && nextAttemptNumber
            ? membershipRetryScheduledAt(originalFailureAt, nextAttemptNumber)
            : null
        await tx.membershipBillingAttempt.update({
          where: { id: attempt.id },
          data: {
            status: "SKIPPED",
            completedAt: input.now,
            retryDecision: nextRetryAt
              ? "RETRY_WINDOW_SKIPPED"
              : "SUBSCRIPTION_PAUSED",
            metadata: {
              ...jsonRecord(attempt.metadata),
              providerRetryWindow: {
                scheduledFor: input.scheduledFor.toISOString(),
                skippedAt: input.now.toISOString(),
              },
            },
          },
        })
        if (nextAttemptNumber && nextRetryAt && originalFailureAt) {
          const nextAttempt = await tx.membershipBillingAttempt.findUnique({
            where: {
              clientBookingPlanId_billingPeriodStart_attemptNumber: {
                clientBookingPlanId: input.planId,
                billingPeriodStart: input.billingPeriodStart,
                attemptNumber: nextAttemptNumber,
              },
            },
            select: {
              studioId: true,
              clientId: true,
              providerBillingAgreementId: true,
              billingPeriodEnd: true,
              scheduledFor: true,
              status: true,
              paymentId: true,
              paymentOperationId: true,
            },
          })
          if (
            nextAttempt &&
            (nextAttempt.studioId !== input.studioId ||
              nextAttempt.clientId !== input.clientId ||
              nextAttempt.providerBillingAgreementId !== input.agreementId ||
              nextAttempt.billingPeriodEnd?.getTime() !== input.billingPeriodEnd.getTime() ||
              nextAttempt.scheduledFor.getTime() !== nextRetryAt.getTime() ||
              nextAttempt.status !== "SCHEDULED" ||
              nextAttempt.paymentId !== null ||
              nextAttempt.paymentOperationId !== null)
          ) {
            throw new Error("Skipped provider retry has a conflicting successor")
          }
          if (!nextAttempt) {
            await tx.membershipBillingAttempt.create({
              data: {
                studioId: input.studioId,
                clientId: input.clientId,
                clientBookingPlanId: input.planId,
                providerBillingAgreementId: input.agreementId,
                billingPeriodStart: input.billingPeriodStart,
                billingPeriodEnd: input.billingPeriodEnd,
                attemptNumber: nextAttemptNumber,
                scheduledFor: nextRetryAt,
                status: "SCHEDULED",
                metadata: {
                  source: "provider_neutral_membership_retry",
                  previousAttemptId: attempt.id,
                  originalFailureAt: originalFailureAt.toISOString(),
                },
              },
            })
          }
          await tx.clientBookingPlan.update({
            where: { id: input.planId },
            data: {
              status: "pending_payment",
              nextChargeAt: nextRetryAt,
              lastBillingAttemptAt: input.now,
              billingFailureMessage: `A provider retry window was missed. Attempt ${nextAttemptNumber} of ${MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS} is scheduled for ${nextRetryAt.toISOString()}.`,
            },
          })
          return {
            kind: "MISSED_WINDOW" as const,
            nextAttemptNumber,
            nextRetryAt,
          }
        }
        await tx.clientBookingPlan.update({
          where: { id: input.planId },
          data: {
            status: originalFailureAt ? "paused" : "manual_review",
            nextChargeAt: null,
            lastBillingAttemptAt: input.now,
            failedBillingAt: plan.failedBillingAt || originalFailureAt || input.now,
            billingFailureMessage: originalFailureAt
              ? "Membership renewal paused because all permitted provider retry windows have passed."
              : "Membership retry history is incomplete; studio review is required.",
          },
        })
        return { kind: "RETRIES_EXHAUSTED" as const }
      }
    } else {
      const existingAttempt = await tx.membershipBillingAttempt.findUnique({
        where: {
          clientBookingPlanId_billingPeriodStart_attemptNumber: {
            clientBookingPlanId: input.planId,
            billingPeriodStart: input.billingPeriodStart,
            attemptNumber: input.attemptNumber,
          },
        },
        select: { id: true },
      })
      if (existingAttempt) return { kind: "SKIPPED" as const }
      attempt = await tx.membershipBillingAttempt.create({
        data: {
          studioId: input.studioId,
          clientId: input.clientId,
          clientBookingPlanId: input.planId,
          providerBillingAgreementId: input.agreementId,
          billingPeriodStart: input.billingPeriodStart,
          billingPeriodEnd: input.billingPeriodEnd,
          attemptNumber: input.attemptNumber,
          scheduledFor: input.scheduledFor,
          attemptedAt: input.now,
          status: "PROCESSING",
          metadata: {
            source: "provider_neutral_membership_initial",
            providerPreOperationClaim: {
              version: 1,
              agreementId: input.agreementId,
              billingPeriodStart: input.billingPeriodStart.toISOString(),
              billingPeriodEnd: input.billingPeriodEnd.toISOString(),
              scheduledFor: input.scheduledFor.toISOString(),
              attemptNumber: input.attemptNumber,
              paymentOperationId: null,
              claimedAt: input.now.toISOString(),
              leaseExpiresAt: new Date(
                input.now.getTime() +
                  PROVIDER_MEMBERSHIP_PRE_OPERATION_LEASE_MS
              ).toISOString(),
              recovered: false,
            },
          },
        },
        select: {
          id: true,
          billingPeriodEnd: true,
          scheduledFor: true,
          attemptedAt: true,
          status: true,
          paymentId: true,
          paymentOperationId: true,
          metadata: true,
          paymentOperation: {
            select: {
              status: true,
              nextRetryAt: true,
              studioId: true,
              paymentId: true,
              providerBillingAgreementId: true,
              providerAccountId: true,
              type: true,
              operationKey: true,
              attemptCount: true,
            },
          },
        },
      })
    }

    if (input.billingAttemptId) {
      attempt = await tx.membershipBillingAttempt.update({
        where: { id: attempt!.id },
        data: {
          status: "PROCESSING",
          attemptedAt: input.now,
          metadata: {
            ...jsonRecord(attempt!.metadata),
            providerPreOperationClaim: {
              version: 1,
              agreementId: input.agreementId,
              billingPeriodStart: input.billingPeriodStart.toISOString(),
              billingPeriodEnd: input.billingPeriodEnd.toISOString(),
              scheduledFor: input.scheduledFor.toISOString(),
              attemptNumber: input.attemptNumber,
              paymentOperationId: attempt!.paymentOperationId,
              claimedAt: input.now.toISOString(),
              leaseExpiresAt: new Date(
                input.now.getTime() +
                  PROVIDER_MEMBERSHIP_PRE_OPERATION_LEASE_MS
              ).toISOString(),
              recovered: Boolean(input.reclaimStalePreOperation),
            },
          },
        },
        select: {
          id: true,
          billingPeriodEnd: true,
          scheduledFor: true,
          attemptedAt: true,
          status: true,
          paymentId: true,
          paymentOperationId: true,
          metadata: true,
          paymentOperation: {
            select: {
              status: true,
              nextRetryAt: true,
              studioId: true,
              paymentId: true,
              providerBillingAgreementId: true,
              providerAccountId: true,
              type: true,
              operationKey: true,
              attemptCount: true,
            },
          },
        },
      })
    }
    const claimedPlan = await tx.clientBookingPlan.updateMany({
      where: {
        id: input.planId,
        autoRenew: true,
        status: { in: ["active", "pending_payment", "billing"] },
        nextChargeAt: input.scheduledFor,
      },
      data: {
        status: "billing",
        lastBillingAttemptAt: input.now,
        billingFailureMessage: null,
      },
    })
    if (claimedPlan.count !== 1 || !attempt) {
      throw new Error("Provider membership attempt could not claim its plan")
    }
    return { kind: "CLAIMED" as const, billingAttemptId: attempt.id }
  }, { maxWait: 10_000, timeout: 30_000 })
}

export async function chargeProviderNeutralMembershipPeriod(input: {
  agreementId: string
  membershipBillingAttemptId: string
  expectedPeriodStart: Date
  expectedPeriodEnd: Date
  amountMinor: number
  currency: string
  attemptNumber: number
  initialDueWindowHours?: number
  now?: Date
}) {
  const now = input.now || new Date()
  const amountMinor = assertMinorAmount(input.amountMinor)
  const currency = normalizePaymentCurrency(input.currency)
  if (
    !Number.isSafeInteger(input.attemptNumber) ||
    input.attemptNumber < 1 ||
    input.attemptNumber > MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS
  ) {
    throw new Error("Renewal attempt number is invalid")
  }
  const agreement = await db.providerBillingAgreement.findUnique({
    where: { id: input.agreementId },
    include: {
      providerAccount: true,
      providerCustomer: true,
      providerPaymentMethod: true,
      storedPaymentMandate: {
        include: {
          initialPayment: true,
          setupPaymentOperation: {
            select: {
              id: true,
              type: true,
              status: true,
              studioId: true,
              providerAccountId: true,
              providerResourceId: true,
              requestMetadata: true,
              responseMetadata: true,
              credentialVersion: {
                select: { providerAccountId: true },
              },
            },
          },
        },
      },
      clientBookingPlan: true,
    },
  })
  const plan = agreement?.clientBookingPlan
  const mandate = agreement?.storedPaymentMandate
  const method = agreement?.providerPaymentMethod
  if (!agreement || !plan || !mandate || !method) {
    throw new Error("Complete provider-neutral membership authority was not found")
  }
  const releaseFutureBookings = (reason: string, source: string) =>
    releaseUnpaidFutureMembershipReservationBookings({
      studioId: agreement.studioId,
      clientId: plan.clientId,
      planId: plan.id,
      intervalStart: input.expectedPeriodStart,
      intervalEnd: input.expectedPeriodEnd,
      reason,
      source,
    })
  const scheduledAttempt = await db.membershipBillingAttempt.findFirst({
    where: {
      id: input.membershipBillingAttemptId,
      providerBillingAgreementId: agreement.id,
      studioId: agreement.studioId,
      clientId: plan.clientId,
      clientBookingPlanId: plan.id,
      billingPeriodStart: input.expectedPeriodStart,
      attemptNumber: input.attemptNumber,
      status: "PROCESSING",
    },
    select: {
      billingPeriodEnd: true,
      scheduledFor: true,
    },
  })
  if (
    !scheduledAttempt ||
    scheduledAttempt.billingPeriodEnd?.getTime() !==
      input.expectedPeriodEnd.getTime()
  ) {
    throw new Error("Exact processing membership billing attempt was not found")
  }
  assertProviderNeutralRenewalIsDue({
    agreementStatus: agreement.status,
    agreementMode: agreement.billingMode,
    agreementEffectiveFrom: agreement.effectiveFrom,
    planAutoRenew: plan.autoRenew,
    planStatus: plan.status,
    planNextChargeAt: plan.nextChargeAt,
    expectedPeriodStart: input.expectedPeriodStart,
    billingAttemptNumber: input.attemptNumber,
    billingAttemptScheduledFor: scheduledAttempt.scheduledFor,
    initialDueWindowHours: input.initialDueWindowHours,
    now,
  })
  assertStoredPaymentAuthority({
    authority: {
      provider: agreement.providerAccount.provider,
      providerAccountId: agreement.providerAccountId,
      providerAccountScopeId:
        agreement.providerAccount.externalMerchantAccountId,
      studioId: agreement.studioId,
      clientId: plan.clientId,
      providerCustomerRefId: agreement.providerCustomerId,
      externalProviderCustomerId:
        agreement.providerCustomer.externalCustomerId,
      providerPaymentMethodRefId: method.id,
      externalProviderPaymentMethodId: method.externalPaymentMethodId,
      mandateId: mandate.id,
      mandateStatus: mandate.status,
      mandateUsage: mandate.usage,
      consentVersion: mandate.consentVersion,
      termsTextHash: mandate.termsTextHash,
      consentedAt: mandate.consentedAt,
      expiresAt: mandate.expiresAt,
      initialPaymentId: mandate.initialPaymentId,
      initialPaymentStatus: mandate.initialPayment?.status || null,
      initialProviderTransactionId: mandate.initialProviderTransactionId,
      setupPaymentOperationId: mandate.setupPaymentOperationId,
      setupOperation: mandate.setupPaymentOperation
        ? {
            id: mandate.setupPaymentOperation.id,
            type: mandate.setupPaymentOperation.type,
            status: mandate.setupPaymentOperation.status,
            studioId: mandate.setupPaymentOperation.studioId,
            providerAccountId:
              mandate.setupPaymentOperation.providerAccountId,
            providerResourceId:
              mandate.setupPaymentOperation.providerResourceId,
            credentialProviderAccountId:
              mandate.setupPaymentOperation.credentialVersion
                ?.providerAccountId || null,
            requestMetadata: mandate.setupPaymentOperation.requestMetadata,
            responseMetadata: mandate.setupPaymentOperation.responseMetadata,
          }
        : null,
      paymentMethodStatus: method.status,
      paymentMethodReusable: method.reusable,
    },
    expectedProvider: agreement.providerAccount.provider,
    expectedProviderAccountId: agreement.providerAccountId,
    expectedClientId: plan.clientId,
    requiredUsage: "RECURRING",
    now,
  })
  const expectedPeriodEnd = resolveMembershipBillingPeriodEnd({
    billingPeriodStart: input.expectedPeriodStart,
    billingInterval: plan.billingInterval,
    billingIntervalCount: plan.billingIntervalCount,
  })
  if (
    !plan.creditsPerInterval ||
    plan.creditsPerInterval <= 0 ||
    typeof plan.pricePerCycle !== "number" ||
    plan.pricePerCycle <= 0 ||
    (plan.billingInterval !== "week" && plan.billingInterval !== "month") ||
    normalizePaymentCurrency(plan.currency) !== currency ||
    toMinorCurrencyAmount(plan.pricePerCycle, plan.currency) !== amountMinor ||
    !expectedPeriodEnd ||
    expectedPeriodEnd.getTime() !== input.expectedPeriodEnd.getTime()
  ) {
    throw new Error("Membership price, credits, currency, or billing period changed")
  }

  const resolver = getPaymentProviderExecutionResolver()
  const execution = await resolver.resolve({
    providerAccountId: agreement.providerAccountId,
    expectedStudioId: agreement.studioId,
    locationId: plan.locationId,
    purpose: "NEW_PAYMENT",
    requiredCapability: "OFF_SESSION_PAYMENTS",
    now,
  })
  if (!execution.adapter.chargeSavedPaymentMethod) {
    throw new Error("Provider does not support safe saved-method charging")
  }
  const operationKey = [
    "membership-renewal",
    plan.id,
    input.expectedPeriodStart.toISOString(),
    `attempt-${input.attemptNumber}`,
  ].join(":")
  const renewalAuthoritySnapshot = {
    schemaVersion: 1,
    studioId: agreement.studioId,
    clientId: plan.clientId,
    planId: plan.id,
    locationId: plan.locationId,
    creditsPerInterval: plan.creditsPerInterval,
    billingInterval: plan.billingInterval,
    billingIntervalCount: plan.billingIntervalCount,
    agreementId: agreement.id,
    agreementVersion: agreement.version,
    agreementEffectiveFrom:
      agreement.effectiveFrom?.toISOString() || null,
    agreementEffectiveUntil:
      agreement.effectiveUntil?.toISOString() || null,
    agreementCurrentPeriodStart:
      agreement.currentPeriodStart?.toISOString() || null,
    agreementCurrentPeriodEnd:
      agreement.currentPeriodEnd?.toISOString() || null,
    providerAccountId: agreement.providerAccountId,
    provider: agreement.providerAccount.provider,
    accountScopeId: agreement.providerAccount.externalMerchantAccountId,
    credentialVersionId: execution.credentialVersionId,
    providerCustomerId: agreement.providerCustomerId,
    externalCustomerId: agreement.providerCustomer.externalCustomerId,
    providerPaymentMethodId: method.id,
    externalPaymentMethodId: method.externalPaymentMethodId,
    storedPaymentMandateId: mandate.id,
    mandateUsage: mandate.usage,
    externalMandateId: mandate.externalMandateId,
    mandateConsentVersion: mandate.consentVersion,
    mandateConsentSource: mandate.consentSource,
    mandateTermsUrl: mandate.termsUrl,
    mandateTermsTextHash: mandate.termsTextHash,
    mandateConsentedAt: mandate.consentedAt?.toISOString() || null,
    mandateExpiresAt: mandate.expiresAt?.toISOString() || null,
    initialPaymentId: mandate.initialPaymentId,
    initialProviderTransactionId: mandate.initialProviderTransactionId,
    setupPaymentOperationId: mandate.setupPaymentOperationId,
    setupProviderResourceId:
      mandate.setupPaymentOperation?.providerResourceId || null,
    amountMinor,
    currency,
    periodStart: input.expectedPeriodStart.toISOString(),
    periodEnd: input.expectedPeriodEnd.toISOString(),
    attemptNumber: input.attemptNumber,
  } satisfies Prisma.InputJsonObject
  const requestFingerprint = createHash("sha256")
    .update(JSON.stringify({
      authority: renewalAuthoritySnapshot,
    }))
    .digest("hex")
  const idempotencyKey = `current_${createHash("sha256").update(operationKey).digest("hex")}`
  const paymentId = `provider_membership_${createHash("sha256").update(operationKey).digest("hex").slice(0, 32)}`

  const operation = await db.$transaction(async (tx) => {
    // Multiple app instances can resume the same durable PROCESSING billing
    // attempt after a crash. Serialize the deterministic operation/payment
    // reservation before checking for an existing row so every contender
    // converges on the same operation instead of one losing on Payment.id.
    const reservationLockKey = [
      "provider-membership-renewal-reservation",
      agreement.studioId,
      operationKey,
    ].join(":")
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${reservationLockKey}, 0))::text AS "lockAcquired"`
    )
    const billingAttempt = await tx.membershipBillingAttempt.findFirst({
      where: {
        id: input.membershipBillingAttemptId,
        studioId: agreement.studioId,
        clientId: plan.clientId,
        clientBookingPlanId: plan.id,
        billingPeriodStart: input.expectedPeriodStart,
        attemptNumber: input.attemptNumber,
        status: "PROCESSING",
      },
      select: {
        id: true,
        paymentId: true,
        paymentOperationId: true,
        providerBillingAgreementId: true,
      },
    })
    if (!billingAttempt) {
      throw new Error("Exact processing membership billing attempt was not found")
    }
    const existing = await tx.paymentOperation.findFirst({
      where: {
        studioId: agreement.studioId,
        operationKey,
      },
    })
    if (existing) {
      if (existing.providerAccountId !== agreement.providerAccountId) {
        throw new Error(
          "Recurring payment attempt is already pinned to a different provider account"
        )
      }
      if (existing.requestFingerprint !== requestFingerprint) {
        throw new Error("Recurring payment replay does not match the original request")
      }
      return existing
    }
    const activeAccount = await tx.paymentProviderAccount.findFirst({
      where: {
        id: agreement.providerAccountId,
        studioId: agreement.studioId,
        ownership: "STUDIO_OWNED",
        status: "ACTIVE",
        acceptsNewPayments: true,
      },
      select: { id: true },
    })
    const activeCredential = await tx.paymentProviderCredentialVersion.findFirst({
      where: {
        id: execution.credentialVersionId,
        providerAccountId: agreement.providerAccountId,
        status: "ACTIVE",
        validFrom: { lte: now },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: { id: true },
    })
    if (!activeAccount || !activeCredential) {
      throw new Error("Provider account changed before the renewal was reserved")
    }
    await tx.payment.create({
      data: {
        id: paymentId,
        studioId: agreement.studioId,
        clientId: plan.clientId,
        amount: amountMinor,
        amountMinor,
        currency,
        status: "PENDING",
        // The generated Prisma client may lag this additive enum until the SQL
        // rollout regenerates it; the migration already defines MEMBERSHIP.
        origin: "MEMBERSHIP" as never,
        collectionMethod: "CARD_ON_FILE",
        description: `${plan.title} membership renewal`,
        provider: agreement.providerAccount.provider,
        providerAccountId: agreement.providerAccountId,
        locationId: plan.locationId,
        providerCustomerRefId: agreement.providerCustomerId,
        providerPaymentMethodRefId: method.id,
      },
    })
    const created = await tx.paymentOperation.create({
      data: {
        providerAccountId: agreement.providerAccountId,
        credentialVersionId: execution.credentialVersionId,
        providerBillingAgreementId: agreement.id,
        studioId: agreement.studioId,
        paymentId,
        operationKey,
        type: "CHARGE_SAVED_METHOD",
        status: "RESERVED",
        requestFingerprint,
        idempotencyKey,
        amountMinor,
        currency,
        requestMetadata: {
          periodStart: input.expectedPeriodStart.toISOString(),
          periodEnd: input.expectedPeriodEnd.toISOString(),
          attemptNumber: input.attemptNumber,
          authority: renewalAuthoritySnapshot,
        },
      },
    })
    await tx.membershipBillingAttempt.update({
      where: { id: billingAttempt.id },
      data: {
        paymentId,
        paymentOperationId: created.id,
        providerBillingAgreementId: agreement.id,
      },
    })
    return created
  })
  if (operation.paymentId !== paymentId) {
    throw new Error("Recurring payment operation is attached to a different Payment")
  }
  const settlementContext: ProviderMembershipSettlementContext = {
    agreementId: agreement.id,
    membershipBillingAttemptId: input.membershipBillingAttemptId,
    studioId: agreement.studioId,
    clientId: plan.clientId,
    planId: plan.id,
    providerAccountId: agreement.providerAccountId,
    provider: agreement.providerAccount.provider,
    accountScopeId: agreement.providerAccount.externalMerchantAccountId,
    paymentId,
    paymentOperationId: operation.id,
    amountMinor,
    currency,
    credits: plan.creditsPerInterval,
    intervalStart: input.expectedPeriodStart,
    intervalEnd: input.expectedPeriodEnd,
    attemptNumber: input.attemptNumber,
  }
  if (operation.status !== "RESERVED" && operation.status !== "RETRYABLE_FAILED") {
    const settlement =
      operation.status === "SUCCEEDED"
        ? await completeProviderMembershipEntitlement(
            settlementContext,
            operation.completedAt || now
          )
        : null
    return {
      operationId: operation.id,
      paymentId,
      status: operation.status,
      replay: true,
      settlement,
    }
  }
  let boundaryExecution: typeof execution | null = null
  let boundaryExecutionFailure: string | null = null
  try {
    // Re-read the pinned credential from the vault before taking the atomic
    // database claim. This catches OAuth/access-token expiry that is not
    // necessarily represented by the credential row itself.
    boundaryExecution = await resolver.resolve({
      providerAccountId: agreement.providerAccountId,
      credentialVersionId: execution.credentialVersionId,
      expectedStudioId: agreement.studioId,
      locationId: plan.locationId,
      purpose: "NEW_PAYMENT",
      requiredCapability: "OFF_SESSION_PAYMENTS",
      now: new Date(),
    })
  } catch (error) {
    boundaryExecutionFailure =
      error instanceof Error
        ? error.message.slice(0, 500)
        : "Pinned provider execution is unavailable"
  }
  const authorityLockKey = providerPaymentMethodAuthorityLockKey({
    providerAccountId: agreement.providerAccountId,
    externalPaymentMethodId: method.externalPaymentMethodId,
  })
  const preWriteClaim = await db.$transaction(async (tx) => {
    // Payment-method invalidation takes this advisory lock before revoking the
    // method, mandate, agreements, and plans. It must be first here too so a
    // durable invalidation either wins completely or is observed before the
    // provider-write boundary.
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${authorityLockKey}, 0))::text AS "lockAcquired"`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentProviderAccount" WHERE id = ${agreement.providerAccountId} AND "studioId" = ${agreement.studioId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${plan.id} AND "studioId" = ${agreement.studioId} AND "clientId" = ${plan.clientId} FOR UPDATE`
    )
    // Cancellation takes the same plan -> all-agreements -> operation order.
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "clientBookingPlanId" = ${plan.id} AND "studioId" = ${agreement.studioId} ORDER BY id FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "MembershipBillingAttempt" WHERE id = ${input.membershipBillingAttemptId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE "providerBillingAgreementId" = ${agreement.id} AND type = CAST('CHARGE_SAVED_METHOD' AS "PaymentOperationType") AND status IN (CAST('RESERVED' AS "PaymentOperationStatus"), CAST('IN_PROGRESS' AS "PaymentOperationStatus"), CAST('REQUIRES_ACTION' AS "PaymentOperationStatus"), CAST('RETRYABLE_FAILED' AS "PaymentOperationStatus"), CAST('OUTCOME_UNKNOWN' AS "PaymentOperationStatus")) ORDER BY id FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${operation.id} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentProviderCredentialVersion" WHERE id = ${execution.credentialVersionId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderCustomer" WHERE id = ${agreement.providerCustomerId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderPaymentMethod" WHERE id = ${method.id} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "StoredPaymentMandate" WHERE id = ${mandate.id} FOR UPDATE`
    )
    if (mandate.initialPaymentId) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${mandate.initialPaymentId} FOR UPDATE`
      )
    }
    if (mandate.setupPaymentOperationId) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${mandate.setupPaymentOperationId} FOR UPDATE`
      )
    }
    // Capture time only after every coordination lock is held. Credential,
    // agreement, mandate, and retry-window expiry are therefore checked at
    // the actual last safe point rather than when lock acquisition began.
    const preWriteCheckedAt = new Date()

    const [
      currentOperation,
      currentPayment,
      currentAttempt,
      currentPlan,
      currentAgreement,
      agreementHistory,
      currentAccount,
      currentCredential,
      currentCustomer,
      currentMethod,
      currentMandate,
      invalidatingMethodEvents,
      conflictingOperation,
    ] = await Promise.all([
      tx.paymentOperation.findUnique({ where: { id: operation.id } }),
      tx.payment.findUnique({ where: { id: paymentId } }),
      tx.membershipBillingAttempt.findUnique({
        where: { id: input.membershipBillingAttemptId },
      }),
      tx.clientBookingPlan.findUnique({ where: { id: plan.id } }),
      tx.providerBillingAgreement.findUnique({ where: { id: agreement.id } }),
      tx.providerBillingAgreement.findMany({
        where: {
          clientBookingPlanId: plan.id,
          studioId: agreement.studioId,
        },
        orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        select: {
          id: true,
          version: true,
          billingMode: true,
          status: true,
          externalSubscriptionId: true,
          cancelAtPeriodEnd: true,
        },
      }),
      tx.paymentProviderAccount.findUnique({
        where: { id: agreement.providerAccountId },
        include: {
          credentialVersions: {
            where: {
              status: "ACTIVE",
              validFrom: { lte: preWriteCheckedAt },
              revokedAt: null,
              OR: [
                { expiresAt: null },
                { expiresAt: { gt: preWriteCheckedAt } },
              ],
            },
            select: {
              id: true,
              authScheme: true,
              status: true,
              validFrom: true,
              expiresAt: true,
              revokedAt: true,
            },
          },
          capabilities: {
            where: {
              capability: { in: ["SAVED_PAYMENT_METHODS", "OFF_SESSION_PAYMENTS"] },
              status: "AVAILABLE",
            },
            select: { capability: true },
          },
        },
      }),
      tx.paymentProviderCredentialVersion.findUnique({
        where: { id: execution.credentialVersionId },
      }),
      tx.providerCustomer.findUnique({
        where: { id: agreement.providerCustomerId },
      }),
      tx.providerPaymentMethod.findUnique({ where: { id: method.id } }),
      tx.storedPaymentMandate.findUnique({
        where: { id: mandate.id },
        include: {
          initialPayment: {
            include: {
              refunds: {
                where: { status: { notIn: ["FAILED", "CANCELED"] } },
                select: { id: true },
              },
              paymentOperations: {
                where: {
                  type: "CREATE_PAYMENT",
                  status: "SUCCEEDED",
                  credentialVersionId: { not: null },
                },
                include: {
                  credentialVersion: {
                    select: { providerAccountId: true },
                  },
                },
              },
            },
          },
          setupPaymentOperation: {
            select: {
              id: true,
              type: true,
              status: true,
              studioId: true,
              providerAccountId: true,
              providerResourceId: true,
              requestMetadata: true,
              responseMetadata: true,
              credentialVersion: {
                select: { providerAccountId: true },
              },
            },
          },
        },
      }),
      tx.providerWebhookEvent.findMany({
        where: {
          providerAccountId: agreement.providerAccountId,
          AND: [
            {
              payload: {
                path: ["_current", "resourceType"],
                equals: "PAYMENT_METHOD",
              },
            },
            {
              payload: {
                path: ["_current", "resourceId"],
                equals: method.externalPaymentMethodId,
              },
            },
          ],
        },
        select: { payload: true, eventType: true },
      }),
      tx.paymentOperation.findFirst({
        where: {
          id: { not: operation.id },
          providerBillingAgreementId: agreement.id,
          type: "CHARGE_SAVED_METHOD",
          status: {
            in: [
              "RESERVED",
              "IN_PROGRESS",
              "REQUIRES_ACTION",
              "RETRYABLE_FAILED",
              "OUTCOME_UNKNOWN",
            ],
          },
        },
        select: { id: true },
      }),
    ])

    if (
      currentOperation &&
      !new Set(["RESERVED", "RETRYABLE_FAILED"]).has(currentOperation.status)
    ) {
      return { kind: "REPLAY" as const, operation: currentOperation }
    }

    const cancellationWon = Boolean(
      currentPlan &&
        currentAgreement &&
        (!currentPlan.autoRenew ||
          currentPlan.status === "ending" ||
          currentPlan.status === "cancelled" ||
          currentAgreement.cancelAtPeriodEnd ||
          currentAgreement.canceledAt)
    )
    const closeUnsafePreWrite = async (reason: string) => {
      const failureMessage = cancellationWon
        ? "Membership renewal was cancelled before the payment provider was called. No charge was attempted."
        : "Membership renewal authority changed before the provider write. No charge was attempted; automatic renewal requires review."
      await tx.payment.updateMany({
        where: {
          id: paymentId,
          studioId: agreement.studioId,
          status: { in: ["PENDING", "PROCESSING"] },
        },
        data: { status: "FAILED", failureMessage },
      })
      await tx.paymentOperation.updateMany({
        where: {
          id: operation.id,
          status: { in: ["RESERVED", "RETRYABLE_FAILED"] },
        },
        data: {
          status: "CANCELED",
          completedAt: preWriteCheckedAt,
          lastErrorCode: "MEMBERSHIP_AUTHORITY_CHANGED_BEFORE_WRITE",
          lastErrorMessage: reason.slice(0, 500),
        },
      })
      await tx.membershipBillingAttempt.updateMany({
        where: {
          id: input.membershipBillingAttemptId,
          studioId: agreement.studioId,
          clientId: plan.clientId,
          clientBookingPlanId: plan.id,
          status: "PROCESSING",
        },
        data: {
          status: "SKIPPED",
          completedAt: preWriteCheckedAt,
          retryDecision: cancellationWon
            ? null
            : "MANUAL_REVIEW_REQUIRED",
          metadata: {
            ...jsonRecord(currentAttempt?.metadata),
            providerPreWriteRejection: {
              reason: reason.slice(0, 500),
              rejectedAt: preWriteCheckedAt.toISOString(),
              providerCallAttempted: false,
            },
          },
        },
      })
      await tx.clientBookingPlan.updateMany({
        where: {
          id: plan.id,
          studioId: agreement.studioId,
          clientId: plan.clientId,
          autoRenew: true,
          status: { notIn: ["ending", "cancelled"] },
        },
        data: {
          status: "manual_review",
          autoRenew: false,
          nextChargeAt: null,
          failedBillingAt: preWriteCheckedAt,
          lastBillingAttemptAt: preWriteCheckedAt,
          billingFailureMessage: failureMessage,
        },
      })
      await tx.providerBillingAgreement.updateMany({
        where: {
          id: agreement.id,
          studioId: agreement.studioId,
          status: "ACTIVE",
        },
        data: { status: "PAUSED" },
      })
      return {
        kind: "UNSAFE" as const,
        status: "CANCELED" as const,
        cancellationWon,
      }
    }

    if (
      !currentOperation ||
      !currentPayment ||
      !currentAttempt ||
      !currentPlan ||
      !currentAgreement ||
      !currentAccount ||
      !currentCredential ||
      !currentCustomer ||
      !currentMethod ||
      !currentMandate
    ) {
      return closeUnsafePreWrite("Pinned renewal authority is incomplete")
    }

    let assertionFailure: string | null = null
    try {
      assertRecurringAgreementShape({
        billingMode: currentAgreement.billingMode,
        providerAccountId: currentAgreement.providerAccountId,
        providerCustomerRefId: currentAgreement.providerCustomerId,
        providerPaymentMethodRefId:
          currentAgreement.providerPaymentMethodId,
        storedPaymentMandateId: currentAgreement.storedPaymentMandateId,
        externalSubscriptionId: currentAgreement.externalSubscriptionId,
      })
      assertProviderNeutralRenewalIsDue({
        agreementStatus: currentAgreement.status,
        agreementMode: currentAgreement.billingMode,
        agreementEffectiveFrom: currentAgreement.effectiveFrom,
        planAutoRenew: currentPlan.autoRenew,
        planStatus: currentPlan.status,
        planNextChargeAt: currentPlan.nextChargeAt,
        expectedPeriodStart: input.expectedPeriodStart,
        billingAttemptNumber: input.attemptNumber,
        billingAttemptScheduledFor: currentAttempt.scheduledFor,
        initialDueWindowHours: input.initialDueWindowHours,
        now: preWriteCheckedAt,
      })
      assertStoredPaymentAuthority({
        authority: {
          provider: currentAccount.provider,
          providerAccountId: currentAgreement.providerAccountId,
          providerAccountScopeId: currentAccount.externalMerchantAccountId,
          studioId: currentAgreement.studioId,
          clientId: currentPlan.clientId,
          providerCustomerRefId: currentAgreement.providerCustomerId,
          externalProviderCustomerId: currentCustomer.externalCustomerId,
          providerPaymentMethodRefId: currentMethod.id,
          externalProviderPaymentMethodId:
            currentMethod.externalPaymentMethodId,
          mandateId: currentMandate.id,
          mandateStatus: currentMandate.status,
          mandateUsage: currentMandate.usage,
          consentVersion: currentMandate.consentVersion,
          termsTextHash: currentMandate.termsTextHash,
          consentedAt: currentMandate.consentedAt,
          expiresAt: currentMandate.expiresAt,
          initialPaymentId: currentMandate.initialPaymentId,
          initialPaymentStatus:
            currentMandate.initialPayment?.status || null,
          initialProviderTransactionId:
            currentMandate.initialProviderTransactionId,
          setupPaymentOperationId:
            currentMandate.setupPaymentOperationId,
          setupOperation: currentMandate.setupPaymentOperation
            ? {
                id: currentMandate.setupPaymentOperation.id,
                type: currentMandate.setupPaymentOperation.type,
                status: currentMandate.setupPaymentOperation.status,
                studioId: currentMandate.setupPaymentOperation.studioId,
                providerAccountId:
                  currentMandate.setupPaymentOperation.providerAccountId,
                providerResourceId:
                  currentMandate.setupPaymentOperation.providerResourceId,
                credentialProviderAccountId:
                  currentMandate.setupPaymentOperation.credentialVersion
                    ?.providerAccountId || null,
                requestMetadata:
                  currentMandate.setupPaymentOperation.requestMetadata,
                responseMetadata:
                  currentMandate.setupPaymentOperation.responseMetadata,
              }
            : null,
          paymentMethodStatus: currentMethod.status,
          paymentMethodReusable: currentMethod.reusable,
        },
        expectedProvider: agreement.providerAccount.provider,
        expectedProviderAccountId: agreement.providerAccountId,
        expectedClientId: plan.clientId,
        requiredUsage: "RECURRING",
        now: preWriteCheckedAt,
      })
    } catch (error) {
      assertionFailure =
        error instanceof Error ? error.message : "Renewal authority is unsafe"
    }
    assertionFailure ||= boundaryExecutionFailure

    const activeCapabilities = new Set(
      currentAccount.capabilities.map((entry) => entry.capability)
    )
    const authorityResolution =
      resolveSingleProviderBillingAuthority(agreementHistory)
    const requestMetadata = authorityJsonRecord(
      currentOperation.requestMetadata
    )
    const storedAuthoritySnapshot = authorityJsonRecord(
      requestMetadata?.authority
    )
    const expectedPeriodEnd = resolveMembershipBillingPeriodEnd({
      billingPeriodStart: input.expectedPeriodStart,
      billingInterval: currentPlan.billingInterval,
      billingIntervalCount: currentPlan.billingIntervalCount,
    })
    const initialPayment = currentMandate.initialPayment
    const exactInitialPaymentProof = initialPayment
      ? initialPayment.id === currentMandate.initialPaymentId &&
        initialPayment.studioId === agreement.studioId &&
        initialPayment.clientId === plan.clientId &&
        initialPayment.provider === currentAccount.provider &&
        initialPayment.providerAccountId === agreement.providerAccountId &&
        initialPayment.providerTransactionId ===
          currentMandate.initialProviderTransactionId &&
        initialPayment.status === "SUCCEEDED" &&
        initialPayment.providerCustomerRefId === currentCustomer.id &&
        initialPayment.providerPaymentMethodRefId === currentMethod.id &&
        initialPayment.refunds.length === 0 &&
        initialPayment.paymentOperations.length === 1 &&
        initialPayment.paymentOperations[0]?.providerAccountId ===
          agreement.providerAccountId &&
        initialPayment.paymentOperations[0]?.studioId === agreement.studioId &&
        initialPayment.paymentOperations[0]?.providerResourceId ===
          currentMandate.initialProviderTransactionId &&
        initialPayment.paymentOperations[0]?.credentialVersion
          ?.providerAccountId === agreement.providerAccountId
      : currentMandate.initialPaymentId === null &&
        currentMandate.initialProviderTransactionId === null
    const invalidated = invalidatingMethodEvents.some((event) =>
      providerPaymentMethodWebhookInvalidatesAuthority({
        payload: event.payload,
        eventType: event.eventType,
        externalPaymentMethodId: method.externalPaymentMethodId,
      })
    )
    const accessTokenExpiresAt =
      boundaryExecution?.context.credentials.accessTokenExpiresAt
    const accessTokenIsCurrent =
      !accessTokenExpiresAt ||
      (Number.isFinite(Date.parse(accessTokenExpiresAt)) &&
        Date.parse(accessTokenExpiresAt) > preWriteCheckedAt.getTime())

    const exactIdentity =
      Boolean(boundaryExecution?.adapter.chargeSavedPaymentMethod) &&
      accessTokenIsCurrent &&
      !assertionFailure &&
      authorityResolution.kind === "EXACT" &&
      authorityResolution.authority.id === agreement.id &&
      currentOperation.studioId === agreement.studioId &&
      currentOperation.providerAccountId === agreement.providerAccountId &&
      currentOperation.providerBillingAgreementId === agreement.id &&
      currentOperation.credentialVersionId === execution.credentialVersionId &&
      currentOperation.paymentId === paymentId &&
      currentOperation.operationKey === operationKey &&
      currentOperation.type === "CHARGE_SAVED_METHOD" &&
      currentOperation.requestFingerprint === requestFingerprint &&
      currentOperation.idempotencyKey === idempotencyKey &&
      currentOperation.amountMinor === amountMinor &&
      normalizePaymentCurrency(currentOperation.currency || "") === currency &&
      currentOperation.providerResourceId === null &&
      currentOperation.completedAt === null &&
      canonicalJson(storedAuthoritySnapshot) ===
        canonicalJson(renewalAuthoritySnapshot) &&
      currentPayment.studioId === agreement.studioId &&
      currentPayment.clientId === plan.clientId &&
      (currentPayment.status === "PENDING" ||
        (currentOperation.status === "RETRYABLE_FAILED" &&
          currentPayment.status === "FAILED")) &&
      String(currentPayment.origin) === "MEMBERSHIP" &&
      currentPayment.collectionMethod === "CARD_ON_FILE" &&
      currentPayment.provider === agreement.providerAccount.provider &&
      currentPayment.providerAccountId === agreement.providerAccountId &&
      currentPayment.providerCustomerRefId === agreement.providerCustomerId &&
      currentPayment.providerPaymentMethodRefId === method.id &&
      currentPayment.locationId === plan.locationId &&
      currentPayment.amount === amountMinor &&
      currentPayment.amountMinor === amountMinor &&
      normalizePaymentCurrency(currentPayment.currency) === currency &&
      currentPayment.providerTransactionId === null &&
      currentPayment.providerChargeId === null &&
      currentAttempt.studioId === agreement.studioId &&
      currentAttempt.clientId === plan.clientId &&
      currentAttempt.clientBookingPlanId === plan.id &&
      currentAttempt.providerBillingAgreementId === agreement.id &&
      currentAttempt.paymentId === paymentId &&
      currentAttempt.paymentOperationId === operation.id &&
      currentAttempt.status === "PROCESSING" &&
      currentAttempt.attemptNumber === input.attemptNumber &&
      currentAttempt.billingPeriodStart.getTime() ===
        input.expectedPeriodStart.getTime() &&
      currentAttempt.billingPeriodEnd?.getTime() ===
        input.expectedPeriodEnd.getTime() &&
      currentAttempt.scheduledFor.getTime() ===
        scheduledAttempt.scheduledFor.getTime() &&
      currentPlan.id === plan.id &&
      currentPlan.studioId === agreement.studioId &&
      currentPlan.clientId === plan.clientId &&
      currentPlan.kind === "MEMBERSHIP" &&
      currentPlan.stripeProcessor === "PROVIDER_NEUTRAL" &&
      currentPlan.stripeSubscriptionId === null &&
      currentPlan.stripeConnectedAccountId === null &&
      currentPlan.cancelledAt === null &&
      currentPlan.locationId === plan.locationId &&
      currentPlan.creditsPerInterval === plan.creditsPerInterval &&
      currentPlan.pricePerCycle === plan.pricePerCycle &&
      currentPlan.billingInterval === plan.billingInterval &&
      currentPlan.billingIntervalCount === plan.billingIntervalCount &&
      normalizePaymentCurrency(currentPlan.currency) === currency &&
      toMinorCurrencyAmount(currentPlan.pricePerCycle || 0, currentPlan.currency) ===
        amountMinor &&
      expectedPeriodEnd?.getTime() === input.expectedPeriodEnd.getTime() &&
      currentAgreement.version === agreement.version &&
      currentAgreement.studioId === agreement.studioId &&
      currentAgreement.clientBookingPlanId === plan.id &&
      currentAgreement.providerAccountId === agreement.providerAccountId &&
      currentAgreement.providerCustomerId === agreement.providerCustomerId &&
      currentAgreement.providerPaymentMethodId === method.id &&
      currentAgreement.storedPaymentMandateId === mandate.id &&
      currentAgreement.billingMode === "CURRENT_SCHEDULED" &&
      currentAgreement.status === "ACTIVE" &&
      !currentAgreement.cancelAtPeriodEnd &&
      currentAgreement.canceledAt === null &&
      currentAgreement.externalSubscriptionId === null &&
      currentAgreement.vaultSubscriberId === null &&
      currentAgreement.vaultBundleSubscriptionId === null &&
      currentAgreement.currentPeriodStart?.getTime() ===
        agreement.currentPeriodStart?.getTime() &&
      currentAgreement.currentPeriodEnd?.getTime() ===
        agreement.currentPeriodEnd?.getTime() &&
      currentAgreement.effectiveFrom?.getTime() ===
        agreement.effectiveFrom?.getTime() &&
      currentAgreement.effectiveUntil?.getTime() ===
        agreement.effectiveUntil?.getTime() &&
      (!currentAgreement.effectiveUntil ||
        currentAgreement.effectiveUntil > preWriteCheckedAt) &&
      currentAccount.studioId === agreement.studioId &&
      currentAccount.provider === agreement.providerAccount.provider &&
      currentAccount.externalMerchantAccountId ===
        agreement.providerAccount.externalMerchantAccountId &&
      boundaryExecution?.context.account.providerAccountId === currentAccount.id &&
      boundaryExecution.context.account.provider === currentAccount.provider &&
      boundaryExecution.context.account.accountScopeId ===
        currentAccount.externalMerchantAccountId &&
      boundaryExecution.context.account.externalMerchantAccountId ===
        currentAccount.externalMerchantAccountId &&
      boundaryExecution.context.account.studioId === agreement.studioId &&
      boundaryExecution.context.account.locationId === plan.locationId &&
      currentAccount.ownership === "STUDIO_OWNED" &&
      boundaryExecution.context.account.ownership === currentAccount.ownership &&
      currentAccount.connectionType !== "LEGACY_CONNECT" &&
      boundaryExecution.context.account.connectionType ===
        currentAccount.connectionType &&
      boundaryExecution.context.account.environment === currentAccount.environment &&
      currentAccount.status === "ACTIVE" &&
      currentAccount.acceptsNewPayments &&
      currentAccount.disabledAt === null &&
      !providerAccountRetirementBlocksExecution(currentAccount.metadata) &&
      paymentProviderAccountHasUsableCredential(
        currentAccount,
        preWriteCheckedAt
      ) &&
      currentAccount.credentialVersions.length === 1 &&
      currentAccount.credentialVersions[0]?.id === execution.credentialVersionId &&
      activeCapabilities.has("SAVED_PAYMENT_METHODS") &&
      activeCapabilities.has("OFF_SESSION_PAYMENTS") &&
      currentCredential.providerAccountId === agreement.providerAccountId &&
      currentCredential.credentialRef ===
        boundaryExecution.context.account.credentialRef &&
      currentCredential.version ===
        boundaryExecution.context.account.credentialVersion &&
      canonicalJson(currentCredential.publicConfig) ===
        canonicalJson(boundaryExecution.context.account.publicConfig || null) &&
      currentCredential.status === "ACTIVE" &&
      currentCredential.validFrom <= preWriteCheckedAt &&
      (!currentCredential.expiresAt ||
        currentCredential.expiresAt > preWriteCheckedAt) &&
      currentCredential.revokedAt === null &&
      currentCustomer.providerAccountId === agreement.providerAccountId &&
      currentCustomer.studioId === agreement.studioId &&
      currentCustomer.clientId === plan.clientId &&
      currentCustomer.externalCustomerId ===
        agreement.providerCustomer.externalCustomerId &&
      currentCustomer.status === "ACTIVE" &&
      currentMethod.providerAccountId === agreement.providerAccountId &&
      currentMethod.providerCustomerId === currentCustomer.id &&
      currentMethod.studioId === agreement.studioId &&
      currentMethod.clientId === plan.clientId &&
      currentMethod.externalPaymentMethodId ===
        method.externalPaymentMethodId &&
      currentMethod.status === "ACTIVE" &&
      currentMethod.reusable &&
      currentMethod.revokedAt === null &&
      currentMethod.deletedAt === null &&
      currentMandate.providerAccountId === agreement.providerAccountId &&
      currentMandate.providerCustomerId === currentCustomer.id &&
      currentMandate.providerPaymentMethodId === currentMethod.id &&
      currentMandate.studioId === agreement.studioId &&
      currentMandate.clientId === plan.clientId &&
      currentMandate.status === "ACTIVE" &&
      currentMandate.usage === mandate.usage &&
      currentMandate.externalMandateId === mandate.externalMandateId &&
      currentMandate.consentVersion === mandate.consentVersion &&
      currentMandate.consentSource === mandate.consentSource &&
      currentMandate.termsUrl === mandate.termsUrl &&
      currentMandate.termsTextHash === mandate.termsTextHash &&
      currentMandate.consentedAt?.getTime() ===
        mandate.consentedAt?.getTime() &&
      currentMandate.expiresAt?.getTime() === mandate.expiresAt?.getTime() &&
      currentMandate.initialPaymentId === mandate.initialPaymentId &&
      currentMandate.initialProviderTransactionId ===
        mandate.initialProviderTransactionId &&
      currentMandate.setupPaymentOperationId ===
        mandate.setupPaymentOperationId &&
      currentMandate.revokedAt === null &&
      currentMandate.supersededById === null &&
      exactInitialPaymentProof &&
      !invalidated &&
      !conflictingOperation

    if (!exactIdentity || !boundaryExecution) {
      return closeUnsafePreWrite(
        assertionFailure ||
          "Pinned membership, payment, provider, or stored-method authority changed"
      )
    }

    const providerAttemptNumber = currentOperation.attemptCount + 1
    const providerWriteLeaseOwner = `membership:${randomUUID()}`
    if (currentPayment.status === "FAILED") {
      await tx.payment.update({
        where: { id: currentPayment.id },
        data: { status: "PENDING", failureMessage: null },
      })
    }
    await tx.paymentOperationAttempt.create({
      data: {
        operationId: currentOperation.id,
        attemptNumber: providerAttemptNumber,
        status: "IN_PROGRESS",
      },
    })
    const claimedOperation = await tx.paymentOperation.update({
      where: { id: currentOperation.id },
      data: {
        status: "IN_PROGRESS",
        attemptCount: providerAttemptNumber,
        lastAttemptAt: preWriteCheckedAt,
        leaseOwner: providerWriteLeaseOwner,
        leaseExpiresAt: new Date(
          preWriteCheckedAt.getTime() + PROVIDER_MEMBERSHIP_WRITE_LEASE_MS
        ),
        lastErrorCode: null,
        lastErrorMessage: null,
      },
    })
    return {
      kind: "CLAIMED" as const,
      operation: claimedOperation,
      execution: boundaryExecution,
      leaseOwner: providerWriteLeaseOwner,
    }
  }, { maxWait: 10_000, timeout: 30_000 })

  if (preWriteClaim.kind === "UNSAFE") {
    const releasedFutureBookingIds = await releaseFutureBookings(
      "Membership renewal authority changed before the payment provider was called.",
      "provider_membership_pre_write_authority_changed"
    )
    if (!preWriteClaim.cancellationWon) {
      await sendMembershipDunningMemberNotification(
        input.membershipBillingAttemptId
      )
    }
    return {
      operationId: operation.id,
      paymentId,
      status: preWriteClaim.status,
      replay: false,
      settlement: null,
      releasedFutureBookingIds,
    }
  }
  if (preWriteClaim.kind === "REPLAY") {
    const currentOperation = preWriteClaim.operation
    const settlement =
      currentOperation?.status === "SUCCEEDED"
        ? await completeProviderMembershipEntitlement(
            settlementContext,
            currentOperation.completedAt || new Date()
          )
        : null
    return {
      operationId: operation.id,
      paymentId,
      status: currentOperation?.status || operation.status,
      replay: true,
      settlement,
    }
  }
  const claimed = preWriteClaim.operation
  const claimedExecution = preWriteClaim.execution
  const claimedLeaseOwner = preWriteClaim.leaseOwner

  let result: ReturnType<typeof assertSavedMethodChargeResult>
  try {
    result = assertSavedMethodChargeResult({
      // IN_PROGRESS is the durable provider-write boundary. There are no
      // database reads or mutable authority checks between the committed claim
      // above and this exact adapter call.
      result: await claimedExecution.adapter.chargeSavedPaymentMethod!(claimedExecution.context, {
        localPaymentId: paymentId,
        amountMinor,
        currency,
        idempotencyKey,
        description: `${plan.title} membership renewal`,
        customerId: agreement.providerCustomer.externalCustomerId,
        paymentMethodId: method.externalPaymentMethodId,
        mandateId: mandate.externalMandateId || mandate.initialProviderTransactionId,
        storedCredentialUsage: "RECURRING",
        returnUrl: "https://thecurrent.app/payments/renewal",
        metadata: {
          type: "membership_rebill",
          studioId: agreement.studioId,
          clientId: plan.clientId,
          bookingPlanId: plan.id,
          agreementId: agreement.id,
          // The payment adapters recognise an automated renewal by this key:
          // without it a declined renewal reads as "customer action needed"
          // and skips the retries and the member's update-card email.
          providerBillingAgreementId: agreement.id,
          paymentId,
          periodStart: input.expectedPeriodStart.toISOString(),
        },
      }),
      provider: agreement.providerAccount.provider,
      accountScopeId: agreement.providerAccount.externalMerchantAccountId,
      amountMinor,
      currency,
    })
  } catch (error) {
    if (isDefinitiveProviderPaymentFailure(error)) {
      const providerRecordedAt = new Date()
      const failureCode = error.failureCode || "PROVIDER_REQUEST_REJECTED"
      const failureMessage = error.message.slice(0, 500)
      const recordedFailure = await db.$transaction(async (tx) => {
        const ownsLease = await ownsProviderMembershipWriteLease(tx, {
          operationId: operation.id,
          leaseOwner: claimedLeaseOwner,
          attemptCount: claimed.attemptCount,
        })
        if (!ownsLease) return { owned: false as const, transition: null }
        const responseMetadata: Prisma.InputJsonObject = {
          provider: agreement.providerAccount.provider,
          accountScopeId:
            agreement.providerAccount.externalMerchantAccountId,
          status: "FAILED",
          providerPaymentId: null,
          providerChargeId: null,
          failureCode,
          failureMessage,
          providerFailureCode: failureCode,
          providerFailureMessage: failureMessage,
          definitiveNoProviderResource: true,
          canonicalReadVerified: false,
        }
        await tx.paymentOperation.update({
          where: { id: operation.id },
          data: {
            status: "TERMINAL_FAILED",
            providerRequestId: error.providerRequestId,
            responseMetadata,
            completedAt: providerRecordedAt,
            leaseOwner: null,
            leaseExpiresAt: null,
            lastErrorCode: failureCode,
            lastErrorMessage: failureMessage,
            attempts: {
              update: {
                where: {
                  operationId_attemptNumber: {
                    operationId: operation.id,
                    attemptNumber: claimed.attemptCount,
                  },
                },
                data: {
                  status: "TERMINAL_FAILED",
                  providerRequestId: error.providerRequestId,
                  responseMetadata,
                  completedAt: providerRecordedAt,
                  errorCode: failureCode,
                  errorMessage: failureMessage,
                },
              },
            },
          },
        })
        await tx.payment.update({
          where: { id: paymentId },
          data: {
            status: "FAILED",
            failureMessage,
          },
        })
        const transition =
          await recordProviderNeutralMembershipFailureInTransaction(tx, {
            membershipBillingAttemptId: input.membershipBillingAttemptId,
            providerBillingAgreementId: agreement.id,
            studioId: agreement.studioId,
            clientId: plan.clientId,
            planId: plan.id,
            paymentId,
            paymentOperationId: operation.id,
            billingPeriodStart: input.expectedPeriodStart,
            billingPeriodEnd: input.expectedPeriodEnd,
            attemptNumber: input.attemptNumber,
            failureCode,
            failureMessage,
            now: providerRecordedAt,
          })
        return { owned: true as const, transition }
      })
      if (!recordedFailure.owned) {
        const current = await db.paymentOperation.findUnique({
          where: { id: operation.id },
          select: { status: true, completedAt: true },
        })
        const settlement =
          current?.status === "SUCCEEDED"
            ? await completeProviderMembershipEntitlement(
                settlementContext,
                current.completedAt || providerRecordedAt
              )
            : null
        return {
          operationId: operation.id,
          paymentId,
          status: current?.status || ("TERMINAL_FAILED" as const),
          replay: true,
          settlement,
        }
      }
      const releasedFutureBookingIds =
        recordedFailure.transition.decision === "RETRY_SCHEDULED"
          ? []
          : await releaseFutureBookings(
              failureMessage,
              "provider_membership_definitive_request_failure"
            )
      return {
        operationId: operation.id,
        paymentId,
        status: "TERMINAL_FAILED" as const,
        replay: false,
        settlement: null,
        retry: recordedFailure.transition,
        releasedFutureBookingIds,
      }
    }
    const message = error instanceof Error ? error.message.slice(0, 500) : "Provider outcome is unknown"
    const recordedUnknown = await db.$transaction(async (tx) => {
      const ownsLease = await ownsProviderMembershipWriteLease(tx, {
        operationId: operation.id,
        leaseOwner: claimedLeaseOwner,
        attemptCount: claimed.attemptCount,
      })
      if (!ownsLease) return false
      await tx.paymentOperation.update({
        where: { id: operation.id },
        data: {
          status: "OUTCOME_UNKNOWN",
          leaseOwner: null,
          leaseExpiresAt: null,
          lastErrorCode: "PROVIDER_WRITE_OUTCOME_UNKNOWN",
          lastErrorMessage: message,
          attempts: {
            update: {
              where: {
                operationId_attemptNumber: {
                  operationId: operation.id,
                  attemptNumber: claimed.attemptCount,
                },
              },
              data: {
                status: "OUTCOME_UNKNOWN",
                completedAt: new Date(),
                errorCode: "PROVIDER_WRITE_OUTCOME_UNKNOWN",
                errorMessage: message,
              },
            },
          },
        },
      })
      await tx.payment.update({
        where: { id: paymentId },
        data: { status: "PROCESSING", failureMessage: message },
      })
      return true
    })
    if (!recordedUnknown) {
      const current = await db.paymentOperation.findUnique({
        where: { id: operation.id },
        select: { status: true, completedAt: true },
      })
      const settlement =
        current?.status === "SUCCEEDED"
          ? await completeProviderMembershipEntitlement(
              settlementContext,
              current.completedAt || new Date()
            )
          : null
      return {
        operationId: operation.id,
        paymentId,
        status: current?.status || ("OUTCOME_UNKNOWN" as const),
        replay: true,
        settlement,
      }
    }
    await markProviderNeutralMembershipSettlementForReview({
      membershipBillingAttemptId: input.membershipBillingAttemptId,
      studioId: agreement.studioId,
      clientId: plan.clientId,
      planId: plan.id,
      paymentId,
      paymentOperationId: operation.id,
      reason: "PROVIDER_WRITE_OUTCOME_UNKNOWN",
      now: new Date(),
      retryDecision: "PROVIDER_OUTCOME_UNKNOWN",
      billingFailureMessage:
        "The provider may have accepted this renewal, so no retry or credit grant is safe until it is reconciled.",
    })
    return { operationId: operation.id, paymentId, status: "OUTCOME_UNKNOWN" as const, replay: false }
  }

  const mapped = providerRenewalStatus(result.status)
  const providerRecordedAt = new Date()
  let failureTransition: Awaited<
    ReturnType<typeof recordProviderNeutralMembershipFailureInTransaction>
  > | null = null
  try {
    failureTransition = await db.$transaction(async (tx) => {
      const ownsLease = await ownsProviderMembershipWriteLease(tx, {
        operationId: operation.id,
        leaseOwner: claimedLeaseOwner,
        attemptCount: claimed.attemptCount,
      })
      if (!ownsLease) throw new Error("MEMBERSHIP_PROVIDER_WRITE_LEASE_LOST")
      await tx.paymentOperation.update({
        where: { id: operation.id },
        data: {
          status: mapped.operation,
          providerResourceId: result.providerPaymentId,
          responseMetadata: providerResultResponseMetadata(result),
          completedAt: ["SUCCEEDED", "TERMINAL_FAILED", "CANCELED"].includes(mapped.operation)
            ? providerRecordedAt
            : null,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastErrorCode: result.failureCode || null,
          lastErrorMessage: result.failureMessage || null,
          attempts: {
            update: {
              where: {
                operationId_attemptNumber: {
                  operationId: operation.id,
                  attemptNumber: claimed.attemptCount,
                },
              },
              data: {
                status: mapped.operation,
                providerResourceId: result.providerPaymentId,
                responseMetadata: providerResultResponseMetadata(result),
                completedAt: providerRecordedAt,
                errorCode: result.failureCode || null,
                errorMessage: result.failureMessage || null,
              },
            },
          },
        },
      })
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          status: mapped.payment,
          providerTransactionId: result.providerPaymentId,
          providerChargeId: result.providerChargeId || null,
          receiptUrl: result.receiptUrl || null,
          failureMessage: result.failureMessage || null,
        },
      })
      if (mapped.operation === "TERMINAL_FAILED") {
        return recordProviderNeutralMembershipFailureInTransaction(tx, {
          membershipBillingAttemptId: input.membershipBillingAttemptId,
          providerBillingAgreementId: agreement.id,
          studioId: agreement.studioId,
          clientId: plan.clientId,
          planId: plan.id,
          paymentId,
          paymentOperationId: operation.id,
          billingPeriodStart: input.expectedPeriodStart,
          billingPeriodEnd: input.expectedPeriodEnd,
          attemptNumber: input.attemptNumber,
          failureCode: result.failureCode,
          failureMessage: result.failureMessage,
          now: providerRecordedAt,
        })
      }
      return null
    })
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message.slice(0, 500)
        : "Provider result could not be persisted"
    const currentOperation = await db.paymentOperation.findUnique({
      where: { id: operation.id },
      select: {
        status: true,
        completedAt: true,
        leaseOwner: true,
        attemptCount: true,
      },
    })
    if (currentOperation?.status === "SUCCEEDED" && result.status === "SUCCEEDED") {
      const settlement = await completeProviderMembershipEntitlement(
        settlementContext,
        currentOperation.completedAt || providerRecordedAt
      )
      return {
        operationId: operation.id,
        paymentId,
        status: "SUCCEEDED" as const,
        replay: true,
        result,
        settlement,
      }
    }
    if (
      currentOperation &&
      (currentOperation.status !== "IN_PROGRESS" ||
        currentOperation.leaseOwner !== claimedLeaseOwner ||
        currentOperation.attemptCount !== claimed.attemptCount)
    ) {
      return {
        operationId: operation.id,
        paymentId,
        status: currentOperation.status,
        replay: true,
        result,
        settlement: null,
      }
    }
    await db.$transaction(async (tx) => {
      const ownsLease = await ownsProviderMembershipWriteLease(tx, {
        operationId: operation.id,
        leaseOwner: claimedLeaseOwner,
        attemptCount: claimed.attemptCount,
      })
      if (!ownsLease) return
      await tx.payment.updateMany({
        where: { id: paymentId, status: { in: ["PENDING", "PROCESSING"] } },
        data: { status: "PROCESSING", failureMessage: message },
      })
      await tx.paymentOperation.update({
        where: { id: operation.id },
        data: {
          status: "OUTCOME_UNKNOWN",
          leaseOwner: null,
          leaseExpiresAt: null,
          lastErrorCode: "PROVIDER_RESULT_PERSISTENCE_UNKNOWN",
          lastErrorMessage: message,
        },
      })
    })
    await markProviderNeutralMembershipSettlementForReview({
      membershipBillingAttemptId: input.membershipBillingAttemptId,
      studioId: agreement.studioId,
      clientId: plan.clientId,
      planId: plan.id,
      paymentId,
      paymentOperationId: operation.id,
      reason: "PROVIDER_RESULT_PERSISTENCE_UNKNOWN",
      now: providerRecordedAt,
      retryDecision: "PROVIDER_OUTCOME_UNKNOWN",
      billingFailureMessage:
        "The provider returned a result that CURRENT could not persist safely. No credits were granted; manual reconciliation is required.",
    })
    return {
      operationId: operation.id,
      paymentId,
      status: "OUTCOME_UNKNOWN" as const,
      replay: false,
      result,
      settlement: null,
    }
  }

  if (mapped.operation === "SUCCEEDED") {
    const settlement = await completeProviderMembershipEntitlement(
      settlementContext,
      providerRecordedAt
    )
    return {
      operationId: operation.id,
      paymentId,
      status: mapped.operation,
      replay: false,
      result,
      settlement,
    }
  }

  if (mapped.operation === "TERMINAL_FAILED" && failureTransition) {
    const releasedFutureBookingIds =
      failureTransition.decision === "RETRY_SCHEDULED"
        ? []
        : await releaseFutureBookings(
            result.failureMessage || "The membership renewal did not complete.",
            "provider_membership_terminal_failure"
          )
    return {
      operationId: operation.id,
      paymentId,
      status: mapped.operation,
      replay: false,
      result,
      settlement: null,
      retry: failureTransition,
      releasedFutureBookingIds,
    }
  }

  const terminalFailure =
    mapped.operation === "TERMINAL_FAILED" || mapped.operation === "CANCELED"
  await markProviderNeutralMembershipSettlementForReview({
    membershipBillingAttemptId: input.membershipBillingAttemptId,
    studioId: agreement.studioId,
    clientId: plan.clientId,
    planId: plan.id,
    paymentId,
    paymentOperationId: operation.id,
    reason: `PROVIDER_RESULT_${result.status}`,
    now: providerRecordedAt,
    attemptStatus: terminalFailure ? "FAILED" : "PROCESSING",
    retryDecision:
      mapped.operation === "OUTCOME_UNKNOWN"
        ? "PROVIDER_OUTCOME_UNKNOWN"
        : "MANUAL_REVIEW_REQUIRED",
    billingFailureMessage:
      mapped.operation === "OUTCOME_UNKNOWN"
        ? "The renewal is still processing at the provider. No credits were granted; reconcile it before taking another payment."
        : "The renewal did not complete automatically. No credits were granted; studio review is required.",
  })
  const releasedFutureBookingIds =
    terminalFailure || mapped.operation === "REQUIRES_ACTION"
    ? await releaseFutureBookings(
        result.failureMessage || `The provider returned ${result.status}.`,
        "provider_membership_terminal_result"
      )
    : []
  return {
    operationId: operation.id,
    paymentId,
    status: mapped.operation,
    replay: false,
    result,
    settlement: null,
    releasedFutureBookingIds,
  }
}

async function stopProviderNeutralMembershipBeforeProviderWrite(input: {
  agreementId: string
  studioId: string
  clientId: string
  planId: string
  billingAttemptId?: string | null
  billingPeriodStart: Date
  billingPeriodEnd: Date | null
  reason: string
  now: Date
}) {
  const stopped = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} FOR UPDATE`
    )
    if (input.billingAttemptId) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "MembershipBillingAttempt" WHERE id = ${input.billingAttemptId} FOR UPDATE`
      )
      await tx.membershipBillingAttempt.updateMany({
        where: {
          id: input.billingAttemptId,
          providerBillingAgreementId: input.agreementId,
          studioId: input.studioId,
          clientId: input.clientId,
          clientBookingPlanId: input.planId,
          status: { in: ["SCHEDULED", "PROCESSING"] },
          paymentId: null,
          paymentOperationId: null,
        },
        data: {
          status: "SKIPPED",
          completedAt: input.now,
          retryDecision: "MANUAL_REVIEW_REQUIRED",
          metadata: {
            source: "provider_neutral_membership_pre_provider_stop",
            reason: input.reason,
            stoppedAt: input.now.toISOString(),
          },
        },
      })
    }
    return tx.clientBookingPlan.updateMany({
      where: {
        id: input.planId,
        studioId: input.studioId,
        clientId: input.clientId,
        autoRenew: true,
        status: { notIn: ["ending", "cancelled"] },
        providerBillingAgreements: {
          some: { id: input.agreementId, status: "ACTIVE" },
        },
      },
      data: {
        status: "manual_review",
        nextChargeAt: null,
        failedBillingAt: input.now,
        lastBillingAttemptAt: input.now,
        billingFailureMessage: input.reason,
      },
    })
  }, { maxWait: 10_000, timeout: 30_000 })
  const releasedFutureBookingIds = stopped.count === 1
    ? await releaseUnpaidFutureMembershipReservationBookings({
        studioId: input.studioId,
        clientId: input.clientId,
        planId: input.planId,
        intervalStart: input.billingPeriodStart,
        intervalEnd: input.billingPeriodEnd,
        reason: input.reason,
        source: "provider_membership_pre_provider_stop",
      })
    : []
  return { stopped: stopped.count === 1, releasedFutureBookingIds }
}

/**
 * Runs only CURRENT_SCHEDULED provider-neutral memberships. Each definitive
 * failed charge creates a new, uniquely numbered billing attempt. Ambiguous
 * provider outcomes never create a retry row and therefore cannot enter this
 * worker again.
 */
export async function processDueProviderNeutralMembershipRebilling(
  limit = 50,
  options: {
    now?: Date
    maxProviderCallsPerRun?: number
    planId?: string
  } = {}
) {
  const now = options.now || new Date()
  const configuredSafety = internalRebillingSafetyConfig()
  const safety = {
    ...configuredSafety,
    maxProviderCallsPerRun: boundedRecurringBillingProviderCallBudget(
      configuredSafety.maxProviderCallsPerRun,
      options.maxProviderCallsPerRun
    ),
  }
  const take = Math.max(1, Math.min(200, limit))
  const initialDueCutoff = new Date(
    now.getTime() - safety.initialDueWindowHours * 60 * 60 * 1000
  )
  const allowedStudioKeys = [...safety.allowedStudios]
  const studioScope = safety.allowAllStudios
    ? {}
    : {
        OR: [
          { id: { in: allowedStudioKeys } },
          { subdomain: { in: allowedStudioKeys } },
        ],
      }

  // Local settlement repair is independent of the provider-call candidates
  // below. It gets its own bounded scan so a paid-but-unsettled entitlement or
  // exhausted processing review cannot be starved by the charge-call budget.
  const localSettlementCandidates =
    await db.membershipBillingAttempt.findMany({
      where: {
        ...(options.planId
          ? { clientBookingPlanId: options.planId }
          : {}),
        paymentId: { not: null },
        paymentOperationId: { not: null },
        OR: [
          {
            status: "PROCESSING",
            paymentOperation: {
              is: { type: "CHARGE_SAVED_METHOD", status: "SUCCEEDED" },
            },
          },
          {
            AND: [
              {
                OR: [
                  { status: "PROCESSING" },
                  {
                    status: "FAILED",
                    retryDecision: { not: "RETRY_SCHEDULED" },
                  },
                ],
              },
              {
                OR: [
                  {
                    metadata: {
                      path: [
                        "providerFutureReservationCleanup",
                        "completed",
                      ],
                      equals: Prisma.AnyNull,
                    },
                  },
                  {
                    metadata: {
                      path: [
                        "providerFutureReservationCleanup",
                        "completed",
                      ],
                      equals: false,
                    },
                  },
                ],
              },
              {
                paymentOperation: {
                  is: {
                    type: "CHARGE_SAVED_METHOD",
                    OR: [
                      {
                        status: {
                          in: [
                            "TERMINAL_FAILED",
                            "CANCELED",
                            "REQUIRES_ACTION",
                          ],
                        },
                      },
                      {
                        status: "OUTCOME_UNKNOWN",
                        lastErrorCode:
                          "PROVIDER_RECONCILIATION_PROCESSING_MANUAL_REVIEW",
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
        clientBookingPlan: { kind: "MEMBERSHIP" },
      },
      include: {
        paymentOperation: {
          select: { id: true, status: true, lastErrorCode: true },
        },
      },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take,
    })

  const preOperationRecoveryCutoff = new Date(
    now.getTime() - PROVIDER_MEMBERSHIP_PRE_OPERATION_LEASE_MS
  )
  const recoveryCandidates = await db.membershipBillingAttempt.findMany({
    where: {
      ...(options.planId
        ? { clientBookingPlanId: options.planId }
        : {}),
      status: "PROCESSING",
      attemptedAt: { lte: preOperationRecoveryCutoff },
      attemptNumber: { gte: 1, lte: MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS },
      OR: [
        { paymentId: null, paymentOperationId: null },
        {
          paymentId: { not: null },
          paymentOperationId: { not: null },
          paymentOperation: {
            is: {
              type: "CHARGE_SAVED_METHOD",
              status: { in: ["RESERVED", "RETRYABLE_FAILED"] },
              OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
            },
          },
        },
      ],
      providerBillingAgreement: {
        is: { status: "ACTIVE", billingMode: "CURRENT_SCHEDULED" },
      },
      clientBookingPlan: {
        kind: "MEMBERSHIP",
        autoRenew: true,
        status: "billing",
      },
      studio: studioScope,
    },
    include: {
      providerBillingAgreement: { select: { id: true } },
      paymentOperation: { select: { status: true } },
      clientBookingPlan: true,
      studio: {
        select: { id: true, subdomain: true, backupStripeEnabled: true },
      },
    },
    orderBy: [{ attemptedAt: "asc" }, { id: "asc" }],
    take,
  })

  const retryRemaining = Math.max(0, take - recoveryCandidates.length)
  const retryCandidates = retryRemaining
    ? await db.membershipBillingAttempt.findMany({
        where: {
          ...(options.planId
            ? { clientBookingPlanId: options.planId }
            : {}),
          status: "SCHEDULED",
          scheduledFor: { lte: now },
          attemptNumber: {
            gte: 2,
            lte: MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS,
          },
          providerBillingAgreement: {
            is: {
              status: "ACTIVE",
              billingMode: "CURRENT_SCHEDULED",
            },
          },
          clientBookingPlan: {
            kind: "MEMBERSHIP",
            autoRenew: true,
            status: { in: ["pending_payment", "billing"] },
            // While a payment link that replaces this membership is being
            // paid (or was paid and awaits a check), its own retry waits, so
            // the member can't pay twice.
            sourceMembershipArrangements: { none: replacingLinkHoldsRenewalWhere },
          },
          studio: studioScope,
        },
        include: {
          providerBillingAgreement: { select: { id: true } },
          clientBookingPlan: true,
          studio: {
            select: { id: true, subdomain: true, backupStripeEnabled: true },
          },
        },
        orderBy: [{ scheduledFor: "asc" }, { attemptNumber: "asc" }],
        take: retryRemaining,
      })
    : []

  const remaining = Math.max(
    0,
    take - recoveryCandidates.length - retryCandidates.length
  )
  const initialCandidates = remaining
    ? await db.providerBillingAgreement.findMany({
        where: {
          status: "ACTIVE",
          billingMode: "CURRENT_SCHEDULED",
          studio: studioScope,
          clientBookingPlan: {
            is: {
              ...(options.planId ? { id: options.planId } : {}),
              kind: "MEMBERSHIP",
              autoRenew: true,
              status: "active",
              nextChargeAt: { gte: initialDueCutoff, lte: now },
              sourceMembershipArrangements: { none: replacingLinkHoldsRenewalWhere },
            },
          },
        },
        include: {
          clientBookingPlan: true,
          studio: {
            select: { id: true, subdomain: true, backupStripeEnabled: true },
          },
        },
        orderBy: { createdAt: "asc" },
        take: remaining,
      })
    : []

  let claimed = 0
  let charged = 0
  let failed = 0
  let retryScheduled = 0
  let finalPaused = 0
  let outcomeUnknown = 0
  let actionRequired = 0
  let paused = 0
  let missedWindows = 0
  let skipped = 0
  let disabled = 0
  let amountCapBlocked = 0
  let providerCallsStarted = 0
  let futureBookingsCancelled = 0
  let localSettlementsProcessed = 0
  let localSettlementsFailed = 0

  for (const candidate of localSettlementCandidates) {
    const operation = candidate.paymentOperation
    if (!operation) {
      localSettlementsFailed += 1
      continue
    }
    try {
      if (operation.status === "SUCCEEDED") {
        await settleSucceededProviderNeutralMembershipRenewalOperation({
          paymentOperationId: operation.id,
        })
      } else {
        const settlement =
          await settleFailedProviderNeutralMembershipRenewalOperation({
            paymentOperationId: operation.id,
          })
        futureBookingsCancelled +=
          settlement.releasedFutureBookingIds.length
      }
      await clearProviderSettlementRetryRequired(operation)
      localSettlementsProcessed += 1
    } catch {
      localSettlementsFailed += 1
      if (
        ["SUCCEEDED", "TERMINAL_FAILED", "CANCELED"].includes(
          operation.status
        )
      ) {
        try {
          await markProviderSettlementRetryRequired({ operation, now })
        } catch {
          // The same exact PROCESSING attempt remains discoverable on the next
          // run even if writing the additional retry marker also failed.
        }
      }
    }
  }

  async function runCandidate(input: {
    agreementId: string
    studioId: string
    clientId: string
    planId: string
    billingAttemptId?: string | null
    billingPeriodStart: Date
    billingPeriodEnd: Date
    scheduledFor: Date
    attemptNumber: number
    reclaimStalePreOperation?: boolean
    pricePerCycle: number | null
    currency: string
    studio: {
      id: string
      subdomain: string | null
      backupStripeEnabled: boolean
    }
  }) {
    if (providerCallsStarted >= safety.maxProviderCallsPerRun) {
      skipped += 1
      return
    }
    if (isBackupStripeRequestedForStudio(input.studio)) {
      // Emergency routing pauses the old provider authority before any claim,
      // retry counter, or provider call is created. Existing entitlements stay
      // untouched until the studio returns to its certified recurring route.
      disabled += 1
      skipped += 1
      return
    }
    const access = resolveInternalRebillingAccess(input.studio)
    if (!access.ok) {
      disabled += 1
      skipped += 1
      return
    }
    let amountMinor: number
    try {
      if (!input.pricePerCycle || input.pricePerCycle <= 0) {
        throw new Error("Membership renewal price is invalid")
      }
      amountMinor = toMinorCurrencyAmount(input.pricePerCycle, input.currency)
    } catch (error) {
      const reason =
        error instanceof Error
          ? `${error.message}; studio review is required.`
          : "Membership renewal amount is invalid; studio review is required."
      const stopped = await stopProviderNeutralMembershipBeforeProviderWrite({
        agreementId: input.agreementId,
        studioId: input.studioId,
        clientId: input.clientId,
        planId: input.planId,
        billingAttemptId: input.billingAttemptId,
        billingPeriodStart: input.billingPeriodStart,
        billingPeriodEnd: input.billingPeriodEnd,
        reason,
        now,
      })
      futureBookingsCancelled += stopped.releasedFutureBookingIds.length
      if (input.billingAttemptId && stopped.stopped) {
        await sendMembershipDunningMemberNotification(input.billingAttemptId)
      }
      skipped += 1
      return
    }
    if (amountMinor > safety.maxAmountMinor) {
      amountCapBlocked += 1
      const stopped = await stopProviderNeutralMembershipBeforeProviderWrite({
        agreementId: input.agreementId,
        studioId: input.studioId,
        clientId: input.clientId,
        planId: input.planId,
        billingAttemptId: input.billingAttemptId,
        billingPeriodStart: input.billingPeriodStart,
        billingPeriodEnd: input.billingPeriodEnd,
        reason: `Membership renewal amount exceeds the automatic charge safety cap of ${safety.maxAmountMinor} minor units.`,
        now,
      })
      futureBookingsCancelled += stopped.releasedFutureBookingIds.length
      if (input.billingAttemptId && stopped.stopped) {
        await sendMembershipDunningMemberNotification(input.billingAttemptId)
      }
      skipped += 1
      return
    }

    const claim = await claimProviderNeutralMembershipBillingAttempt({
      agreementId: input.agreementId,
      studioId: input.studioId,
      clientId: input.clientId,
      planId: input.planId,
      billingAttemptId: input.billingAttemptId,
      billingPeriodStart: input.billingPeriodStart,
      billingPeriodEnd: input.billingPeriodEnd,
      attemptNumber: input.attemptNumber,
      scheduledFor: input.scheduledFor,
      now,
      reclaimStalePreOperation: input.reclaimStalePreOperation,
    })
    if (claim.kind === "PAUSED") {
      const releasedBookingIds =
        await releaseUnpaidFutureMembershipReservationBookings({
          studioId: input.studioId,
          clientId: input.clientId,
          planId: input.planId,
          intervalStart: claim.intervalStart,
          intervalEnd: claim.intervalEnd,
          reason: "Membership paused for this billing period.",
          source: "provider_membership_scheduled_pause",
        })
      futureBookingsCancelled += releasedBookingIds.length
      paused += 1
      skipped += 1
      return
    }
    if (claim.kind === "MISSED_WINDOW") {
      missedWindows += 1
      return
    }
    if (claim.kind === "RETRIES_EXHAUSTED") {
      const releasedBookingIds = await releaseUnpaidFutureMembershipReservationBookings({
        studioId: input.studioId,
        clientId: input.clientId,
        planId: input.planId,
        intervalStart: input.billingPeriodStart,
        intervalEnd: input.billingPeriodEnd,
        reason: "All permitted provider retry windows passed without a successful payment.",
        source: "provider_membership_retry_windows_exhausted",
      })
      futureBookingsCancelled += releasedBookingIds.length
      if (input.billingAttemptId) {
        await sendMembershipDunningMemberNotification(input.billingAttemptId)
      }
      finalPaused += 1
      return
    }
    if (claim.kind !== "CLAIMED") {
      skipped += 1
      return
    }
    claimed += 1
    providerCallsStarted += 1
    try {
      const result = await chargeProviderNeutralMembershipPeriod({
        agreementId: input.agreementId,
        membershipBillingAttemptId: claim.billingAttemptId,
        expectedPeriodStart: input.billingPeriodStart,
        expectedPeriodEnd: input.billingPeriodEnd,
        amountMinor,
        currency: input.currency,
        attemptNumber: input.attemptNumber,
        initialDueWindowHours: safety.initialDueWindowHours,
        now,
      })
      const releasedFutureBookingIds =
        "releasedFutureBookingIds" in result &&
        Array.isArray(result.releasedFutureBookingIds)
          ? result.releasedFutureBookingIds
          : []
      futureBookingsCancelled += releasedFutureBookingIds.length
      if (result.status === "SUCCEEDED") {
        charged += 1
      } else if (result.status === "TERMINAL_FAILED") {
        failed += 1
        await sendMembershipDunningMemberNotification(claim.billingAttemptId)
        if ("retry" in result && result.retry?.decision === "RETRY_SCHEDULED") {
          retryScheduled += 1
        } else if (
          "retry" in result &&
          result.retry?.decision === "SUBSCRIPTION_PAUSED"
        ) {
          finalPaused += 1
        }
      } else if (result.status === "OUTCOME_UNKNOWN") {
        outcomeUnknown += 1
      } else if (result.status === "REQUIRES_ACTION") {
        actionRequired += 1
      } else {
        skipped += 1
      }
    } catch (error) {
      const reason =
        error instanceof Error
          ? `${error.message}; studio review is required.`
          : "Provider renewal failed before a safe provider result was recorded."
      const stopped = await stopProviderNeutralMembershipBeforeProviderWrite({
        agreementId: input.agreementId,
        studioId: input.studioId,
        clientId: input.clientId,
        planId: input.planId,
        billingAttemptId: claim.billingAttemptId,
        billingPeriodStart: input.billingPeriodStart,
        billingPeriodEnd: input.billingPeriodEnd,
        reason,
        now,
      })
      futureBookingsCancelled += stopped.releasedFutureBookingIds.length
      if (stopped.stopped) {
        await sendMembershipDunningMemberNotification(claim.billingAttemptId)
      }
      skipped += 1
    }
  }

  for (const candidate of recoveryCandidates) {
    const agreement = candidate.providerBillingAgreement
    const plan = candidate.clientBookingPlan
    if (!agreement || !candidate.billingPeriodEnd) {
      skipped += 1
      continue
    }
    await runCandidate({
      agreementId: agreement.id,
      studioId: candidate.studioId,
      clientId: candidate.clientId,
      planId: candidate.clientBookingPlanId,
      billingAttemptId: candidate.id,
      billingPeriodStart: candidate.billingPeriodStart,
      billingPeriodEnd: candidate.billingPeriodEnd,
      scheduledFor: candidate.scheduledFor,
      attemptNumber: candidate.attemptNumber,
      reclaimStalePreOperation: true,
      pricePerCycle: plan.pricePerCycle,
      currency: plan.currency,
      studio: candidate.studio,
    })
  }

  for (const candidate of retryCandidates) {
    const agreement = candidate.providerBillingAgreement
    const plan = candidate.clientBookingPlan
    if (!agreement || !candidate.billingPeriodEnd) {
      skipped += 1
      continue
    }
    await runCandidate({
      agreementId: agreement.id,
      studioId: candidate.studioId,
      clientId: candidate.clientId,
      planId: candidate.clientBookingPlanId,
      billingAttemptId: candidate.id,
      billingPeriodStart: candidate.billingPeriodStart,
      billingPeriodEnd: candidate.billingPeriodEnd,
      scheduledFor: candidate.scheduledFor,
      attemptNumber: candidate.attemptNumber,
      pricePerCycle: plan.pricePerCycle,
      currency: plan.currency,
      studio: candidate.studio,
    })
  }

  for (const candidate of initialCandidates) {
    const plan = candidate.clientBookingPlan
    if (!plan?.nextChargeAt) {
      skipped += 1
      continue
    }
    const billingPeriodEnd = resolveMembershipBillingPeriodEnd({
      billingPeriodStart: plan.nextChargeAt,
      billingInterval: plan.billingInterval,
      billingIntervalCount: plan.billingIntervalCount,
    })
    if (!billingPeriodEnd) {
      const stopped = await stopProviderNeutralMembershipBeforeProviderWrite({
        agreementId: candidate.id,
        studioId: candidate.studioId,
        clientId: plan.clientId,
        planId: plan.id,
        billingPeriodStart: plan.nextChargeAt,
        billingPeriodEnd: null,
        reason: "Membership billing cadence is invalid; studio review is required.",
        now,
      })
      futureBookingsCancelled += stopped.releasedFutureBookingIds.length
      skipped += 1
      continue
    }
    await runCandidate({
      agreementId: candidate.id,
      studioId: candidate.studioId,
      clientId: plan.clientId,
      planId: plan.id,
      billingPeriodStart: plan.nextChargeAt,
      billingPeriodEnd,
      scheduledFor: plan.nextChargeAt,
      attemptNumber: 1,
      pricePerCycle: plan.pricePerCycle,
      currency: plan.currency,
      studio: candidate.studio,
    })
  }

  return {
    processed:
      localSettlementCandidates.length +
      recoveryCandidates.length +
      retryCandidates.length +
      initialCandidates.length,
    claimed,
    charged,
    failed,
    retryScheduled,
    finalPaused,
    outcomeUnknown,
    actionRequired,
    paused,
    missedWindows,
    skipped,
    disabled,
    amountCapBlocked,
    providerCallsStarted,
    futureBookingsCancelled,
    localSettlementsProcessed,
    localSettlementsFailed,
    safety: {
      initialDueWindowHours: safety.initialDueWindowHours,
      maxProviderCallsPerRun: safety.maxProviderCallsPerRun,
      configuredMaxProviderCallsPerRun: configuredSafety.maxProviderCallsPerRun,
      maxAmountMinor: safety.maxAmountMinor,
      allowAllStudios: safety.allowAllStudios,
    },
    retryPolicy: {
      maxTotalAttempts: MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS,
      retryOffsetsDays: [3, 5],
      retryWindowHours: MEMBERSHIP_RETRY_WINDOW_HOURS,
    },
  }
}
