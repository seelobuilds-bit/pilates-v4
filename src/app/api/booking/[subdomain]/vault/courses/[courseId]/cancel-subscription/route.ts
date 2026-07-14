import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { revokeRyftStoredPaymentConsentLineage } from "@/lib/ryft-consent-service"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string; courseId: string }> }
) {
  try {
    const { subdomain, courseId } = await params
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true },
    })
    if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Please sign in before cancelling" }, { status: 401 })
    }

    const result = await db.$transaction(async (tx) => {
      const enrollment = await tx.vaultEnrollment.findUnique({
        where: {
          courseId_clientId: {
            courseId,
            clientId: decoded.clientId,
          },
        },
        include: {
          course: {
            select: { studioId: true, pricingType: true, title: true },
          },
        },
      })
      if (!enrollment || enrollment.course.studioId !== studio.id) {
        throw new Error("Vault course subscription not found")
      }
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "VaultEnrollment" WHERE id = ${enrollment.id} FOR UPDATE`
      )
      const current = await tx.vaultEnrollment.findUniqueOrThrow({
        where: { id: enrollment.id },
      })
      if (enrollment.course.pricingType !== "SUBSCRIPTION" || !current.subscriptionStatus) {
        throw new Error("This enrollment is not a course subscription")
      }
      if (current.subscriptionStatus === "cancelled") {
        return {
          id: current.id,
          courseId,
          courseTitle: enrollment.course.title,
          subscriptionStatus: "cancelled",
          accessEndsAt: current.expiresAt,
        }
      }
      if (current.billingInProgress) {
        throw new Error(
          "A renewal is already being reconciled. Wait for it to finish before cancelling."
        )
      }

      const accessEndsAt =
        current.nextBillingDate && current.expiresAt
          ? new Date(Math.min(current.nextBillingDate.getTime(), current.expiresAt.getTime()))
          : current.nextBillingDate || current.expiresAt
      const updated = await tx.vaultEnrollment.update({
        where: { id: current.id },
        data: {
          subscriptionStatus: "cancelled",
          nextBillingDate: null,
          expiresAt: accessEndsAt,
          billingInProgress: false,
          billingAttemptCount: 0,
          nextBillingRetryAt: null,
          billingFailureMessage: null,
        },
      })
      let consentRevoked = false
      if (
        current.paymentProvider === "RYFT" &&
        current.providerAccountScopeId &&
        current.providerPaymentMethodId &&
        current.initialProviderPaymentId
      ) {
        const origin = {
          paymentProvider: "RYFT" as const,
          providerAccountScopeId: current.providerAccountScopeId,
          providerPaymentMethodId: current.providerPaymentMethodId,
          initialProviderPaymentId: current.initialProviderPaymentId,
        }
        const [otherEnrollment, otherSubscriber, otherBookingPlan] = await Promise.all([
          tx.vaultEnrollment.findFirst({
            where: {
              id: { not: current.id },
              clientId: decoded.clientId,
              course: { studioId: studio.id, pricingType: "SUBSCRIPTION" },
              subscriptionStatus: { in: ["active", "past_due", "paused"] },
              ...origin,
            },
            select: { id: true },
          }),
          tx.vaultSubscriber.findFirst({
            where: {
              clientId: decoded.clientId,
              plan: { studioId: studio.id },
              status: { not: "cancelled" },
              ...origin,
            },
            select: { id: true },
          }),
          tx.clientBookingPlan.findFirst({
            where: {
              clientId: decoded.clientId,
              studioId: studio.id,
              kind: "MEMBERSHIP",
              autoRenew: true,
              status: { notIn: ["cancelled", "expired"] },
              ...origin,
            },
            select: { id: true },
          }),
        ])
        if (!otherEnrollment && !otherSubscriber && !otherBookingPlan) {
          const revoked = await revokeRyftStoredPaymentConsentLineage(tx, {
            accountScopeId: current.providerAccountScopeId,
            providerPaymentMethodId: current.providerPaymentMethodId,
            initialProviderPaymentId: current.initialProviderPaymentId,
            clientId: decoded.clientId,
            studioId: studio.id,
            usage: "RECURRING",
          })
          consentRevoked = revoked.count > 0
        }
      }
      return {
        id: updated.id,
        courseId,
        courseTitle: enrollment.course.title,
        subscriptionStatus: updated.subscriptionStatus,
        accessEndsAt: updated.expiresAt,
        consentRevoked,
      }
    })

    return NextResponse.json({ success: true, enrollment: result })
  } catch (error) {
    console.error("Failed to cancel Vault course subscription:", error)
    const message = error instanceof Error ? error.message : "Failed to cancel subscription"
    const status = /sign in/i.test(message)
      ? 401
      : /not found/i.test(message)
        ? 404
        : /not a course subscription/i.test(message)
          ? 400
          : /already being reconciled/i.test(message)
            ? 409
            : 500
    return NextResponse.json({ error: message }, { status })
  }
}
