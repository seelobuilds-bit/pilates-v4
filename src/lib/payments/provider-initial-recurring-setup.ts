import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"

const NON_TERMINAL_AGREEMENT_STATUSES = [
  "PENDING",
  "ACTIVE",
  "PAUSED",
  "BROKEN",
] as const

type InitialRecurringIdentityKey =
  | "providerBookingRenewalIdentity"
  | "providerCreditRenewalIdentity"

function jsonRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export function providerInitialRecurringSetupPlaceholderMatches(input: {
  agreement: {
    version: number
    billingMode: string
    status: string
    providerAccountId: string
    providerCustomerId: string
    providerPaymentMethodId: string | null
    storedPaymentMandateId: string | null
    externalSubscriptionId: string | null
    metadata: unknown
  }
  providerAccountId: string
  providerCustomerId: string
  initialPaymentId: string
  planKind: "MEMBERSHIP" | "PACK"
  settlementPlanHash: string
}) {
  const metadata = jsonRecord(input.agreement.metadata)
  return (
    input.agreement.version === 1 &&
    input.agreement.billingMode === "CURRENT_SCHEDULED" &&
    input.agreement.status === "PAUSED" &&
    input.agreement.providerAccountId === input.providerAccountId &&
    input.agreement.providerCustomerId === input.providerCustomerId &&
    input.agreement.providerPaymentMethodId === null &&
    input.agreement.storedPaymentMandateId === null &&
    input.agreement.externalSubscriptionId === null &&
    metadata.version === 1 &&
    metadata.source === "provider_initial_recurring_setup_pending" &&
    metadata.initialPaymentId === input.initialPaymentId &&
    metadata.planKind === input.planKind &&
    metadata.settlementPlanHash === input.settlementPlanHash &&
    metadata.noChargeAuthority === true
  )
}

/**
 * Records the deliberately non-chargeable bridge between a successful first
 * payment and a provider's separate reusable-card setup. The plan and bridge
 * are written atomically so a paid entitlement can never be mistaken for an
 * active renewal authority.
 */
export async function markProviderInitialRecurringSetupRequired(input: {
  studioId: string
  clientId: string
  planId: string
  planKind: "MEMBERSHIP" | "PACK"
  paymentId: string
  providerAccountId: string
  providerCustomerId: string
  settlementPlanHash: string
  settlementPlanHashKey:
    | "bookingSettlementPlanHash"
    | "providerCreditSettlementPlanHash"
  identityKey: InitialRecurringIdentityKey
  currentPeriodStart: Date | null
  currentPeriodEnd: Date | null
  reviewMessage: string
  now?: Date
}) {
  const now = input.now || new Date()
  if (
    !input.studioId ||
    !input.clientId ||
    !input.planId ||
    !input.paymentId ||
    !input.providerAccountId ||
    !input.providerCustomerId ||
    !input.settlementPlanHash
  ) {
    throw new Error("Initial recurring setup identity is incomplete")
  }
  if (
    input.planKind === "MEMBERSHIP" &&
    (!input.currentPeriodStart ||
      !input.currentPeriodEnd ||
      input.currentPeriodEnd.getTime() <= input.currentPeriodStart.getTime())
  ) {
    throw new Error("Membership recurring setup has no safe billing period")
  }

  return db.$transaction(async (tx) => {
    // Match the established authority-activation lock order: immutable
    // payment first, recurring parent second.
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${input.paymentId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} FOR UPDATE`
    )

    const [payment, plan, account, customer] = await Promise.all([
      tx.payment.findFirst({
        where: {
          id: input.paymentId,
          studioId: input.studioId,
          clientId: input.clientId,
          status: "SUCCEEDED",
          providerAccountId: input.providerAccountId,
          providerCustomerRefId: input.providerCustomerId,
          providerTransactionId: { not: null },
          bookingSettlementPlanHash: input.settlementPlanHash,
        },
        select: { id: true },
      }),
      tx.clientBookingPlan.findFirst({
        where: {
          id: input.planId,
          studioId: input.studioId,
          clientId: input.clientId,
          kind: input.planKind,
          status: "pending_payment",
          autoRenew: false,
          stripeProcessor: "PROVIDER_NEUTRAL",
          source: "provider_neutral_setup",
          cancelledAt: null,
        },
        select: {
          id: true,
          metadata: true,
          currentIntervalStart: true,
          currentIntervalEnd: true,
        },
      }),
      tx.paymentProviderAccount.findFirst({
        where: {
          id: input.providerAccountId,
          studioId: input.studioId,
          ownership: "STUDIO_OWNED",
          connectionType: { not: "LEGACY_CONNECT" },
        },
        select: { id: true },
      }),
      tx.providerCustomer.findFirst({
        where: {
          id: input.providerCustomerId,
          providerAccountId: input.providerAccountId,
          studioId: input.studioId,
          clientId: input.clientId,
          status: "ACTIVE",
        },
        select: { id: true },
      }),
    ])
    if (!payment || !plan || !account || !customer) {
      throw new Error(
        "Paid recurring setup no longer matches its plan, customer and provider account"
      )
    }

    const metadata = jsonRecord(plan.metadata)
    const identity = jsonRecord(metadata[input.identityKey])
    if (
      metadata.initialPaymentId !== input.paymentId ||
      metadata.providerAccountId !== input.providerAccountId ||
      metadata[input.settlementPlanHashKey] !== input.settlementPlanHash ||
      identity.version !== 1 ||
      identity.intentOwner !== true ||
      identity.activationState !== "PENDING_AUTHORITY" ||
      (input.planKind === "MEMBERSHIP" &&
        (plan.currentIntervalStart?.getTime() !==
          input.currentPeriodStart?.getTime() ||
          plan.currentIntervalEnd?.getTime() !== input.currentPeriodEnd?.getTime()))
    ) {
      throw new Error("Paid recurring plan identity changed before setup was paused")
    }

    const agreements = await tx.providerBillingAgreement.findMany({
      where: {
        clientBookingPlanId: plan.id,
        status: { in: [...NON_TERMINAL_AGREEMENT_STATUSES] },
      },
      orderBy: [{ version: "desc" }, { id: "asc" }],
      take: 2,
    })
    let agreement = agreements[0]
    if (agreements.length === 0) {
      agreement = await tx.providerBillingAgreement.create({
        data: {
          studioId: input.studioId,
          clientBookingPlanId: plan.id,
          providerAccountId: account.id,
          providerCustomerId: customer.id,
          version: 1,
          billingMode: "CURRENT_SCHEDULED",
          status: "PAUSED",
          effectiveFrom:
            input.planKind === "MEMBERSHIP"
              ? input.currentPeriodStart
              : null,
          currentPeriodStart:
            input.planKind === "MEMBERSHIP"
              ? input.currentPeriodStart
              : null,
          currentPeriodEnd:
            input.planKind === "MEMBERSHIP" ? input.currentPeriodEnd : null,
          metadata: {
            version: 1,
            source: "provider_initial_recurring_setup_pending",
            initialPaymentId: input.paymentId,
            planKind: input.planKind,
            settlementPlanHash: input.settlementPlanHash,
            noChargeAuthority: true,
          },
        },
      })
    } else if (
      agreements.length !== 1 ||
      !agreement ||
      !providerInitialRecurringSetupPlaceholderMatches({
        agreement,
        providerAccountId: input.providerAccountId,
        providerCustomerId: input.providerCustomerId,
        initialPaymentId: input.paymentId,
        planKind: input.planKind,
        settlementPlanHash: input.settlementPlanHash,
      })
    ) {
      throw new Error(
        "Another recurring billing authority already exists for this paid plan"
      )
    }

    const updated = await tx.clientBookingPlan.updateMany({
      where: {
        id: plan.id,
        status: "pending_payment",
        autoRenew: false,
        source: "provider_neutral_setup",
      },
      data: {
        status: "manual_review",
        autoRenew: false,
        nextChargeAt: null,
        source: "provider_neutral_review",
        billingFailureMessage: input.reviewMessage,
        failedBillingAt: now,
        metadata: {
          ...metadata,
          [input.identityKey]: {
            ...identity,
            intentOwner: true,
            activationState: "AUTHORITY_REVIEW_REQUIRED",
            reviewReason: "AUTHORITY_UNAVAILABLE",
            recurringSetupRequired: true,
            reviewedAt: now.toISOString(),
          },
        } as Prisma.InputJsonObject,
      },
    })
    if (updated.count !== 1 || !agreement) {
      throw new Error("Paid recurring plan changed before setup could be paused")
    }
    return agreement
  })
}

/**
 * A membership or auto-renew pack bought through a one-off-only processor
 * (one that cannot save cards yet): the payment buys one period and the plan
 * ends there, like any membership the client chose not to renew. No renewal
 * authority, setup prompt or staff review is created.
 */
export async function markProviderRecurringPurchaseOnePaidPeriod(input: {
  studioId: string
  clientId: string
  planId: string
  planKind: "MEMBERSHIP" | "PACK"
  paymentId: string
  providerAccountId: string
  settlementPlanHash: string
  settlementPlanHashKey:
    | "bookingSettlementPlanHash"
    | "providerCreditSettlementPlanHash"
  identityKey: InitialRecurringIdentityKey
}) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} FOR UPDATE`
    )
    const plan = await tx.clientBookingPlan.findFirst({
      where: {
        id: input.planId,
        studioId: input.studioId,
        clientId: input.clientId,
        kind: input.planKind,
        status: "pending_payment",
        autoRenew: false,
        stripeProcessor: "PROVIDER_NEUTRAL",
        source: "provider_neutral_setup",
        cancelledAt: null,
      },
      select: { id: true, metadata: true },
    })
    if (!plan) return false
    const metadata = jsonRecord(plan.metadata)
    const identity = jsonRecord(metadata[input.identityKey])
    if (
      metadata.initialPaymentId !== input.paymentId ||
      metadata.providerAccountId !== input.providerAccountId ||
      metadata[input.settlementPlanHashKey] !== input.settlementPlanHash ||
      identity.intentOwner !== true ||
      identity.activationState !== "PENDING_AUTHORITY"
    ) {
      throw new Error("One-period plan no longer matches its paid checkout")
    }
    const updated = await tx.clientBookingPlan.updateMany({
      where: {
        id: plan.id,
        status: "pending_payment",
        autoRenew: false,
        source: "provider_neutral_setup",
      },
      data: {
        // A pack keeps its credits and simply never refills; a membership
        // runs to the end of its paid period.
        status: input.planKind === "MEMBERSHIP" ? "ending" : "cancelled",
        autoRenew: false,
        nextChargeAt: null,
        source: "provider_neutral_one_period",
        metadata: {
          ...metadata,
          [input.identityKey]: {
            ...identity,
            intentOwner: true,
            activationState: "ONE_PAID_PERIOD",
          },
        } as Prisma.InputJsonObject,
      },
    })
    if (updated.count !== 1) {
      throw new Error("One-period plan changed before it could be closed")
    }
    return true
  })
}
