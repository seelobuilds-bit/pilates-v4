import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { resolveMembershipRemainingCredits } from "@/app/api/booking/[subdomain]/my-subscriptions/membership-credit-projection"

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok || auth.decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Client session required" }, { status: 401 })
    }

    const decoded = auth.decoded
    const clientId = decoded.clientId || decoded.sub

    const now = new Date()
    const planRows = await db.clientBookingPlan.findMany({
      where: {
        studioId: auth.studio.id,
        clientId,
      },
      orderBy: [
        { status: "asc" },
        { updatedAt: "desc" },
      ],
      select: {
        id: true,
        kind: true,
        status: true,
        title: true,
        description: true,
        autoRenew: true,
        creditsPerRenewal: true,
        creditsPerInterval: true,
        creditsUsedInInterval: true,
        pricePerCycle: true,
        currency: true,
        billingInterval: true,
        billingIntervalCount: true,
        currentIntervalStart: true,
        currentIntervalEnd: true,
        nextChargeAt: true,
        failedBillingAt: true,
        billingFailureMessage: true,
        classTypeName: true,
        teacherName: true,
        locationName: true,
        cancelledAt: true,
        updatedAt: true,
        creditGrants: {
          where: { kind: "MEMBERSHIP" },
          orderBy: [{ startsAt: "desc" }, { grantedAt: "desc" }, { id: "desc" }],
          select: {
            status: true,
            remainingCredits: true,
            startsAt: true,
            expiresAt: true,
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
        },
      },
    })
    const plans = planRows.map(({ creditGrants, ...plan }) => ({
      ...plan,
      remainingCredits:
        plan.kind === "MEMBERSHIP"
          ? resolveMembershipRemainingCredits({
              plan,
              currentGrants: creditGrants,
              now,
            })
          : null,
    }))

    return NextResponse.json({
      role: "CLIENT",
      studio: toMobileStudioSummary(auth.studio),
      plans,
    })
  } catch (error) {
    console.error("Mobile client plans error:", error)
    return NextResponse.json({ error: "Failed to load class plans" }, { status: 500 })
  }
}
