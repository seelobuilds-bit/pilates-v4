import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { getMembershipIntervalEnd, readMembershipPauseState } from "@/lib/client-booking-plans"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  STRIPE_PROCESSOR_BACKUP,
  STRIPE_PROCESSOR_PRIMARY,
} from "@/lib/stripe-payment-processor"
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"

const PRIVATE_PROVIDER_REFERENCE_FIELDS = new Set([
  "stripeSubscriptionId",
  "stripePaymentMethodId",
  "stripeConnectedAccountId",
  "stripeCustomerId",
  "stripeProcessor",
  "providerAccountScopeId",
  "providerCustomerId",
  "providerPaymentMethodId",
  "initialProviderPaymentId",
])

function omitPrivateProviderReferences<T extends object>(value: T) {
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => !PRIVATE_PROVIDER_REFERENCE_FIELDS.has(key))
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
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const client = await db.client.findUnique({
      where: { id: decoded.clientId }
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const shouldDiscoverLegacyStripeSubscriptions =
      resolvePaymentProviderForStudio(studio) === "STRIPE"
    const stripeAccountRecords = shouldDiscoverLegacyStripeSubscriptions &&
      studio.multiStripeAccountsAllowed && studio.multiStripeAccountsEnabled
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
    const customerMappings = shouldDiscoverLegacyStripeSubscriptions
      ? await db.clientStripeCustomer.findMany({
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
      : []
    const stripeSyncTargets = shouldDiscoverLegacyStripeSubscriptions ? [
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
    ) : []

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

            await db.clientBookingPlan.upsert({
              where: { stripeSubscriptionId: subscription.id },
              update: {
                status: "active",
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
                nextChargeAt: currentIntervalEnd,
                stripeConnectedAccountId: runtime.accountScopeId,
                stripeProcessor: runtime.processor,
              },
              create: {
                studioId: studio.id,
                clientId: client.id,
                kind: "MEMBERSHIP",
                status: "active",
                title,
                description,
                autoRenew: true,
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
                stripeSubscriptionId: subscription.id,
                stripeConnectedAccountId: runtime.accountScopeId,
                stripeProcessor: runtime.processor,
                paymentProvider: "STRIPE",
                providerAccountScopeId: runtime.accountScopeId,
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
    const [subscriptions, bookingPlans] = await Promise.all([
      db.vaultSubscriber.findMany({
        where: {
          clientId: client.id,
          OR: [
            { status: "active" },
            { status: "cancelled", currentPeriodEnd: { gt: now } },
          ],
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
          }
        },
        orderBy: { createdAt: "desc" }
      }),
      db.clientBookingPlan.findMany({
        where: {
          clientId: client.id,
          OR: [
            { status: "active" },
            { status: "ending" },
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
                },
                _sum: {
                  remainingCredits: true,
                },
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

        const publicPlan = omitPrivateProviderReferences(plan)
        return {
          ...publicPlan,
          membershipPause: readMembershipPauseState(plan.metadata),
          remainingCredits:
            plan.kind === "PACK"
              ? packRemainingCredits?._sum.remainingCredits ?? 0
              : null,
          nextIntervalStart,
          nextIntervalEnd,
          nextIntervalReservedCredits,
          nextIntervalAvailableCredits: Math.max(0, creditsPerInterval - nextIntervalReservedCredits),
        }
      })
    )

    const publicSubscriptions = subscriptions.map((subscription) => {
      return omitPrivateProviderReferences(subscription)
    })
    return NextResponse.json({
      subscriptions: publicSubscriptions,
      bookingPlans: bookingPlansWithReservations,
    })
  } catch (error) {
    console.error("Failed to fetch subscriptions:", error)
    return NextResponse.json({ error: "Failed to fetch subscriptions" }, { status: 500 })
  }
}
