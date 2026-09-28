import { db } from "@/lib/db"
import {
  formatReceiptDate,
  formatReceiptMoney,
  isReceiptablePayment,
  legacyRefundMinor,
  paymentAmountMinor,
  receiptNumberForPayment,
  receiptPaymentMethodLabel,
} from "@/lib/payment-receipts/receipt-format"
import { resolveStudioTimeZone } from "@/lib/timezone"

// Everything one receipt shows, for any kind of payment: bookings, packs,
// memberships and their renewals, payment links, gifts, shop orders and staff
// charges, whichever card account took the money.

export type PaymentReceiptView = {
  paymentId: string
  receiptNumber: string
  studio: { id: string; name: string; logoUrl: string | null; primaryColor: string | null }
  locationName: string | null
  customer: { firstName: string; lastName: string; email: string | null }
  paidAt: string
  paidAtLabel: string
  description: string
  details: string[]
  amountMinor: number
  currency: string
  amountLabel: string
  methodLabel: string
  refunds: Array<{ amountLabel: string; dateLabel: string }>
  refundedMinor: number
  netLabel: string | null
  state: "paid" | "partly_refunded" | "refunded"
}

export async function loadPaymentReceiptView(paymentId: string): Promise<PaymentReceiptView | null> {
  const payment = await db.payment.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      amount: true,
      amountMinor: true,
      currency: true,
      status: true,
      description: true,
      origin: true,
      collectionMethod: true,
      createdAt: true,
      settledAt: true,
      refundedAmount: true,
      refundedAt: true,
      studio: { select: { id: true, name: true, logoUrl: true, primaryColor: true, timezone: true, country: true } },
      client: { select: { firstName: true, lastName: true, email: true } },
      providerLocation: { select: { name: true } },
      providerPaymentMethodRef: { select: { type: true, brand: true, last4: true } },
      refunds: {
        where: { status: "SUCCEEDED" },
        orderBy: { completedAt: "asc" },
        select: { amountMinor: true, currency: true, completedAt: true, requestedAt: true },
      },
      bookings: {
        orderBy: { classSession: { startTime: "asc" } },
        take: 10,
        select: {
          classSession: {
            select: { startTime: true, classType: { select: { name: true } }, location: { select: { name: true } } },
          },
        },
      },
      membershipBillingAttempt: { select: { billingPeriodStart: true, billingPeriodEnd: true } },
      membershipArrangement: {
        select: {
          action: true,
          startsAt: true,
          intervalEndsAt: true,
          membershipAmountMinor: true,
          historicAmountMinor: true,
          historicReason: true,
          location: { select: { name: true } },
        },
      },
      creditGrants: { take: 5, select: { totalCredits: true, title: true } },
    },
  })
  if (!payment || !isReceiptablePayment(payment)) return null

  const timeZone = resolveStudioTimeZone({ studioTimeZone: payment.studio.timezone, country: payment.studio.country })
  const paidAt = payment.settledAt || payment.createdAt
  const amountMinor = paymentAmountMinor(payment)
  const details: string[] = []

  for (const booking of payment.bookings) {
    const session = booking.classSession
    details.push(`${session.classType.name}, ${formatReceiptDate(session.startTime, timeZone, true)}`)
  }
  const link = payment.membershipArrangement
  const restartsMembership = Boolean(link && link.action !== "COLLECT_HISTORIC_ONLY")
  const period = payment.membershipBillingAttempt?.billingPeriodEnd
    ? { start: payment.membershipBillingAttempt.billingPeriodStart, end: payment.membershipBillingAttempt.billingPeriodEnd }
    : link && restartsMembership
      ? { start: link.startsAt, end: link.intervalEndsAt }
      : null
  if (period) {
    details.push(`Membership period ${formatReceiptDate(period.start, timeZone)} to ${formatReceiptDate(period.end, timeZone)}`)
  }
  // A payment link can collect an earlier balance, on its own or with a restart.
  if (link && link.historicAmountMinor > 0) {
    if (restartsMembership && link.membershipAmountMinor > 0) {
      details.push(`Membership ${formatReceiptMoney(link.membershipAmountMinor, payment.currency)}`)
    }
    details.push(
      `Earlier membership balance ${formatReceiptMoney(link.historicAmountMinor, payment.currency)}${link.historicReason ? `: ${link.historicReason}` : ""}`
    )
  }
  const grantedCredits = payment.creditGrants.reduce((sum, grant) => sum + Math.max(0, grant.totalCredits || 0), 0)
  if (grantedCredits > 0 && payment.bookings.length === 0) {
    details.push(`${grantedCredits} class credit${grantedCredits === 1 ? "" : "s"}`)
  }

  const refunds = payment.refunds.map((refund) => ({
    amountMinor: Math.min(amountMinor, Math.max(0, refund.amountMinor)),
    dateLabel: formatReceiptDate(refund.completedAt || refund.requestedAt, timeZone),
  }))
  // Older rows record a refund only on the payment itself.
  if (refunds.length === 0) {
    const legacyMinor = legacyRefundMinor({
      refundedAmount: payment.refundedAmount,
      currency: payment.currency,
      amountMinor,
      description: payment.description,
    })
    // A payment marked refunded with no amount recorded was refunded in full.
    const refundedMinorForRow = legacyMinor > 0 ? legacyMinor : payment.status === "REFUNDED" ? amountMinor : 0
    if (refundedMinorForRow > 0) {
      refunds.push({
        amountMinor: refundedMinorForRow,
        dateLabel: payment.refundedAt ? formatReceiptDate(payment.refundedAt, timeZone) : "",
      })
    }
  }
  const refundedMinor = Math.min(
    amountMinor,
    refunds.reduce((sum, refund) => sum + Math.max(0, refund.amountMinor), 0)
  )
  const state =
    payment.status === "REFUNDED" || refundedMinor >= amountMinor
      ? ("refunded" as const)
      : refundedMinor > 0
        ? ("partly_refunded" as const)
        : ("paid" as const)

  return {
    paymentId: payment.id,
    receiptNumber: receiptNumberForPayment(payment.id),
    studio: {
      id: payment.studio.id,
      name: payment.studio.name,
      logoUrl: payment.studio.logoUrl,
      primaryColor: payment.studio.primaryColor,
    },
    locationName:
      payment.providerLocation?.name ||
      payment.membershipArrangement?.location.name ||
      payment.bookings[0]?.classSession.location.name ||
      null,
    customer: {
      firstName: payment.client.firstName,
      lastName: payment.client.lastName,
      email: payment.client.email,
    },
    paidAt: paidAt.toISOString(),
    paidAtLabel: formatReceiptDate(paidAt, timeZone, true),
    description: payment.description?.trim() || "Studio payment",
    details,
    amountMinor,
    currency: payment.currency,
    amountLabel: formatReceiptMoney(amountMinor, payment.currency),
    methodLabel: receiptPaymentMethodLabel({
      collectionMethod: payment.collectionMethod,
      methodType: payment.providerPaymentMethodRef?.type,
      cardBrand: payment.providerPaymentMethodRef?.brand,
      cardLast4: payment.providerPaymentMethodRef?.last4,
    }),
    refunds: refunds.map((refund) => ({
      amountLabel: formatReceiptMoney(refund.amountMinor, payment.currency),
      dateLabel: refund.dateLabel,
    })),
    refundedMinor,
    netLabel: refundedMinor > 0 ? formatReceiptMoney(Math.max(0, amountMinor - refundedMinor), payment.currency) : null,
    state,
  }
}
