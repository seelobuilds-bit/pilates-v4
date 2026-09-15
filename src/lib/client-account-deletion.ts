import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { cancelClientBookingPlan } from "@/lib/client-booking-plans"
import {
  ProviderVaultSubscriptionTransitionError,
  transitionProviderNeutralVaultSubscription,
} from "@/lib/payments/provider-vault-subscription-transitions"

export class ClientAccountDeletionError extends Error {
  constructor(
    readonly code:
      | "CLIENT_NOT_FOUND"
      | "MEMBERSHIP_CANCELLATION_FAILED"
      | "VAULT_CANCELLATION_FAILED"
      | "ACCOUNT_STATE_CHANGED",
    message: string
  ) {
    super(message)
    this.name = "ClientAccountDeletionError"
  }
}

async function cancelRecurringClassPlans(studioId: string, clientId: string) {
  const plans = await db.clientBookingPlan.findMany({
    where: {
      studioId,
      clientId,
      autoRenew: true,
      status: { notIn: ["cancelled", "expired"] },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  })

  for (const plan of plans) {
    try {
      const result = await cancelClientBookingPlan({
        planId: plan.id,
        studioId,
        clientId,
      })
      if (!result.ok) {
        throw new Error("Membership disappeared during cancellation")
      }
    } catch (error) {
      console.error("Account deletion could not cancel a class membership:", error)
      throw new ClientAccountDeletionError(
        "MEMBERSHIP_CANCELLATION_FAILED",
        "We could not safely stop every membership renewal. Your account was not deleted; please try again."
      )
    }
  }
}

async function cancelRecurringVaultAccess(studioId: string, clientId: string) {
  const subscriptions = await db.vaultSubscriber.findMany({
    where: {
      clientId,
      plan: { studioId },
      status: { in: ["active", "past_due", "paused"] },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      stripeSubscriptionId: true,
      providerBillingAgreements: {
        select: { id: true },
        take: 1,
      },
    },
  })

  for (const subscription of subscriptions) {
    try {
      if (subscription.providerBillingAgreements.length > 0) {
        await transitionProviderNeutralVaultSubscription({
          action: "CANCEL",
          studioId,
          clientId,
          vaultSubscriberId: subscription.id,
        })
        continue
      }

      // A legacy remote subscription must be cancelled through its pinned
      // provider before the local account can truthfully report deletion.
      if (subscription.stripeSubscriptionId) {
        throw new Error("Legacy Vault provider cancellation is unavailable")
      }

      await db.vaultSubscriber.updateMany({
        where: { id: subscription.id, clientId },
        data: { status: "cancelled", cancelledAt: new Date() },
      })
    } catch (error) {
      if (error instanceof ProviderVaultSubscriptionTransitionError) {
        console.error("Account deletion could not cancel a Vault subscription:", error.code, error)
      } else {
        console.error("Account deletion could not cancel a Vault subscription:", error)
      }
      throw new ClientAccountDeletionError(
        "VAULT_CANCELLATION_FAILED",
        "We could not safely stop every subscription renewal. Your account was not deleted; please try again."
      )
    }
  }

  const bundleSubscriptions = await db.vaultBundleSubscription.findMany({
    where: {
      clientId,
      bundle: { studioId },
      status: { in: ["active", "past_due", "paused"] },
    },
    select: {
      id: true,
      stripeSubscriptionId: true,
      providerBillingAgreements: { select: { id: true }, take: 1 },
    },
  })

  if (
    bundleSubscriptions.some(
      (subscription) =>
        Boolean(subscription.stripeSubscriptionId) ||
        subscription.providerBillingAgreements.length > 0
    )
  ) {
    throw new ClientAccountDeletionError(
      "VAULT_CANCELLATION_FAILED",
      "We could not safely stop every subscription renewal. Your account was not deleted; please try again."
    )
  }

  if (bundleSubscriptions.length > 0) {
    await db.vaultBundleSubscription.updateMany({
      where: { id: { in: bundleSubscriptions.map((subscription) => subscription.id) }, clientId },
      data: { status: "cancelled", cancelledAt: new Date() },
    })
  }
}

export async function deleteClientAccount(input: {
  studioId: string
  clientId: string
}) {
  const client = await db.client.findFirst({
    where: {
      id: input.clientId,
      studioId: input.studioId,
      isActive: true,
    },
    select: { id: true },
  })
  if (!client) {
    throw new ClientAccountDeletionError("CLIENT_NOT_FOUND", "Client account not found")
  }

  // Provider cancellation is deliberately completed before local identity
  // erasure. A provider failure leaves the account intact so a retry cannot
  // silently orphan a live recurring charge.
  await cancelRecurringClassPlans(input.studioId, input.clientId)
  await cancelRecurringVaultAccess(input.studioId, input.clientId)

  const deletedAt = new Date()
  const replacementEmail = `deleted-${randomUUID()}@deleted.invalid`

  const result = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Client" WHERE id = ${input.clientId} AND "studioId" = ${input.studioId} FOR UPDATE`
    )
    const current = await tx.client.findFirst({
      where: {
        id: input.clientId,
        studioId: input.studioId,
        isActive: true,
      },
      select: { id: true },
    })
    if (!current) return null

    await Promise.all([
      tx.mobilePushDevice.deleteMany({
        where: { studioId: input.studioId, clientId: input.clientId },
      }),
      tx.automationJob.updateMany({
        where: {
          studioId: input.studioId,
          clientId: input.clientId,
          status: { in: ["PENDING", "PROCESSING"] },
        },
        data: {
          status: "CANCELLED",
          cancelledAt: deletedAt,
          skippedReason: "client_account_deleted",
        },
      }),
      tx.waitlist.updateMany({
        where: {
          studioId: input.studioId,
          clientId: input.clientId,
          status: { in: ["WAITING", "NOTIFIED"] },
        },
        data: { status: "CANCELLED" },
      }),
      tx.providerPaymentMethod.updateMany({
        where: { studioId: input.studioId, clientId: input.clientId },
        data: {
          status: "DELETED",
          reusable: false,
          isDefault: false,
          revokedAt: deletedAt,
          deletedAt,
        },
      }),
      tx.storedPaymentMandate.updateMany({
        where: { studioId: input.studioId, clientId: input.clientId },
        data: { status: "REVOKED", revokedAt: deletedAt },
      }),
      tx.providerCustomer.updateMany({
        where: { studioId: input.studioId, clientId: input.clientId },
        data: { status: "DELETED", emailSnapshot: null, metadata: Prisma.JsonNull },
      }),
      tx.clientBookingPlan.updateMany({
        where: { studioId: input.studioId, clientId: input.clientId },
        data: { autoRenew: false },
      }),
      tx.clientNote.deleteMany({
        where: { studioId: input.studioId, clientId: input.clientId },
      }),
    ])

    return tx.client.update({
      where: { id: input.clientId },
      data: {
        email: replacementEmail,
        password: null,
        firstName: "Deleted",
        lastName: "Account",
        phone: null,
        healthIssues: null,
        classNotes: null,
        staffNotes: null,
        birthday: null,
        isActive: false,
        marketingEmailOptIn: false,
        marketingSmsOptIn: false,
        marketingConsentSource: "ACCOUNT_DELETION",
        marketingConsentUpdatedAt: deletedAt,
        credits: 0,
        stripeCustomerId: null,
        resetToken: null,
        resetTokenExpiry: null,
      },
      select: { id: true },
    })
  })

  if (!result) {
    throw new ClientAccountDeletionError(
      "ACCOUNT_STATE_CHANGED",
      "The account changed while deletion was in progress. Please sign in and try again."
    )
  }

  return {
    success: true as const,
    deletedAt: deletedAt.toISOString(),
    retainedRecords:
      "Booking, payment, refund, tax, fraud-prevention, and signed waiver records may be retained where legally required.",
  }
}
