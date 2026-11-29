import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { visibleVaultSubscriptionsWhere } from "@/lib/vault-access"
import { getMembershipIntervalEnd, readMembershipPauseState } from "@/lib/client-booking-plans"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  STRIPE_PROCESSOR_BACKUP,
  STRIPE_PROCESSOR_PRIMARY,
} from "@/lib/stripe-payment-processor"
import { resolveMembershipCreditProjection } from "./membership-credit-projection"
import { resolveMembershipPauseStatus, resolveRestartPeriodEnd } from "@/lib/membership-pause-state"
import { countBookingsBeyondRestartPeriod, studioCanTakeRenewalPayments } from "@/lib/membership-pause-actions"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { creditGrantPaymentEligibilityWhere } from "@/lib/location-scoped-credits"
import { privateJson } from "@/lib/private-api-response"
import { resolveSingleProviderBillingAuthority } from "@/lib/payments/provider-billing-authority"
import { providerAccountSettlementTransition } from "@/lib/payments/provider-switch-safety"
import {
  vaultBundlePaymentRecoveryDecision,
  vaultPaymentRecoveryBoundary,
} from "@/lib/payments/provider-vault-payment-method-recovery"

function wasPlanRevokedForFullRefund(metadata: unknown) {
  return Boolean(
    metadata &&
    typeof metadata === "object" &&
    !Array.isArray(metadata) &&
    "fullRefundEntitlementRevoked" in metadata
  )
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  const { subdomain } = await params

  try {
    const studio = await db.studio.findUnique({
      where: { subdomain }
    })

    if (!studio) {
      return privateJson({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded) {
      return privateJson({ error: "Not authenticated" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return privateJson({ error: "Invalid token" }, { status: 401 })
    }

    const client = await db.client.findUnique({
      where: { id: decoded.clientId }
    })

    if (!client) {
      return privateJson({ error: "Client not found" }, { status: 404 })
    }

    const stripeAccountRecords = studio.multiStripeAccountsAllowed && studio.multiStripeAccountsEnabled
      ? await db.studioStripeAccount.findMany({
          where: {
            studioId: studio.id,
            disabledAt: null,
            status: { not: "DISABLED" },
          },
          select: { stripeAccountId: true },
        })
      : []
    const activeAccountIds = new Set([
      ...stripeAccountRecords.map((account) => account.stripeAccountId),
      ...(studio.stripeAccountId ? [studio.stripeAccountId] : []),
    ])
    const customerMappings = await db.clientStripeCustomer.findMany({
      where: {
        studioId: studio.id,
        clientId: client.id,
        OR: [
          { stripeProcessor: STRIPE_PROCESSOR_BACKUP },
          {
            stripeProcessor: STRIPE_PROCESSOR_PRIMARY,
            stripeConnectedAccountId: { in: Array.from(activeAccountIds) },
          },
        ],
      },
      select: {
        stripeConnectedAccountId: true,
        stripeCustomerId: true,
        stripeProcessor: true,
      },
    })
    const stripeSyncTargets = [
      ...customerMappings.map((mapping) => ({
        accountScopeId: mapping.stripeConnectedAccountId,
        stripeCustomerId: mapping.stripeCustomerId,
        stripeProcessor: mapping.stripeProcessor,
      })),
      ...(studio.stripeAccountId && client.stripeCustomerId
        ? [{
            accountScopeId: studio.stripeAccountId,
            stripeCustomerId: client.stripeCustomerId,
            stripeProcessor: STRIPE_PROCESSOR_PRIMARY,
          }]
        : []),
    ].filter(
      (target, index, all) =>
        all.findIndex(
          (candidate) =>
            candidate.accountScopeId === target.accountScopeId &&
            candidate.stripeProcessor === target.stripeProcessor &&
            candidate.stripeCustomerId === target.stripeCustomerId
        ) === index
    )

    if (stripeSyncTargets.length > 0) {
      try {
        for (const syncTarget of stripeSyncTargets) {
          const runtime = getStripeRuntime(syncTarget.stripeProcessor, syncTarget.accountScopeId)
          const bookingSubscriptions = await runtime.stripe.subscriptions.list(
            {
              customer: syncTarget.stripeCustomerId,
              status: "all",
              limit: 100,
            },
            getStripeRequestOptions(runtime)
          )

          for (const subscription of bookingSubscriptions.data) {
            if (
              !["active", "trialing", "past_due", "unpaid", "incomplete"].includes(subscription.status) ||
              (subscription.metadata?.type !== "weekly_class_booking" &&
                subscription.metadata?.type !== "class_booking_subscription")
            ) {
              continue
            }

            const existingBookingPlan = await db.clientBookingPlan.findUnique({
              where: { stripeSubscriptionId: subscription.id },
              select: {
                metadata: true,
                status: true,
                autoRenew: true,
                cancelledAt: true,
                nextChargeAt: true,
              },
            })
            if (wasPlanRevokedForFullRefund(existingBookingPlan?.metadata)) {
              continue
            }

            const classSession = subscription.metadata?.classSessionId
              ? await db.classSession.findFirst({
                  where: {
                    id: subscription.metadata.classSessionId,
                    studioId: studio.id,
                  },
                  include: {
                    classType: true,
                    teacher: { include: { user: true } },
                    location: true,
                  },
                })
              : null

            const firstItem = subscription.items.data[0]
            const unitAmount = firstItem?.price?.unit_amount ?? 0
            const currency = subscription.currency || studio.stripeCurrency || "usd"
            const currentPeriodEnd =
              (subscription as { current_period_end?: number }).current_period_end

            const interval = firstItem?.price?.recurring?.interval || subscription.metadata?.recurringInterval || "week"
            const intervalCount = firstItem?.price?.recurring?.interval_count || Number.parseInt(subscription.metadata?.recurringIntervalCount || "1", 10) || 1
            const title = subscription.metadata?.offerLabel || "Membership"
            const creditsPerInterval = Number.parseInt(subscription.metadata?.creditsPerInterval || "1", 10) || 1
            const billingInterval = interval === "month" ? "month" : "week"
            const currentIntervalStart = new Date(subscription.created * 1000)
            const currentIntervalEnd =
              typeof currentPeriodEnd === "number"
                ? new Date(currentPeriodEnd * 1000)
                : new Date(Date.now() + (billingInterval === "month" ? 30 : 7) * intervalCount * 24 * 60 * 60 * 1000)
            const description = `${creditsPerInterval} class credit${creditsPerInterval === 1 ? "" : "s"} every ${intervalCount} ${billingInterval}${intervalCount > 1 ? "s" : ""}.`
            const locallyStopped = Boolean(
              existingBookingPlan &&
                (!existingBookingPlan.autoRenew ||
                  existingBookingPlan.status === "ending" ||
                  existingBookingPlan.status === "cancelled")
            )
            const providerStopped =
              subscription.cancel_at_period_end || Boolean(subscription.canceled_at)
            const shouldRemainStopped = providerStopped || locallyStopped
            const stoppedStatus =
              existingBookingPlan?.status === "cancelled" ? "cancelled" : "ending"

            await db.clientBookingPlan.upsert({
              where: { stripeSubscriptionId: subscription.id },
              update: {
                status: shouldRemainStopped ? stoppedStatus : "active",
                autoRenew: !shouldRemainStopped,
                title,
                description,
                classTypeName: classSession?.classType.name || subscription.metadata?.classTypeId || title,
                teacherName: classSession
                  ? `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`
                  : "Assigned Teacher",
                locationName: classSession?.location.name || "Studio",
                locationId: classSession?.location.id || null,
                pricePerCycle: toMajorCurrencyAmount(unitAmount, currency),
                currency,
                billingInterval,
                billingIntervalCount: intervalCount,
                creditsPerInterval,
                currentIntervalStart,
                currentIntervalEnd,
                nextChargeAt: shouldRemainStopped
                  ? existingBookingPlan?.nextChargeAt || currentIntervalEnd
                  : currentIntervalEnd,
                cancelledAt: shouldRemainStopped
                  ? existingBookingPlan?.cancelledAt || new Date()
                  : null,
                stripeConnectedAccountId: runtime.accountScopeId,
                stripeProcessor: runtime.processor,
              },
              create: {
                studioId: studio.id,
                clientId: client.id,
                kind: "MEMBERSHIP",
                status: providerStopped ? "ending" : "active",
                title,
                description,
                autoRenew: !providerStopped,
                classTypeName: classSession?.classType.name || subscription.metadata?.classTypeId || title,
                teacherName: classSession
                  ? `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`
                  : "Assigned Teacher",
                locationName: classSession?.location.name || "Studio",
                locationId: classSession?.location.id || null,
                pricePerCycle: toMajorCurrencyAmount(unitAmount, currency),
                currency,
                billingInterval,
                billingIntervalCount: intervalCount,
                creditsPerInterval,
                creditsUsedInInterval: 0,
                currentIntervalStart,
                currentIntervalEnd,
                nextChargeAt: currentIntervalEnd,
                cancelledAt: providerStopped ? new Date() : null,
                stripeSubscriptionId: subscription.id,
                stripeConnectedAccountId: runtime.accountScopeId,
                stripeProcessor: runtime.processor,
                source: "legacy_stripe_subscription_sync",
              },
            })
          }
        }
      } catch (stripeSyncError) {
        console.error("Failed to sync class subscriptions:", stripeSyncError)
      }
    }

    // Get client's vault subscriptions
    const now = new Date()
    const [subscriptions, bundleSubscriptions, bookingPlans] = await Promise.all([
      db.vaultSubscriber.findMany({
        where: {
          clientId: client.id,
          ...visibleVaultSubscriptionsWhere(),
        },
        include: {
          plan: {
            select: {
              id: true,
              name: true,
              audience: true,
              monthlyPrice: true,
              yearlyPrice: true,
              features: true,
              description: true,
              communityChat: {
                select: {
                  id: true,
                  isEnabled: true
                }
              }
            }
          },
          providerBillingAgreements: {
            orderBy: [{ version: "desc" }, { createdAt: "desc" }],
            select: {
              id: true,
              version: true,
              billingMode: true,
              status: true,
              externalSubscriptionId: true,
              cancelAtPeriodEnd: true,
              canceledAt: true,
              currentPeriodStart: true,
              currentPeriodEnd: true,
              metadata: true,
            },
          },
        },
        orderBy: { createdAt: "desc" }
      }),
      db.vaultBundleSubscription.findMany({
        where: {
          clientId: client.id,
          bundle: { studioId: studio.id },
          status: {
            in: [
              "active",
              "cancelled",
              "past_due",
              "payment_method_required",
              "manual_review",
              "broken",
            ],
          },
        },
        select: {
          id: true,
          status: true,
          startedAt: true,
          cancelledAt: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          bundle: {
            select: {
              id: true,
              title: true,
              currency: true,
              subscriptionInterval: true,
              isSubscription: true,
            },
          },
        },
        orderBy: { startedAt: "desc" },
      }),
      db.clientBookingPlan.findMany({
        where: {
          clientId: client.id,
          OR: [
            { status: "active" },
            { status: "ending" },
            { status: "pending_payment" },
            { status: "payment_method_required" },
            { status: "authentication_required" },
            { status: "paused" },
            { status: "manual_review" },
            { status: "cancelled" },
          ],
        },
        orderBy: { createdAt: "desc" },
      }),
    ])

    const bookingPlansWithReservations = await Promise.all(
      bookingPlans.map(async (plan) => {
        const creditsPerInterval = plan.creditsPerInterval || 0
        const packRemainingCredits =
          plan.kind === "PACK"
            ? await db.clientCreditGrant.aggregate({
                where: {
                  studioId: studio.id,
                  clientId: client.id,
                  clientBookingPlanId: plan.id,
                  status: "ACTIVE",
                  remainingCredits: { gt: 0 },
                  startsAt: { lte: now },
                  AND: [
                    { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
                    creditGrantPaymentEligibilityWhere(),
                  ],
                },
                _sum: {
                  remainingCredits: true,
                },
              })
            : null
        const currentMembershipGrants =
          plan.kind === "MEMBERSHIP"
            ? await db.clientCreditGrant.findMany({
                where: {
                  studioId: studio.id,
                  clientId: client.id,
                  clientBookingPlanId: plan.id,
                  kind: "MEMBERSHIP",
                  startsAt: {
                    ...(plan.currentIntervalStart ? { gte: plan.currentIntervalStart } : {}),
                    ...(plan.currentIntervalEnd ? { lt: plan.currentIntervalEnd } : { lte: now }),
                  },
                  OR: [
                    { expiresAt: null },
                    { expiresAt: { gt: plan.currentIntervalStart || now } },
                  ],
                },
                orderBy: [{ startsAt: "desc" }, { grantedAt: "desc" }, { id: "desc" }],
                select: {
                  status: true,
                  totalCredits: true,
                  remainingCredits: true,
                  startsAt: true,
                  expiresAt: true,
                  metadata: true,
                  payment: {
                    select: {
                      amount: true,
                      currency: true,
                      status: true,
                      refunds: {
                        where: {
                          status: {
                            in: ["SUCCEEDED", "REQUESTING", "PENDING", "REQUIRES_ACTION"],
                          },
                        },
                        select: {
                          amountMinor: true,
                          currency: true,
                          status: true,
                        },
                      },
                    },
                  },
                },
              })
            : null
        const membershipCreditProjection =
          plan.kind === "MEMBERSHIP"
              ? resolveMembershipCreditProjection({
                plan,
                currentGrants: currentMembershipGrants || [],
                now,
              })
            : null
        const nextIntervalStart = plan.autoRenew ? plan.nextChargeAt || plan.currentIntervalEnd : null
        const nextIntervalEnd =
          plan.kind === "MEMBERSHIP" && nextIntervalStart && plan.billingInterval && plan.billingIntervalCount
            ? getMembershipIntervalEnd({
                start: nextIntervalStart,
                billingInterval: plan.billingInterval,
                billingIntervalCount: plan.billingIntervalCount,
              })
            : null

        const nextIntervalReservedCredits =
          plan.kind === "MEMBERSHIP" && nextIntervalStart && nextIntervalEnd
            ? await db.clientCreditLedger.count({
                where: {
                  studioId: studio.id,
                  clientId: client.id,
                  clientBookingPlanId: plan.id,
                  reason: "membership_future_booking",
                  booking: {
                    status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
                    classSession: {
                      startTime: {
                        gte: nextIntervalStart,
                        lt: nextIntervalEnd,
                      },
                    },
                  },
                },
              })
            : 0

        // Pause state for the member's plan card; "Restart now" needs a saved card
        // set up for renewals and the studio's renewals running.
        const membershipPauseStatus = resolveMembershipPauseStatus(plan, now)
        const restartPeriodEnd =
          membershipPauseStatus.state === "in_progress"
            ? resolveRestartPeriodEnd({
                restartAt: now,
                billingInterval: plan.billingInterval,
                billingIntervalCount: plan.billingIntervalCount,
              })
            : null
        const restartPreview =
          membershipPauseStatus.state === "in_progress"
            ? {
                available:
                  studioCanTakeRenewalPayments(studio) &&
                  (await db.providerBillingAgreement.count({
                    where: { clientBookingPlanId: plan.id, status: "ACTIVE", billingMode: "CURRENT_SCHEDULED" },
                  })) === 1,
                amount: plan.pricePerCycle,
                currency: plan.currency,
                credits: plan.creditsPerInterval,
                periodStart: now.toISOString(),
                periodEnd: restartPeriodEnd?.toISOString() || null,
                laterBookings: restartPeriodEnd
                  ? await countBookingsBeyondRestartPeriod({
                      studioId: studio.id,
                      clientId: client.id,
                      planId: plan.id,
                      restartPeriodEnd,
                    })
                  : 0,
              }
            : null

        return {
          ...plan,
          membershipPause: readMembershipPauseState(plan.metadata),
          membershipPauseStatus,
          restartPreview,
          remainingCredits:
            plan.kind === "PACK"
              ? packRemainingCredits?._sum.remainingCredits ?? 0
              : plan.kind === "MEMBERSHIP"
                ? membershipCreditProjection?.remainingCredits ?? 0
                : null,
          currentIntervalBonusCredits:
            membershipCreditProjection?.currentIntervalBonusCredits ?? 0,
          currentIntervalCreditAllowance:
            membershipCreditProjection?.currentIntervalCreditAllowance ?? creditsPerInterval,
          nextIntervalStart,
          nextIntervalEnd,
          nextIntervalReservedCredits,
          nextIntervalAvailableCredits: Math.max(0, creditsPerInterval - nextIntervalReservedCredits),
        }
      })
    )

    const recoveryStatuses = new Set([
      "past_due",
      "paused",
      "authentication_required",
      "payment_method_required",
      "manual_review",
      "broken",
      "unpaid",
    ])
    const subscriptionsWithRecovery = subscriptions.map(
      ({ providerBillingAgreements, ...subscription }) => {
        if (!recoveryStatuses.has(subscription.status)) {
          return { ...subscription, providerPaymentRecovery: null }
        }
        const authority = resolveSingleProviderBillingAuthority(
          providerBillingAgreements
        )
        if (authority.kind === "AMBIGUOUS") {
          return {
            ...subscription,
            providerPaymentRecovery: {
              eligible: false,
              reason: "AMBIGUOUS_BILLING_AUTHORITY",
              message:
                "Automatic payments are on hold while the studio checks your subscription. Nothing extra will be charged.",
              paidAccessUntil: subscription.currentPeriodEnd,
            },
          }
        }
        if (authority.kind !== "EXACT") {
          return {
            ...subscription,
            providerPaymentRecovery: {
              eligible: false,
              reason: "BILLING_AUTHORITY_REVIEW_REQUIRED",
              message:
                "Automatic payments are on hold while the studio checks your subscription. Nothing extra will be charged.",
              paidAccessUntil: subscription.currentPeriodEnd,
            },
          }
        }
        const agreement = authority.authority
        const boundary = vaultPaymentRecoveryBoundary({
          billingMode: agreement.billingMode,
          externalSubscriptionId: agreement.externalSubscriptionId,
          agreementStatus: agreement.status,
          agreementCancelAtPeriodEnd: agreement.cancelAtPeriodEnd,
          agreementCanceledAt: agreement.canceledAt,
          agreementCurrentPeriodStart: agreement.currentPeriodStart,
          agreementCurrentPeriodEnd: agreement.currentPeriodEnd,
          agreementTransitionReason: providerAccountSettlementTransition({
            agreementStatus: agreement.status,
            agreementMetadata: agreement.metadata,
          }),
          subscriberStatus: subscription.status,
          subscriberCanceledAt: subscription.cancelledAt,
          subscriberCurrentPeriodStart: subscription.currentPeriodStart,
          subscriberCurrentPeriodEnd: subscription.currentPeriodEnd,
          now,
        })
        if (boundary.eligible) {
          return {
            ...subscription,
            providerPaymentRecovery: {
              eligible: true,
              reason: "NEW_PAYMENT_METHOD_REQUIRED",
              message:
                "The studio has changed how it takes payments. Please add your card again. You keep your access, and nothing is charged today.",
              paidAccessUntil: subscription.currentPeriodEnd,
              resumesAt: boundary.effectiveAt,
            },
          }
        }
        const providerManaged = boundary.reason === "PROVIDER_MANAGED"
        return {
          ...subscription,
          providerPaymentRecovery: {
            eligible: false,
            reason: boundary.reason,
            message: providerManaged
              ? "This subscription may still be active with the previous processor. The studio must reconcile it before replacement billing can be created."
              : "Billing remains stopped because this subscription needs a studio safety review.",
            paidAccessUntil: subscription.currentPeriodEnd,
          },
        }
      }
    )

    const bundleRecovery = vaultBundlePaymentRecoveryDecision()
    const bundleSubscriptionsWithRecovery = bundleSubscriptions.map(
      (subscription) => ({
        ...subscription,
        providerPaymentRecovery: recoveryStatuses.has(subscription.status)
          ? {
              ...bundleRecovery,
              paidAccessUntil: subscription.currentPeriodEnd,
            }
          : null,
      })
    )

    const memberCanEndPauseEarly = bookingPlansWithReservations.some((plan) => plan.kind === "MEMBERSHIP")
      ? await isStudioFeatureOn(studio.id, "memberships.memberEndsPauseEarly")
      : false

    return privateJson({
      subscriptions: subscriptionsWithRecovery,
      bundleSubscriptions: bundleSubscriptionsWithRecovery,
      bookingPlans: bookingPlansWithReservations,
      memberCanEndPauseEarly,
    })
  } catch (error) {
    console.error("Failed to fetch subscriptions:", error)
    return privateJson({ error: "Failed to fetch subscriptions" }, { status: 500 })
  }
}
