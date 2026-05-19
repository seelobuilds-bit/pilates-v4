import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { upsertClientRecurringBookingPlan } from "@/lib/client-booking-plans"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { getStripe } from "@/lib/stripe"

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
        stripeConnectedAccountId: { in: Array.from(activeAccountIds) },
      },
      select: {
        stripeConnectedAccountId: true,
        stripeCustomerId: true,
      },
    })
    const stripeSyncTargets = [
      ...customerMappings.map((mapping) => ({
        stripeAccountId: mapping.stripeConnectedAccountId,
        stripeCustomerId: mapping.stripeCustomerId,
      })),
      ...(studio.stripeAccountId && client.stripeCustomerId
        ? [{ stripeAccountId: studio.stripeAccountId, stripeCustomerId: client.stripeCustomerId }]
        : []),
    ].filter(
      (target, index, all) =>
        all.findIndex(
          (candidate) =>
            candidate.stripeAccountId === target.stripeAccountId &&
            candidate.stripeCustomerId === target.stripeCustomerId
        ) === index
    )

    if (stripeSyncTargets.length > 0) {
      try {
        const stripe = getStripe()
        for (const syncTarget of stripeSyncTargets) {
          const bookingSubscriptions = await stripe.subscriptions.list(
            {
              customer: syncTarget.stripeCustomerId,
              status: "all",
              limit: 100,
            },
            {
              stripeAccount: syncTarget.stripeAccountId,
            }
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
            const title = subscription.metadata?.offerLabel || "Recurring Subscription"
            const description = `Same ${classSession?.classType.name || "class"} slot every ${intervalCount} ${interval}${intervalCount > 1 ? "s" : ""}.`

            await upsertClientRecurringBookingPlan({
              studioId: studio.id,
              clientId: client.id,
              classTypeName: classSession?.classType.name || subscription.metadata?.classTypeId || title,
              teacherName: classSession
                ? `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`
                : "Assigned Teacher",
              locationName: classSession?.location.name || "Studio",
              pricePerCycle: toMajorCurrencyAmount(unitAmount, currency),
              currency,
              stripeSubscriptionId: subscription.id,
              stripeConnectedAccountId: syncTarget.stripeAccountId,
              nextChargeAt:
                typeof currentPeriodEnd === "number"
                  ? new Date(currentPeriodEnd * 1000)
                  : null,
              title,
              description,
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
            { status: "cancelled" },
          ],
        },
        orderBy: { createdAt: "desc" },
      }),
    ])

    return NextResponse.json({ subscriptions, bookingPlans })
  } catch (error) {
    console.error("Failed to fetch subscriptions:", error)
    return NextResponse.json({ error: "Failed to fetch subscriptions" }, { status: 500 })
  }
}





