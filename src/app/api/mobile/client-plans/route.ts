import { NextRequest, NextResponse } from "next/server"
import { describeBillingProblem } from "@/lib/plain-words"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { resolveMembershipCreditProjection } from "@/app/api/booking/[subdomain]/my-subscriptions/membership-credit-projection"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import { createClientCreditSnapshot } from "@/lib/client-credit-snapshot"

const FINISHED_PLAN_STATUSES = ["expired", "cancelled", "canceled"] as const

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok || auth.decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Client session required" }, { status: 401 })
    }

    const decoded = auth.decoded
    const clientId = decoded.clientId || decoded.sub

    const now = new Date()
    const [planRows, clientCredits] = await Promise.all([
      db.clientBookingPlan.findMany({
        where: {
          studioId: auth.studio.id,
          clientId,
          // Only what the member still has. Finished passes and memberships (thousands of old
          // imported ones) buried the Shop.
          AND: [
            // A cancelled plan stays until its last period ends.
            {
              OR: [
                { status: { notIn: [...FINISHED_PLAN_STATUSES] } },
                { status: { in: ["cancelled", "canceled"] }, currentIntervalEnd: { gt: now } },
              ],
            },
            // A class pass counts only while it has classes left on it: hundreds of imported
            // passes still say "active" with nothing left. The credit total is unaffected.
            {
              OR: [
                { kind: { not: "PACK" } },
                {
                  creditGrants: {
                    some: {
                      status: "ACTIVE",
                      remainingCredits: { gt: 0 },
                      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
                    },
                  },
                },
              ],
            },
          ],
        },
        orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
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
        },
        },
      }),
      getClientCreditSummary(db, {
        studio: auth.studio,
        studioId: auth.studio.id,
        clientId,
      }),
    ])
    const plans = planRows.map(({ creditGrants, ...plan }) => {
      const membershipCreditProjection =
        plan.kind === "MEMBERSHIP"
          ? resolveMembershipCreditProjection({
              plan,
              currentGrants: creditGrants,
              now,
            })
          : null

      return {
        ...plan,
        // Members read this in the app: plain words, still empty only when there's no problem.
        billingFailureMessage: describeBillingProblem(plan.billingFailureMessage, "member"),
        remainingCredits: membershipCreditProjection?.remainingCredits ?? null,
        currentIntervalBonusCredits:
          membershipCreditProjection?.currentIntervalBonusCredits ?? 0,
        currentIntervalCreditAllowance:
          membershipCreditProjection?.currentIntervalCreditAllowance ??
          plan.creditsPerInterval ??
          0,
      }
    })

    return NextResponse.json({
      role: "CLIENT",
      studio: toMobileStudioSummary(auth.studio),
      creditSnapshot: createClientCreditSnapshot(clientCredits),
      plans,
    })
  } catch (error) {
    console.error("Mobile client plans error:", error)
    return NextResponse.json({ error: "Failed to load class plans" }, { status: 500 })
  }
}
