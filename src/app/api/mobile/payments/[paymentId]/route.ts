import { NextRequest, NextResponse } from "next/server"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"

function toMajorPaymentAmount(amountInMinorUnits: number | null, currency: string | null) {
  return amountInMinorUnits === null ? null : toMajorCurrencyAmount(amountInMinorUnits, currency)
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ paymentId: string }> }
) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded

    if (decoded.role !== "OWNER") {
      return NextResponse.json({ error: "Payments are available to studio owners only" }, { status: 403 })
    }

    const studio = auth.studio
    const studioSummary = toMobileStudioSummary(studio)

    const { paymentId } = await params

    const payment = await db.payment.findFirst({
      where: {
        id: paymentId,
        studioId: studio.id,
      },
      select: {
        id: true,
        amount: true,
        currency: true,
        status: true,
        description: true,
        createdAt: true,
        updatedAt: true,
        receiptUrl: true,
        failureMessage: true,
        refundedAmount: true,
        refundedAt: true,
        origin: true,
        collectionMethod: true,
        cardPresent: true,
        mobileTapToPayReference: true,
        provider: true,
        providerAccountScopeId: true,
        providerPaymentSessionId: true,
        providerTransactionId: true,
        providerCustomerId: true,
        providerPaymentMethodId: true,
        stripePaymentIntentId: true,
        stripeChargeId: true,
        stripeRefundId: true,
        stripeCheckoutSessionId: true,
        stripeFee: true,
        applicationFee: true,
        netAmount: true,
        refunds: {
          where: { status: { in: ["PENDING", "SUCCEEDED"] } },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: {
            provider: true,
            providerRefundId: true,
            stripeRefundId: true,
          },
        },
        client: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
        bookings: {
          select: {
            id: true,
            status: true,
            createdAt: true,
            classSession: {
              select: {
                id: true,
                startTime: true,
                classType: {
                  select: {
                    id: true,
                    name: true,
                  },
                },
              },
            },
          },
          orderBy: {
            createdAt: "desc",
          },
          take: 30,
        },
      },
    })

    if (!payment) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 })
    }

    return NextResponse.json({
      role: decoded.role,
      studio: studioSummary,
      payment: {
        id: payment.id,
        amount: toMajorCurrencyAmount(payment.amount, payment.currency),
        currency: payment.currency,
        status: payment.status,
        description: payment.description,
        createdAt: payment.createdAt.toISOString(),
        updatedAt: payment.updatedAt.toISOString(),
        receiptUrl: payment.receiptUrl,
        failureMessage: payment.failureMessage,
        refundedAmount: payment.refundedAmount,
        refundedAt: payment.refundedAt?.toISOString() || null,
        origin: payment.origin,
        collectionMethod: payment.collectionMethod,
        cardPresent: payment.cardPresent,
        mobileTapToPayReference: payment.mobileTapToPayReference,
        provider: payment.provider,
        providerAccountScopeId: payment.providerAccountScopeId,
        providerPaymentSessionId:
          payment.providerPaymentSessionId || payment.stripePaymentIntentId || payment.stripeCheckoutSessionId,
        providerTransactionId: payment.providerTransactionId || payment.stripeChargeId,
        providerCustomerId: payment.providerCustomerId,
        providerPaymentMethodId: payment.providerPaymentMethodId,
        providerRefundId:
          payment.refunds[0]?.providerRefundId || payment.refunds[0]?.stripeRefundId || payment.stripeRefundId,
        stripePaymentIntentId: payment.stripePaymentIntentId,
        stripeChargeId: payment.stripeChargeId,
        stripeRefundId: payment.stripeRefundId,
        stripeCheckoutSessionId: payment.stripeCheckoutSessionId,
        stripeFee: toMajorPaymentAmount(payment.stripeFee, payment.currency),
        processingFee: toMajorPaymentAmount(payment.stripeFee, payment.currency),
        applicationFee: toMajorPaymentAmount(payment.applicationFee, payment.currency),
        netAmount: toMajorPaymentAmount(payment.netAmount, payment.currency),
        client: {
          id: payment.client.id,
          firstName: payment.client.firstName,
          lastName: payment.client.lastName,
          email: payment.client.email,
        },
        bookings: payment.bookings.map((booking) => ({
          id: booking.id,
          status: booking.status,
          createdAt: booking.createdAt.toISOString(),
          classSession: {
            id: booking.classSession.id,
            startTime: booking.classSession.startTime.toISOString(),
            classType: {
              id: booking.classSession.classType.id,
              name: booking.classSession.classType.name,
            },
          },
        })),
      },
    })
  } catch (error) {
    console.error("Mobile payment detail error:", error)
    return NextResponse.json({ error: "Failed to load payment detail" }, { status: 500 })
  }
}
