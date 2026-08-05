import { db } from "@/lib/db"
import {
  detectSubscriptionBillingBacklog,
  type SubscriptionBillingBacklogMembership,
  type SubscriptionBillingBacklogReader,
  type SubscriptionBillingBacklogVaultSubscription,
  type SubscriptionBillingRolloutConfig,
} from "./subscription-billing-backlog"

export const SUBSCRIPTION_BILLING_BACKLOG_READ_ONLY = true as const

export function createSubscriptionBillingBacklogReader(
  reader: Pick<typeof db, "clientBookingPlan" | "vaultSubscriber"> = db,
  options: { studioId?: string } = {}
): SubscriptionBillingBacklogReader {
  return {
    async listMemberships({ asOf, take }) {
      // Do not add rollout or a lower due-window cutoff here. The detector must
      // see old debt and disabled/not-allowlisted studios even when charging cannot.
      const rows = await reader.clientBookingPlan.findMany({
        where: {
          ...(options.studioId ? { studioId: options.studioId } : {}),
          kind: "MEMBERSHIP",
          status: {
            in: [
              "active",
              "authentication_required",
              "billing",
              "broken",
              "ending",
              "manual_review",
              "past_due",
              "paused",
              "payment_method_required",
              "pending_payment",
              "unpaid",
            ],
          },
          OR: [
            // This upper bound removes healthy future renewals but deliberately
            // has no `gte`, so subscriptions missed months ago remain visible.
            { nextChargeAt: { lte: asOf } },
            { nextChargeAt: null },
            {
              status: {
                in: [
                  "authentication_required",
                  "broken",
                  "ending",
                  "manual_review",
                  "paused",
                  "payment_method_required",
                  "unpaid",
                ],
              },
            },
          ],
        },
        orderBy: [{ nextChargeAt: "asc" }, { id: "asc" }],
        take,
        select: {
          id: true,
          studioId: true,
          status: true,
          autoRenew: true,
          nextChargeAt: true,
          stripeSubscriptionId: true,
          stripeProcessor: true,
          studio: { select: { id: true, subdomain: true } },
          providerBillingAgreements: {
            select: {
              id: true,
              status: true,
              billingMode: true,
              cancelAtPeriodEnd: true,
              providerAccountId: true,
            },
          },
          billingAttempts: {
            where: { status: { in: ["SCHEDULED", "PROCESSING"] } },
            orderBy: [{ scheduledFor: "asc" }, { attemptNumber: "asc" }],
            select: {
              id: true,
              attemptNumber: true,
              status: true,
              scheduledFor: true,
              retryDecision: true,
            },
          },
        },
      })
      return rows as unknown as SubscriptionBillingBacklogMembership[]
    },

    async listVaultSubscriptions({ asOf, take }) {
      const rows = await reader.vaultSubscriber.findMany({
        where: {
          ...(options.studioId
            ? { plan: { studioId: options.studioId } }
            : {}),
          AND: [
            {
              OR: [
                { stripeProcessor: "PROVIDER_NEUTRAL" },
                { providerBillingAgreements: { some: {} } },
              ],
            },
            {
              OR: [
                { currentPeriodEnd: { lte: asOf } },
                {
                  status: {
                    in: [
                      "authentication_required",
                      "broken",
                      "manual_review",
                      "paused",
                      "payment_method_required",
                      "unpaid",
                    ],
                  },
                },
              ],
            },
          ],
        },
        orderBy: [{ currentPeriodEnd: "asc" }, { id: "asc" }],
        take,
        select: {
          id: true,
          status: true,
          interval: true,
          currentPeriodEnd: true,
          stripeConnectedAccountId: true,
          stripeProcessor: true,
          clientId: true,
          teacherId: true,
          userId: true,
          plan: {
            select: {
              studioId: true,
              isActive: true,
              monthlyPrice: true,
              quarterlyPrice: true,
              yearlyPrice: true,
              studio: { select: { id: true, subdomain: true } },
            },
          },
          providerBillingAgreements: {
            select: {
              id: true,
              status: true,
              billingMode: true,
              cancelAtPeriodEnd: true,
              providerAccountId: true,
              operations: {
                where: {
                  type: "CHARGE_SAVED_METHOD",
                  status: "TERMINAL_FAILED",
                  nextRetryAt: { lte: asOf },
                },
                orderBy: [{ nextRetryAt: "asc" }, { id: "asc" }],
                select: {
                  id: true,
                  type: true,
                  status: true,
                  nextRetryAt: true,
                },
              },
            },
          },
        },
      })
      return rows as unknown as SubscriptionBillingBacklogVaultSubscription[]
    },
  }
}

export async function collectSubscriptionBillingBacklog(options: {
  now?: Date
  config?: SubscriptionBillingRolloutConfig
  scanLimitPerSource?: number
  exampleLimit?: number
  reader?: SubscriptionBillingBacklogReader
  studioId?: string
} = {}) {
  return detectSubscriptionBillingBacklog({
    reader:
      options.reader ||
      createSubscriptionBillingBacklogReader(db, {
        studioId: options.studioId,
      }),
    now: options.now,
    config: options.config,
    scanLimitPerSource: options.scanLimitPerSource,
    exampleLimit: options.exampleLimit,
  })
}
