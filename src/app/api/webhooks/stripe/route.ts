import { NextRequest, NextResponse } from "next/server"
import { headers } from "next/headers"
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { normalizeCurrencyCode, toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { getBackupStripe, getStripe } from "@/lib/stripe"
import {
  getBackupStripeConfiguration,
  getStripeRequestOptions,
  getStripeRuntime,
  STRIPE_PROCESSOR_BACKUP,
  STRIPE_PROCESSOR_PRIMARY,
  type StripeProcessor,
  type StripeRuntime,
} from "@/lib/stripe-payment-processor"
import { sendBookingConfirmationEmail } from "@/lib/email"
import { lockClassSession } from "@/lib/db-locks"
import { restoreVariantStock, type StockReservation } from "@/lib/store/inventory-reservations"
import { trackSocialLinkConversion } from "@/lib/social-tracking"
import {
  executeReservedPaymentRefund,
  PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
  reconcileStripeChargeRefunded,
  reconcileStripeRefundEvent,
  PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION,
  reservePaymentRefundAttempt,
} from "@/lib/payment-refund-service"
import { finalizeSucceededBookingCancellationRefund } from "@/lib/refunded-booking-cancellation"
import {
  resyncMembershipExpiringAutomationJobsForClient,
  scheduleAutomationJobsForBookingCreated,
} from "@/lib/automation-jobs"
import Stripe from "stripe"
import { findBookingCashAllocationMinor } from "@/lib/booking-cash-allocation"

// Disable body parsing, we need the raw body for webhook verification
export const runtime = "nodejs"

type StripeWebhookContext = {
  processor: StripeProcessor
  accountScopeId: string | null
  runtime: StripeRuntime
}

function webhookAccountScopeMatches(
  context: StripeWebhookContext,
  persistedAccountScopeId: string | null | undefined
) {
  if (!persistedAccountScopeId) {
    return context.processor === STRIPE_PROCESSOR_PRIMARY
  }

  return Boolean(
    context.accountScopeId && persistedAccountScopeId === context.accountScopeId
  )
}

function guardWebhookAccountScope(
  context: StripeWebhookContext,
  persistedAccountScopeId: string | null | undefined,
  resourceType: string,
  resourceId: string
) {
  const matches = webhookAccountScopeMatches(context, persistedAccountScopeId)
  if (!matches) {
    console.error("[WEBHOOK] Stripe account scope mismatch", {
      resourceType,
      resourceId,
      processor: context.processor,
      persistedAccountScopeId: persistedAccountScopeId || null,
      verifiedAccountScopeId: context.accountScopeId,
    })
  }
  return matches
}

function filterWebhookAccountScopedRecords<
  T extends { id: string; stripeConnectedAccountId: string | null }
>(context: StripeWebhookContext, records: T[], resourceType: string) {
  return records.filter((record) =>
    guardWebhookAccountScope(
      context,
      record.stripeConnectedAccountId,
      resourceType,
      record.id
    )
  )
}

function normalizeSeatQuantity(value: unknown) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 1
  return Math.min(10, Math.max(1, Math.trunc(parsed)))
}

const COMMITTED_REFUND_STATUSES = [
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
] as const

function bookingConfirmationRollbackOperationKey(paymentId: string) {
  return `booking-confirm:${paymentId}:rollback:v1`
}

function stripeObjectId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id || null
}

function assertExactSucceededPaymentIntentForPayment(
  paymentIntent: Stripe.PaymentIntent,
  payment: {
    amount: number
    currency: string
    stripePaymentIntentId: string | null
    stripeChargeId: string | null
  }
) {
  if (paymentIntent.status !== "succeeded") {
    throw new Error("Stripe PaymentIntent is not succeeded")
  }
  if (
    !Number.isSafeInteger(payment.amount) ||
    payment.amount <= 0 ||
    paymentIntent.amount !== payment.amount ||
    paymentIntent.amount_received !== payment.amount
  ) {
    throw new Error("Stripe PaymentIntent amount does not match the Payment record")
  }
  if (
    normalizeCurrencyCode(paymentIntent.currency) !==
    normalizeCurrencyCode(payment.currency)
  ) {
    throw new Error("Stripe PaymentIntent currency does not match the Payment record")
  }
  if (
    payment.stripePaymentIntentId &&
    payment.stripePaymentIntentId !== paymentIntent.id
  ) {
    throw new Error("Stripe PaymentIntent identity does not match the Payment record")
  }

  const chargeId = stripeObjectId(paymentIntent.latest_charge)
  if (!chargeId) {
    throw new Error("Succeeded Stripe PaymentIntent has no latest charge")
  }
  if (payment.stripeChargeId && payment.stripeChargeId !== chargeId) {
    throw new Error("Stripe charge identity does not match the Payment record")
  }

  return { chargeId }
}

async function executeBookingConfirmationRollback(attemptId: string, source: string) {
  const result = await executeReservedPaymentRefund(attemptId)
  console.log("[WEBHOOK] Booking recovery rollback reconciled", {
    source,
    paymentRefundId: result.attempt.id,
    stripeRefundId: result.attempt.stripeRefundId,
    status: result.attempt.status,
    paymentId: result.paymentId,
  })
}

export async function POST(request: NextRequest) {
  const body = await request.text()
  const headersList = await headers()
  const signature = headersList.get("stripe-signature")

  if (!signature) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 })
  }

  const backup = getBackupStripeConfiguration()
  const candidates: Array<{
    processor: StripeProcessor
    secret: string
    stripe: Stripe
    expectedLivemode: boolean
  }> = []

  if (process.env.STRIPE_WEBHOOK_SECRET) {
    try {
      candidates.push({
        processor: STRIPE_PROCESSOR_PRIMARY,
        secret: process.env.STRIPE_WEBHOOK_SECRET,
        stripe: getStripe(),
        expectedLivemode: String(process.env.STRIPE_SECRET_KEY || "").startsWith("sk_live_"),
      })
    } catch (error) {
      console.error("Primary Stripe webhook verifier is unavailable:", error)
    }
  }

  if (backup.webhookReady) {
    try {
      candidates.push({
        processor: STRIPE_PROCESSOR_BACKUP,
        secret: backup.webhookSecret,
        stripe: getBackupStripe(),
        expectedLivemode: backup.secretKey.startsWith("sk_live_"),
      })
    } catch (error) {
      console.error("Backup Stripe webhook verifier is unavailable:", error)
    }
  }

  if (candidates.length === 0) {
    console.error("No Stripe webhook secret is configured")
    return NextResponse.json({ error: "Webhook secret not configured" }, { status: 500 })
  }

  let verified: { event: Stripe.Event; processor: StripeProcessor } | null = null
  let signatureValidButModeMismatched = false
  for (const candidate of candidates) {
    try {
      const event = candidate.stripe.webhooks.constructEvent(body, signature, candidate.secret)
      if (event.livemode !== candidate.expectedLivemode) {
        signatureValidButModeMismatched = true
        console.error("Webhook event livemode does not match the configured Stripe secret key", {
          processor: candidate.processor,
          eventLivemode: event.livemode,
          expectedLivemode: candidate.expectedLivemode,
        })
        continue
      }
      verified = {
        event,
        processor: candidate.processor,
      }
      break
    } catch {
      // Try the next independently configured Stripe endpoint secret.
    }
  }

  if (!verified) {
    if (signatureValidButModeMismatched) {
      return NextResponse.json({ error: "Webhook event mode mismatch" }, { status: 400 })
    }
    console.error("Webhook signature verification failed for all configured Stripe processors")
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 })
  }

  const event = verified.event
  const accountScopeId =
    verified.processor === STRIPE_PROCESSOR_BACKUP
      ? backup.accountId
      : event.account || null
  const webhookContext: StripeWebhookContext = {
    processor: verified.processor,
    accountScopeId,
    runtime: getStripeRuntime(verified.processor, accountScopeId),
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session
        await handleCheckoutComplete(session, webhookContext)
        break
      }

      case "checkout.session.expired": {
        const session = event.data.object as Stripe.Checkout.Session
        await handleCheckoutExpired(session, webhookContext)
        break
      }

      case "payment_intent.succeeded": {
        const paymentIntent = event.data.object as Stripe.PaymentIntent
        await handlePaymentSucceeded(paymentIntent, webhookContext)
        break
      }

      case "payment_intent.payment_failed": {
        const paymentIntent = event.data.object as Stripe.PaymentIntent
        await handlePaymentFailed(paymentIntent, webhookContext)
        break
      }

      case "refund.created":
      case "refund.updated":
      case "refund.failed": {
        const refund = event.data.object as Stripe.Refund
        await handleRefundLifecycle(refund, event, webhookContext)
        break
      }

      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge
        await handleChargeRefunded(charge, event, webhookContext)
        break
      }

      case "account.updated": {
        const account = event.data.object as Stripe.Account
        await handleAccountUpdate(account, webhookContext)
        break
      }

      case "customer.subscription.updated": {
        const subscription = event.data.object as Stripe.Subscription
        await handleSubscriptionUpdated(subscription, webhookContext)
        break
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription
        await handleSubscriptionDeleted(subscription, webhookContext)
        break
      }

      case "invoice.payment_succeeded": {
        const invoice = event.data.object as Stripe.Invoice
        await handleInvoicePaymentSucceeded(invoice, webhookContext)
        break
      }

      case "invoice.payment_failed": {
        const invoice = event.data.object as Stripe.Invoice
        await handleInvoicePaymentFailed(invoice, webhookContext)
        break
      }

      default:
        console.log(`Unhandled event type: ${event.type}`)
    }

    return NextResponse.json({ received: true })
  } catch (error) {
    console.error("Error handling webhook:", error)
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 })
  }
}

async function handleCheckoutComplete(session: Stripe.Checkout.Session, context: StripeWebhookContext) {
  if (session.metadata?.source === "public_store_checkout") {
    await handleStoreCheckoutComplete(session, context)
    return
  }

  const { clientId, studioId, classSessionId, trackingCode } = session.metadata || {}

  if (!clientId || !studioId || !classSessionId) {
    console.error("Missing metadata in checkout session")
    return
  }

  const payment = await db.payment.findFirst({
    where: { stripeCheckoutSessionId: session.id, stripeProcessor: context.processor },
  })

  if (!payment) return
  if (!guardWebhookAccountScope(
    context,
    payment.stripeConnectedAccountId,
    "Payment",
    payment.id
  )) {
    return
  }

  const paymentIntentId = stripeObjectId(session.payment_intent)
  if (!paymentIntentId || session.payment_status !== "paid") {
    throw new Error("Completed Stripe Checkout session is not an exact paid PaymentIntent")
  }
  const paymentIntent = await context.runtime.stripe.paymentIntents.retrieve(
    paymentIntentId,
    { expand: ["latest_charge"] },
    getStripeRequestOptions(context.runtime)
  )
  const { chargeId } = assertExactSucceededPaymentIntentForPayment(paymentIntent, payment)
  if (
    session.amount_total !== payment.amount ||
    normalizeCurrencyCode(session.currency) !== normalizeCurrencyCode(payment.currency)
  ) {
    throw new Error("Stripe Checkout amount or currency does not match the Payment record")
  }
  if (
    payment.studioId !== studioId ||
    payment.clientId !== clientId ||
    paymentIntent.metadata?.studioId !== studioId ||
    paymentIntent.metadata?.clientId !== clientId ||
    paymentIntent.metadata?.classSessionId !== classSessionId
  ) {
    throw new Error("Stripe Checkout booking metadata does not match its Payment record")
  }

  const sessionCurrency = normalizeCurrencyCode(session.currency)
  const sessionAmount = toMajorCurrencyAmount(session.amount_total, sessionCurrency)
  const latestCharge =
    typeof paymentIntent.latest_charge === "object" && paymentIntent.latest_charge
      ? paymentIntent.latest_charge
      : null

  const result = await db.$transaction(async (tx) => {
    await lockClassSession(tx, classSessionId)
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
    )

    const [
      currentPayment,
      paymentBookings,
      committedRefund,
      existingRollbackAttempt,
    ] = await Promise.all([
      tx.payment.findUnique({ where: { id: payment.id } }),
      tx.booking.findMany({
        where: { paymentId: payment.id },
        select: { id: true, status: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      tx.paymentRefund.findFirst({
        where: {
          paymentId: payment.id,
          status: { in: [...COMMITTED_REFUND_STATUSES] },
        },
        select: { id: true, source: true, status: true },
        orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
      }),
      tx.paymentRefund.findFirst({
        where: {
          paymentId: payment.id,
          source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
        },
        orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
      }),
    ])
    if (!currentPayment) throw new Error("Checkout Payment disappeared during recovery")
    if (
      currentPayment.stripeProcessor !== context.processor ||
      !webhookAccountScopeMatches(context, currentPayment.stripeConnectedAccountId) ||
      currentPayment.studioId !== studioId ||
      currentPayment.clientId !== clientId
    ) {
      throw new Error("Checkout Payment identity changed during recovery")
    }
    assertExactSucceededPaymentIntentForPayment(paymentIntent, currentPayment)
    if (
      session.amount_total !== currentPayment.amount ||
      normalizeCurrencyCode(session.currency) !==
        normalizeCurrencyCode(currentPayment.currency)
    ) {
      throw new Error("Checkout provider amount changed during recovery")
    }

    const fulfilledBooking = paymentBookings.find(
      (booking) =>
        booking.status === "CONFIRMED" || booking.status === "COMPLETED"
    )
    const stopPendingPaymentBookings = async (reason: string) => {
      await tx.booking.updateMany({
        where: {
          id: { in: paymentBookings.map((booking) => booking.id) },
          status: "PENDING",
        },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason: reason,
        },
      })
    }
    if (
      currentPayment.status === "REFUNDED" ||
      currentPayment.status === "PARTIALLY_REFUNDED"
    ) {
      if (!fulfilledBooking) {
        await stopPendingPaymentBookings(
          "Checkout booking stopped because its payment is refunded"
        )
      }
      return { kind: "REFUND_COMMITTED" as const }
    }
    if (committedRefund) {
      if (!fulfilledBooking) {
        await stopPendingPaymentBookings(
          "Checkout booking stopped because a refund is committed"
        )
      }
      if (
        committedRefund.source ===
          PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK &&
        !fulfilledBooking
      ) {
        return {
          kind: "ROLLBACK_COMMITTED" as const,
          refundAttemptId: committedRefund.id,
        }
      }
      return { kind: "REFUND_COMMITTED" as const }
    }

    await tx.payment.update({
      where: { id: currentPayment.id },
      data: {
        status: "SUCCEEDED",
        stripePaymentIntentId: paymentIntent.id,
        stripeChargeId: chargeId,
        stripeConnectedAccountId:
          currentPayment.stripeConnectedAccountId || context.accountScopeId,
        stripeProcessor: context.processor,
        netAmount: paymentIntent.amount_received,
        receiptUrl: latestCharge?.receipt_url || currentPayment.receiptUrl,
      },
    })

    const reserveRollback = async (reason: string) => {
      const reservation = await reservePaymentRefundAttempt(tx, {
        paymentId: currentPayment.id,
        amountMinor: existingRollbackAttempt?.amountMinor ?? currentPayment.amount,
        operationKey:
          existingRollbackAttempt?.operationKey ||
          bookingConfirmationRollbackOperationKey(currentPayment.id),
        source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
        reason: existingRollbackAttempt ? existingRollbackAttempt.reason : reason,
      })
      return {
        kind: "ROLLBACK_RESERVED" as const,
        refundAttemptId: reservation.attempt.id,
      }
    }

    if (fulfilledBooking) return { kind: "PAYMENT_REPLAY" as const }
    if (paymentBookings.length > 0) {
      await stopPendingPaymentBookings(
        "Checkout completed after its pending booking was stopped"
      )
      return reserveRollback("BOOKING_CANCELLED_BEFORE_CHECKOUT_RECOVERY")
    }

    const classSession = await tx.classSession.findFirst({
      where: { id: classSessionId, studioId },
      include: {
        classType: true,
        teacher: { include: { user: true } },
        location: true,
      },
    })
    if (!classSession) return reserveRollback("NOT_FOUND")
    if (classSession.startTime < new Date()) return reserveRollback("STARTED")

    const existingBooking = await tx.booking.findFirst({
      where: {
        clientId,
        classSessionId,
        status: { in: ["CONFIRMED", "PENDING"] },
      },
      select: { id: true },
    })
    if (existingBooking) return reserveRollback("DUPLICATE")

    const activeBookingsCount = await tx.booking.count({
      where: {
        classSessionId,
        status: { in: ["CONFIRMED", "PENDING"] },
      },
    })
    if (activeBookingsCount >= classSession.capacity) return reserveRollback("FULL")

    const booking = await tx.booking.create({
      data: {
        status: "CONFIRMED",
        paidAmount: sessionAmount,
        cashPaidAmountMinor: currentPayment.amount,
        studioId,
        clientId,
        classSessionId,
        paymentId: currentPayment.id,
      },
      include: {
        client: true,
        classSession: {
          include: {
            classType: true,
            teacher: { include: { user: true } },
            location: true,
          },
        },
      },
    })

    return { kind: "BOOKED" as const, booking }
  })

  if (result.kind === "ROLLBACK_RESERVED" || result.kind === "ROLLBACK_COMMITTED") {
    await executeBookingConfirmationRollback(result.refundAttemptId, "checkout.session.completed")
    return
  }
  if (result.kind !== "BOOKED") {
    console.log("[WEBHOOK] checkout.session.completed booking skipped:", result.kind)
    return
  }

  if (trackingCode) {
    void trackSocialLinkConversion({
      studioId,
      trackingCode,
      bookingId: result.booking.id,
      revenue: sessionAmount,
      fingerprint: result.booking.id
    }).catch((trackingError) => {
      console.error("[WEBHOOK] Failed to track social conversion:", trackingError)
    })
  }

  const studioRecord = await db.studio.findUnique({
    where: { id: studioId },
    select: { name: true, subdomain: true },
  })
  const baseUrl = (process.env.NEXTAUTH_URL || "https://thecurrent.app").replace(/\/$/, "")
  const manageBookingUrl = studioRecord?.subdomain
    ? `${baseUrl}/${studioRecord.subdomain}/account`
    : `${baseUrl}/account`

  try {
    await sendBookingConfirmationEmail({
      studioId,
      studioName: studioRecord?.name || "Studio",
      clientEmail: result.booking.client.email,
      clientName: result.booking.client.firstName,
      booking: {
        bookingId: result.booking.id,
        className: result.booking.classSession.classType.name,
        teacherName: `${result.booking.classSession.teacher.user.firstName} ${result.booking.classSession.teacher.user.lastName}`,
        locationName: result.booking.classSession.location.name,
        locationAddress: result.booking.classSession.location.address || undefined,
        startTime: result.booking.classSession.startTime,
        endTime: result.booking.classSession.endTime,
        timeZone: result.booking.classSession.timezone || result.booking.classSession.location.timezone || undefined,
        amount: sessionAmount,
        status: result.booking.status,
      },
      manageBookingUrl,
    })
  } catch (e) {
    console.error("Failed to send booking confirmation email:", e)
  }

  void scheduleAutomationJobsForBookingCreated(result.booking.id).catch((automationError) => {
    console.error("[WEBHOOK] Failed to schedule automation jobs:", automationError)
  })
}

async function buildMerchOrderStockReservations(orderId: string): Promise<StockReservation[]> {
  const order = await db.merchOrder.findUnique({
    where: { id: orderId },
    select: {
      items: {
        select: {
          quantity: true,
          variantId: true,
          variantName: true,
          variant: {
            select: {
              productId: true,
            },
          },
          studioProduct: {
            select: {
              productId: true,
            },
          },
        },
      },
    },
  })

  if (!order) return []

  return order.items
    .filter((item) => item.variantId)
    .map((item) => ({
      variantId: item.variantId as string,
      productId: item.variant?.productId || item.studioProduct.productId,
      variantName: item.variantName || "selected option",
      quantity: item.quantity,
      availableQuantity: item.quantity,
    }))
}

async function restoreMerchOrderStock(orderId: string) {
  const reservations = await buildMerchOrderStockReservations(orderId)
  if (reservations.length === 0) return
  await restoreVariantStock(db, reservations)
}

async function handleStoreCheckoutComplete(session: Stripe.Checkout.Session, context: StripeWebhookContext) {
  const { orderId, paymentId } = session.metadata || {}

  if (!orderId || !paymentId) {
    console.error("Missing store metadata in checkout session")
    return
  }

  const paymentIntentId =
    typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id || null
  let receiptUrl: string | null = null

  if (paymentIntentId) {
    try {
      const paymentIntent = await context.runtime.stripe.paymentIntents.retrieve(
        paymentIntentId,
        { expand: ["latest_charge"] },
        getStripeRequestOptions(context.runtime)
      )
      const latestCharge =
        typeof paymentIntent.latest_charge === "object" && paymentIntent.latest_charge
          ? paymentIntent.latest_charge
          : null
      receiptUrl = latestCharge?.receipt_url || null
    } catch (error) {
      console.error("[WEBHOOK] Failed to retrieve store checkout payment intent:", error)
    }
  }

  await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
    )
    const order = await tx.merchOrder.findUnique({
      where: { id: orderId },
      select: { id: true, paymentStatus: true, paymentId: true },
    })
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      select: {
        status: true,
        stripeProcessor: true,
        stripeConnectedAccountId: true,
      },
    })
    const committedRefund = await tx.paymentRefund.findFirst({
      where: {
        paymentId,
        status: { in: [...COMMITTED_REFUND_STATUSES] },
      },
      select: { id: true },
    })

    if (
      !order ||
      order.paymentId !== paymentId ||
      !payment ||
      payment.stripeProcessor !== context.processor ||
      !guardWebhookAccountScope(
        context,
        payment.stripeConnectedAccountId,
        "Payment",
        paymentId
      )
    ) {
      console.error("[WEBHOOK] Store checkout order/payment/processor mismatch", {
        orderId,
        paymentId,
        webhookProcessor: context.processor,
        paymentProcessor: payment?.stripeProcessor,
      })
      return
    }
    if (
      committedRefund ||
      order.paymentStatus === "refunded" ||
      payment.status === "REFUNDED" ||
      payment.status === "PARTIALLY_REFUNDED"
    ) {
      return
    }

    await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: "SUCCEEDED",
        stripePaymentIntentId: paymentIntentId,
        stripeCheckoutSessionId: session.id,
        stripeConnectedAccountId: context.accountScopeId,
        stripeProcessor: context.processor,
        netAmount: session.amount_total || undefined,
        receiptUrl,
      },
    })

    if (order.paymentStatus !== "paid") {
      await tx.merchOrder.update({
        where: { id: orderId },
        data: {
          paymentStatus: "paid",
          paymentMethod: "ONLINE",
          stripePaymentId: paymentIntentId,
          paidAt: new Date(),
          status: "PROCESSING",
        },
      })
    }
  })
}

async function handleCheckoutExpired(session: Stripe.Checkout.Session, context: StripeWebhookContext) {
  if (session.metadata?.source !== "public_store_checkout") return
  const { orderId, paymentId } = session.metadata || {}

  if (!orderId || !paymentId) {
    console.error("Missing store metadata in expired checkout session")
    return
  }

  const order = await db.merchOrder.findUnique({
    where: { id: orderId },
    select: { id: true, paymentId: true, paymentStatus: true, status: true },
  })
  const payment = await db.payment.findUnique({
    where: { id: paymentId },
    select: {
      status: true,
      stripeProcessor: true,
      stripeConnectedAccountId: true,
    },
  })

  if (
    !order ||
    order.paymentId !== paymentId ||
    (order.paymentStatus === "paid" || order.paymentStatus === "refunded") ||
    !payment ||
    payment.status === "SUCCEEDED" ||
    payment.status === "REFUNDED" ||
    payment.status === "PARTIALLY_REFUNDED" ||
    payment.stripeProcessor !== context.processor ||
    !guardWebhookAccountScope(
      context,
      payment.stripeConnectedAccountId,
      "Payment",
      paymentId
    )
  ) {
    return
  }

  if (order.paymentStatus !== "failed" && order.status !== "CANCELLED") {
    await restoreMerchOrderStock(orderId)
  }

  await db.payment.update({
    where: { id: paymentId },
    data: {
      status: "FAILED",
      stripeCheckoutSessionId: session.id,
      stripeConnectedAccountId: context.accountScopeId,
      stripeProcessor: context.processor,
      failureMessage: "Stripe checkout session expired before payment was completed; inventory restored.",
    },
  })

  await db.merchOrder.update({
    where: { id: orderId },
    data: {
      paymentStatus: "failed",
      status: "CANCELLED",
      notes: "Stripe checkout session expired before payment was completed; inventory restored.",
    },
  })
}

async function handlePaymentSucceeded(paymentIntent: Stripe.PaymentIntent, context: StripeWebhookContext) {
  const payment = await db.payment.findFirst({
    where: { stripePaymentIntentId: paymentIntent.id, stripeProcessor: context.processor },
  })

  if (!payment) return
  if (!guardWebhookAccountScope(
    context,
    payment.stripeConnectedAccountId,
    "Payment",
    payment.id
  )) {
    return
  }
  assertExactSucceededPaymentIntentForPayment(paymentIntent, payment)

  const { clientId, studioId, classSessionId } = paymentIntent.metadata || {}
  const isBookingRecovery =
    payment.origin === "BOOKING" &&
    Boolean(clientId && studioId && classSessionId) &&
    paymentIntent.metadata?.source !== "public_store_checkout"

  if (isBookingRecovery && clientId && studioId && classSessionId) {
    await recoverSucceededBookingPaymentIntent(paymentIntent, payment, context, {
      clientId,
      studioId,
      classSessionId,
    })
    return
  }

  // Non-class PaymentIntents have no ClassSession lock to take. They still
  // serialize on Payment and fail closed around every committed refund before
  // applying provider success fields.
  await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
    )
    const [currentPayment, committedRefund] = await Promise.all([
      tx.payment.findUnique({ where: { id: payment.id } }),
      tx.paymentRefund.findFirst({
        where: {
          paymentId: payment.id,
          status: { in: [...COMMITTED_REFUND_STATUSES] },
        },
        select: { id: true },
      }),
    ])
    if (!currentPayment) throw new Error("Payment disappeared during webhook success")
    if (
      currentPayment.stripeProcessor !== context.processor ||
      !webhookAccountScopeMatches(context, currentPayment.stripeConnectedAccountId)
    ) {
      throw new Error("Payment provider scope changed during webhook success")
    }
    const { chargeId } = assertExactSucceededPaymentIntentForPayment(
      paymentIntent,
      currentPayment
    )
    if (
      committedRefund ||
      currentPayment.status === "REFUNDED" ||
      currentPayment.status === "PARTIALLY_REFUNDED"
    ) {
      return
    }
    const latestCharge =
      typeof paymentIntent.latest_charge === "object" && paymentIntent.latest_charge
        ? paymentIntent.latest_charge
        : null
    await tx.payment.update({
      where: { id: currentPayment.id },
      data: {
        status: "SUCCEEDED",
        stripePaymentIntentId: paymentIntent.id,
        stripeChargeId: chargeId,
        netAmount: paymentIntent.amount_received,
        receiptUrl: latestCharge?.receipt_url || currentPayment.receiptUrl,
        stripeConnectedAccountId:
          currentPayment.stripeConnectedAccountId || context.accountScopeId,
        stripeProcessor: context.processor,
      },
    })
  })
}

async function recoverSucceededBookingPaymentIntent(
  paymentIntent: Stripe.PaymentIntent,
  payment: NonNullable<Awaited<ReturnType<typeof db.payment.findFirst>>>,
  context: StripeWebhookContext,
  identity: { clientId: string; studioId: string; classSessionId: string }
) {
  const { clientId, studioId, classSessionId } = identity
  if (payment.clientId !== clientId || payment.studioId !== studioId) {
    throw new Error("Booking recovery metadata does not match the Payment record")
  }
  const bookingType = paymentIntent.metadata?.bookingType || "single"
  const seatQuantity = normalizeSeatQuantity(paymentIntent.metadata?.quantity)
  const rawClassSessionIds = paymentIntent.metadata?.classSessionIds
  let isSingleSessionRecovery = true
  if (rawClassSessionIds) {
    try {
      const parsed = JSON.parse(rawClassSessionIds)
      isSingleSessionRecovery =
        Array.isArray(parsed) &&
        parsed.length === 1 &&
        String(parsed[0]) === classSessionId
    } catch {
      isSingleSessionRecovery = false
    }
  }
  const metadataTotalBookedSeats = Number.parseInt(
    paymentIntent.metadata?.totalBookedSeats || "",
    10
  )
  const seatMetadataMatches =
    !Number.isFinite(metadataTotalBookedSeats) ||
    metadataTotalBookedSeats === seatQuantity
  const paymentAmount = toMajorCurrencyAmount(payment.amount, payment.currency)
  const unitBookingAmount = paymentAmount / seatQuantity
  const latestCharge =
    typeof paymentIntent.latest_charge === "object" && paymentIntent.latest_charge
      ? paymentIntent.latest_charge
      : null

  const result = await db.$transaction(async (tx) => {
    await lockClassSession(tx, classSessionId)
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
    )

    const [
      currentPayment,
      paymentBookings,
      committedRefund,
      existingRollbackAttempt,
    ] = await Promise.all([
      tx.payment.findUnique({ where: { id: payment.id } }),
      tx.booking.findMany({
        where: { paymentId: payment.id },
        select: { id: true, status: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      tx.paymentRefund.findFirst({
        where: {
          paymentId: payment.id,
          status: { in: [...COMMITTED_REFUND_STATUSES] },
        },
        select: { id: true, source: true, status: true },
        orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
      }),
      tx.paymentRefund.findFirst({
        where: {
          paymentId: payment.id,
          source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
        },
        orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
      }),
    ])
    if (!currentPayment) throw new Error("Booking Payment disappeared during recovery")
    if (
      currentPayment.stripeProcessor !== context.processor ||
      !webhookAccountScopeMatches(context, currentPayment.stripeConnectedAccountId) ||
      currentPayment.studioId !== studioId ||
      currentPayment.clientId !== clientId
    ) {
      throw new Error("Booking Payment identity changed during webhook recovery")
    }
    const { chargeId } = assertExactSucceededPaymentIntentForPayment(
      paymentIntent,
      currentPayment
    )

    const fulfilledBooking = paymentBookings.find(
      (booking) =>
        booking.status === "CONFIRMED" || booking.status === "COMPLETED"
    )
    const stopPendingPaymentBookings = async (reason: string) => {
      await tx.booking.updateMany({
        where: {
          id: { in: paymentBookings.map((booking) => booking.id) },
          status: "PENDING",
        },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason: reason,
        },
      })
    }
    if (
      currentPayment.status === "REFUNDED" ||
      currentPayment.status === "PARTIALLY_REFUNDED"
    ) {
      if (!fulfilledBooking) {
        await stopPendingPaymentBookings(
          "PaymentIntent booking stopped because its payment is refunded"
        )
      }
      return { kind: "REFUND_COMMITTED" as const }
    }
    if (committedRefund) {
      if (!fulfilledBooking) {
        await stopPendingPaymentBookings(
          "PaymentIntent booking stopped because a refund is committed"
        )
      }
      if (
        committedRefund.source ===
          PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK &&
        !fulfilledBooking
      ) {
        return {
          kind: "ROLLBACK_COMMITTED" as const,
          refundAttemptId: committedRefund.id,
        }
      }
      return { kind: "REFUND_COMMITTED" as const }
    }

    await tx.payment.update({
      where: { id: currentPayment.id },
      data: {
        status: "SUCCEEDED",
        stripePaymentIntentId: paymentIntent.id,
        stripeChargeId: chargeId,
        netAmount: paymentIntent.amount_received,
        receiptUrl: latestCharge?.receipt_url || currentPayment.receiptUrl,
        stripeConnectedAccountId:
          currentPayment.stripeConnectedAccountId || context.accountScopeId,
        stripeProcessor: context.processor,
      },
    })

    const reserveRollback = async (reason: string) => {
      const reservation = await reservePaymentRefundAttempt(tx, {
        paymentId: currentPayment.id,
        amountMinor: existingRollbackAttempt?.amountMinor ?? currentPayment.amount,
        operationKey:
          existingRollbackAttempt?.operationKey ||
          bookingConfirmationRollbackOperationKey(currentPayment.id),
        source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
        reason: existingRollbackAttempt ? existingRollbackAttempt.reason : reason,
      })
      return {
        kind: "ROLLBACK_RESERVED" as const,
        refundAttemptId: reservation.attempt.id,
      }
    }

    if (fulfilledBooking) return { kind: "PAYMENT_REPLAY" as const }
    if (paymentBookings.length > 0) {
      await stopPendingPaymentBookings(
        "PaymentIntent completed after its pending booking was stopped"
      )
      return reserveRollback("BOOKING_CANCELLED_BEFORE_PAYMENT_WEBHOOK_RECOVERY")
    }
    if (
      bookingType !== "single" ||
      !isSingleSessionRecovery ||
      !seatMetadataMatches
    ) {
      return reserveRollback("NON_SINGLE_PAYMENT_WEBHOOK_RECOVERY_UNSAFE")
    }

    let cashAmountsMinor: Array<number | null>
    try {
      cashAmountsMinor = Array.from({ length: seatQuantity }, (_, index) =>
        findBookingCashAllocationMinor(
          currentPayment.bookingCashAllocations,
          classSessionId,
          index + 1
        )
      )
    } catch {
      return reserveRollback("BOOKING_CASH_ALLOCATION_INVALID")
    }
    if (seatQuantity > 1 && cashAmountsMinor.some((amount) => amount === null)) {
      return reserveRollback("BOOKING_CASH_ALLOCATION_UNKNOWN")
    }
    const resolvedCashAmountsMinor = cashAmountsMinor.map(
      (amount) => amount ?? Math.trunc(currentPayment.amount)
    )
    if (
      resolvedCashAmountsMinor.some((amount) => amount <= 0) ||
      resolvedCashAmountsMinor.reduce((sum, amount) => sum + amount, 0) !==
        currentPayment.amount
    ) {
      // A zero-cash seat needs an exact credit debit/grant flow. Webhook
      // recovery cannot safely reconstruct that commercial state, so refund
      // the charge rather than create a free or partially funded booking.
      return reserveRollback("BOOKING_CASH_ALLOCATION_REQUIRES_CREDIT_RECOVERY")
    }

    const classSession = await tx.classSession.findFirst({
      where: { id: classSessionId, studioId },
      include: {
        classType: true,
        teacher: { include: { user: true } },
        location: true,
      },
    })
    if (!classSession) return reserveRollback("NOT_FOUND")
    if (classSession.startTime < new Date()) return reserveRollback("STARTED")

    const existingClientBooking = await tx.booking.findFirst({
      where: {
        clientId,
        classSessionId,
        status: { in: ["CONFIRMED", "PENDING"] },
      },
      select: { id: true },
    })
    if (existingClientBooking) return reserveRollback("DUPLICATE")

    const activeBookingsCount = await tx.booking.count({
      where: {
        classSessionId,
        status: { in: ["CONFIRMED", "PENDING"] },
      },
    })
    if (activeBookingsCount + seatQuantity > classSession.capacity) {
      return reserveRollback("FULL")
    }

    const bookingGroupId = seatQuantity > 1 ? `bg_${randomUUID().replace(/-/g, "")}` : null
    const bookings = []
    for (let seatIndex = 0; seatIndex < seatQuantity; seatIndex += 1) {
      const booking = await tx.booking.create({
        data: {
          status: "CONFIRMED",
          paidAmount: unitBookingAmount,
          cashPaidAmountMinor: resolvedCashAmountsMinor[seatIndex],
          studioId,
          clientId,
          classSessionId,
          paymentId: currentPayment.id,
          bookingGroupId,
          seatNumber: seatIndex + 1,
          attendeeName: seatIndex === 0 ? null : `Guest ${seatIndex + 1}`,
          isPrimarySeat: seatIndex === 0,
        },
        include: {
          client: true,
          classSession: {
            include: {
              classType: true,
              teacher: { include: { user: true } },
              location: true,
            },
          },
        },
      })
      bookings.push(booking)
    }

    return { kind: "BOOKED" as const, booking: bookings[0], bookings }
  }, {
    maxWait: 10000,
    timeout: 30000,
  })

  if (result.kind === "ROLLBACK_RESERVED" || result.kind === "ROLLBACK_COMMITTED") {
    await executeBookingConfirmationRollback(result.refundAttemptId, "payment_intent.succeeded")
    return
  }
  if (result.kind !== "BOOKED") {
    console.log("[WEBHOOK] Booking recovery skipped:", result.kind, {
      paymentId: payment.id,
    })
    return
  }

  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: { name: true, subdomain: true },
  })
  const baseUrl = (process.env.NEXTAUTH_URL || "https://thecurrent.app").replace(/\/$/, "")
  const manageBookingUrl = studio?.subdomain
    ? `${baseUrl}/${studio.subdomain}/account`
    : `${baseUrl}/account`

  try {
    await sendBookingConfirmationEmail({
      studioId,
      studioName: studio?.name || "Studio",
      clientEmail: result.booking.client.email,
      clientName: result.booking.client.firstName,
      booking: {
        bookingId: result.booking.id,
        className: result.booking.classSession.classType.name,
        teacherName: `${result.booking.classSession.teacher.user.firstName} ${result.booking.classSession.teacher.user.lastName}`,
        locationName: result.booking.classSession.location.name,
        locationAddress: result.booking.classSession.location.address || undefined,
        startTime: result.booking.classSession.startTime,
        endTime: result.booking.classSession.endTime,
        timeZone: result.booking.classSession.timezone || result.booking.classSession.location.timezone || undefined,
        amount: paymentAmount,
        status: result.booking.status,
      },
      manageBookingUrl,
    })
  } catch (error) {
    console.error("[WEBHOOK] Failed to send recovered booking confirmation:", error)
  }

  for (const booking of result.bookings) {
    void scheduleAutomationJobsForBookingCreated(booking.id).catch((automationError) => {
      console.error("[WEBHOOK] Failed to schedule recovered booking automation jobs:", automationError)
    })
  }

  console.log("[WEBHOOK] Recovered booking from succeeded payment intent", {
    paymentId: payment.id,
    paymentIntentId: paymentIntent.id,
    bookingIds: result.bookings.map((booking) => booking.id),
  })
}

async function handlePaymentFailed(paymentIntent: Stripe.PaymentIntent, context: StripeWebhookContext) {
  if (paymentIntent.metadata?.source === "public_store_checkout") {
    await handleStorePaymentFailed(paymentIntent, context)
    return
  }

  const payment = await db.payment.findFirst({
    where: { stripePaymentIntentId: paymentIntent.id, stripeProcessor: context.processor },
  })

  if (payment) {
    if (!guardWebhookAccountScope(
      context,
      payment.stripeConnectedAccountId,
      "Payment",
      payment.id
    )) {
      return
    }
    await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
      )
      const [currentPayment, committedRefund] = await Promise.all([
        tx.payment.findUnique({ where: { id: payment.id } }),
        tx.paymentRefund.findFirst({
          where: {
            paymentId: payment.id,
            status: { in: [...COMMITTED_REFUND_STATUSES] },
          },
          select: { id: true },
        }),
      ])
      if (!currentPayment) return
      if (
        currentPayment.stripeProcessor !== context.processor ||
        !webhookAccountScopeMatches(
          context,
          currentPayment.stripeConnectedAccountId
        ) ||
        currentPayment.stripePaymentIntentId !== paymentIntent.id
      ) {
        throw new Error("Failed PaymentIntent no longer matches its Payment scope")
      }
      if (
        committedRefund ||
        currentPayment.status === "SUCCEEDED" ||
        currentPayment.status === "REFUNDED" ||
        currentPayment.status === "PARTIALLY_REFUNDED"
      ) {
        return
      }
      await tx.payment.update({
        where: { id: currentPayment.id },
        data: {
          status: "FAILED",
          failureMessage: paymentIntent.last_payment_error?.message,
          stripeConnectedAccountId:
            currentPayment.stripeConnectedAccountId || context.accountScopeId,
          stripeProcessor: context.processor,
        },
      })
    })
  }
}

async function handleStorePaymentFailed(paymentIntent: Stripe.PaymentIntent, context: StripeWebhookContext) {
  const { orderId, paymentId } = paymentIntent.metadata || {}
  const failureMessage = paymentIntent.last_payment_error?.message || "Stripe payment failed; inventory restored."

  if (!orderId || !paymentId) {
    console.error("Missing store metadata in failed payment intent")
    return
  }

  const order = await db.merchOrder.findUnique({
    where: { id: orderId },
    select: { id: true, paymentId: true, paymentStatus: true, status: true },
  })
  const payment = await db.payment.findUnique({
    where: { id: paymentId },
    select: {
      status: true,
      stripeProcessor: true,
      stripeConnectedAccountId: true,
    },
  })

  if (
    !order ||
    order.paymentId !== paymentId ||
    (order.paymentStatus === "paid" || order.paymentStatus === "refunded") ||
    !payment ||
    payment.status === "SUCCEEDED" ||
    payment.status === "REFUNDED" ||
    payment.status === "PARTIALLY_REFUNDED" ||
    payment.stripeProcessor !== context.processor ||
    !guardWebhookAccountScope(
      context,
      payment.stripeConnectedAccountId,
      "Payment",
      paymentId
    )
  ) {
    return
  }

  if (order.paymentStatus !== "failed" && order.status !== "CANCELLED") {
    await restoreMerchOrderStock(orderId)
  }

  await db.payment.update({
    where: { id: paymentId },
    data: {
      status: "FAILED",
      stripePaymentIntentId: paymentIntent.id,
      stripeConnectedAccountId: context.accountScopeId,
      stripeProcessor: context.processor,
      failureMessage,
    },
  })

  await db.merchOrder.update({
    where: { id: orderId },
    data: {
      paymentStatus: "failed",
      status: "CANCELLED",
      notes: failureMessage,
    },
  })
}

async function handleRefundLifecycle(
  refund: Stripe.Refund,
  event: Stripe.Event,
  context: StripeWebhookContext
) {
  if (!context.accountScopeId) {
    throw new Error("Refund webhook is missing a verified Stripe account scope")
  }
  const result = await reconcileStripeRefundEvent({
    refund,
    eventId: event.id,
    eventCreated: event.created,
    eventType: event.type as "refund.created" | "refund.updated" | "refund.failed",
    processor: context.processor,
    accountScopeId: context.accountScopeId,
    runtime: context.runtime,
  })
  if (result.ignored) {
    console.log("[WEBHOOK] Ignoring refund without a scoped application payment", {
      refundId: refund.id,
      processor: context.processor,
      accountScopeId: context.accountScopeId,
    })
    return
  }

  await finalizeSucceededBookingCancellationRefund(result.attempt.id)
}

async function handleChargeRefunded(
  charge: Stripe.Charge,
  event: Stripe.Event,
  context: StripeWebhookContext
) {
  if (!context.accountScopeId) {
    throw new Error("Refunded charge webhook is missing a verified Stripe account scope")
  }
  const result = await reconcileStripeChargeRefunded({
    charge,
    eventId: event.id,
    eventCreated: event.created,
    processor: context.processor,
    accountScopeId: context.accountScopeId,
    runtime: context.runtime,
  })
  if (result.ignored) return

  // Persist the authoritative commerce state before any non-critical booking
  // notifications. A mail/provider failure must not hold a merch refund open.
  if (result.fullyRefunded) {
    const merchOrder = await db.merchOrder.findFirst({
      where: { paymentId: result.paymentId },
      select: { id: true },
    })
    if (merchOrder) {
      await db.merchOrder.update({
        where: { id: merchOrder.id },
        data: {
          paymentStatus: "refunded",
          status: "REFUNDED",
        },
      })
    }
  }

  // Charge reconciliation can update several exact refund rows. Finalize only
  // succeeded cancellation rows that already carry their own bookingId; never
  // choose a booking merely because it shares this Payment.
  const cancellationAttempts = await db.paymentRefund.findMany({
    where: {
      paymentId: result.paymentId,
      source: PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION,
      status: "SUCCEEDED",
      bookingId: { not: null },
    },
    select: { id: true },
    orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
  })
  for (const attempt of cancellationAttempts) {
    await finalizeSucceededBookingCancellationRefund(attempt.id)
  }
}

async function handleAccountUpdate(account: Stripe.Account, context: StripeWebhookContext) {
  if (context.processor !== STRIPE_PROCESSOR_PRIMARY) {
    console.log("[WEBHOOK] Ignoring standalone backup account.updated event", {
      accountId: account.id,
    })
    return
  }
  if (context.accountScopeId && context.accountScopeId !== account.id) {
    console.error("[WEBHOOK] account.updated scope mismatch", {
      accountId: account.id,
      verifiedAccountScopeId: context.accountScopeId,
    })
    return
  }

  const accountStatus = account.charges_enabled
    ? "ACTIVE"
    : account.details_submitted
      ? "RESTRICTED"
      : "PENDING"

  const studioStripeAccount = await db.studioStripeAccount.findUnique({
    where: { stripeAccountId: account.id },
  })
  if (studioStripeAccount) {
    await db.studioStripeAccount.update({
      where: { id: studioStripeAccount.id },
      data: {
        status: accountStatus,
        chargesEnabled: account.charges_enabled,
        payoutsEnabled: account.payouts_enabled,
        detailsSubmitted: account.details_submitted,
        onboardingComplete: account.charges_enabled && account.payouts_enabled,
        currency: account.default_currency || studioStripeAccount.currency,
        country: account.country || studioStripeAccount.country,
        businessName: account.business_profile?.name || studioStripeAccount.businessName,
      },
    })

    if (studioStripeAccount.isDefault) {
      await db.studio.update({
        where: { id: studioStripeAccount.studioId },
        data: {
          stripeAccountId: account.id,
          stripeChargesEnabled: account.charges_enabled,
          stripePayoutsEnabled: account.payouts_enabled,
          stripeDetailsSubmitted: account.details_submitted,
          stripeOnboardingComplete: account.charges_enabled && account.payouts_enabled,
          stripeCurrency: account.default_currency || undefined,
        },
      })
    }
  }

  // Update legacy studio Stripe status for single-account studios.
  const studio = await db.studio.findFirst({
    where: { stripeAccountId: account.id },
  })

  if (studio) {
    await db.studio.update({
      where: { id: studio.id },
      data: {
        stripeChargesEnabled: account.charges_enabled,
        stripePayoutsEnabled: account.payouts_enabled,
        stripeDetailsSubmitted: account.details_submitted,
        stripeOnboardingComplete: account.charges_enabled && account.payouts_enabled,
      },
    })
  }
}

function normalizeSubscriptionStatus(status: Stripe.Subscription.Status): string {
  if (status === "active" || status === "trialing") return "active"
  if (status === "past_due" || status === "unpaid") return "past_due"
  if (status === "canceled") return "cancelled"
  return "paused"
}

function getSubscriptionIdFromInvoice(invoice: Stripe.Invoice): string | null {
  const subscriptionRef = invoice.parent?.subscription_details?.subscription
  if (!subscriptionRef) return null
  if (typeof subscriptionRef === "string") return subscriptionRef
  return subscriptionRef.id
}

function getSubscriptionPeriod(subscription: Stripe.Subscription): { start: Date; end: Date } | null {
  const firstItem = subscription.items.data[0]
  if (!firstItem) return null

  return {
    start: new Date(firstItem.current_period_start * 1000),
    end: new Date(firstItem.current_period_end * 1000),
  }
}

function extractInvoicePaymentIntentId(invoice: Stripe.Invoice): string | null {
  const paymentIntentRef = (
    invoice as Stripe.Invoice & { payment_intent?: string | Stripe.PaymentIntent | null }
  ).payment_intent
  if (!paymentIntentRef) return null
  if (typeof paymentIntentRef === "string") return paymentIntentRef
  return paymentIntentRef.id
}

function parseIntMetadata(value: string | undefined) {
  if (!value) return null
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) ? parsed : null
}

function matchesAnchorDayAndTime(
  startTime: Date,
  anchorWeekdayUtc: number,
  anchorMinutesUtc: number
) {
  const weekday = startTime.getUTCDay()
  const minutes = startTime.getUTCHours() * 60 + startTime.getUTCMinutes()
  return weekday === anchorWeekdayUtc && minutes === anchorMinutesUtc
}

async function handleClassBookingSubscriptionInvoicePayment(
  invoice: Stripe.Invoice,
  subscription: Stripe.Subscription,
  context: StripeWebhookContext
) {
  if (
    subscription.metadata?.type !== "weekly_class_booking" &&
    subscription.metadata?.type !== "class_booking_subscription"
  ) {
    return false
  }

  const studioId = subscription.metadata.studioId
  const clientId = subscription.metadata.clientId
  const classTypeId = subscription.metadata.classTypeId
  const teacherId = subscription.metadata.teacherId
  const locationId = subscription.metadata.locationId

  if (!studioId || !clientId || !classTypeId || !teacherId || !locationId) {
    console.error("[WEBHOOK] Missing class-booking metadata on subscription:", subscription.id)
    return true
  }

  const paymentIntentId = extractInvoicePaymentIntentId(invoice)
  const currency = normalizeCurrencyCode(invoice.currency || "usd")
  const paidAmount = toMajorCurrencyAmount(invoice.amount_paid || invoice.amount_due || 0, currency)

  let paymentId: string | undefined
  if (paymentIntentId) {
    const existingPayment = await db.payment.findFirst({
      where: { stripePaymentIntentId: paymentIntentId, stripeProcessor: context.processor },
      select: { id: true, stripeConnectedAccountId: true },
    })

    if (existingPayment) {
      if (!guardWebhookAccountScope(
        context,
        existingPayment.stripeConnectedAccountId,
        "Payment",
        existingPayment.id
      )) {
        return true
      }
      paymentId = existingPayment.id
      await db.payment.update({
        where: { id: existingPayment.id },
        data: {
          status: "SUCCEEDED",
          amount: invoice.amount_paid || invoice.amount_due || 0,
          currency,
          description: "Class subscription renewal",
          stripeConnectedAccountId: context.accountScopeId || undefined,
          stripeProcessor: context.processor,
        },
      })
    } else {
      const createdPayment = await db.payment.create({
        data: {
          amount: invoice.amount_paid || invoice.amount_due || 0,
          currency,
          status: "SUCCEEDED",
          provider: "STRIPE",
          providerAccountScopeId: context.accountScopeId,
          stripePaymentIntentId: paymentIntentId,
          stripeConnectedAccountId: context.accountScopeId || undefined,
          stripeProcessor: context.processor,
          description: "Class subscription renewal",
          studioId,
          clientId,
        },
      })
      paymentId = createdPayment.id
    }
  }

  const anchorWeekdayUtc = parseIntMetadata(subscription.metadata.anchorWeekdayUtc)
  const anchorMinutesUtc = parseIntMetadata(subscription.metadata.anchorMinutesUtc)
  const now = new Date()

  const upcomingSessions = await db.classSession.findMany({
    where: {
      studioId,
      classTypeId,
      teacherId,
      locationId,
      startTime: { gte: now },
    },
    orderBy: { startTime: "asc" },
    take: 24,
    include: {
      classType: true,
      teacher: { include: { user: true } },
      location: true,
    },
  })

  let targetSession =
    anchorWeekdayUtc !== null && anchorMinutesUtc !== null
      ? upcomingSessions.find((session) =>
          matchesAnchorDayAndTime(session.startTime, anchorWeekdayUtc, anchorMinutesUtc)
        )
      : undefined

  if (!targetSession) {
    targetSession = upcomingSessions[0]
  }

  if (!targetSession) {
    await db.client.update({
      where: { id: clientId },
      data: { credits: { increment: 1 } },
    })
    return true
  }

  const bookingResult = await db.$transaction(async (tx) => {
    await lockClassSession(tx, targetSession.id)

    const duplicate = await tx.booking.findFirst({
      where: {
        clientId,
        classSessionId: targetSession.id,
        status: { in: ["CONFIRMED", "PENDING"] },
      },
      select: { id: true },
    })
    if (duplicate) return { kind: "DUPLICATE" as const }

    const activeBookingsCount = await tx.booking.count({
      where: {
        classSessionId: targetSession.id,
        status: { in: ["CONFIRMED", "PENDING"] },
      },
    })

    if (activeBookingsCount >= targetSession.capacity) {
      return { kind: "FULL" as const }
    }

    const booking = await tx.booking.create({
      data: {
        studioId,
        clientId,
        classSessionId: targetSession.id,
        status: "CONFIRMED",
        paymentId,
        paidAmount,
      },
      include: {
        client: true,
      },
    })

    return { kind: "BOOKED" as const, booking }
  })

  if (bookingResult.kind === "FULL") {
    await db.client.update({
      where: { id: clientId },
      data: { credits: { increment: 1 } },
    })
    return true
  }

  if (bookingResult.kind === "DUPLICATE") {
    return true
  }

  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: { name: true, subdomain: true },
  })

  const baseUrl = (process.env.NEXTAUTH_URL || "https://thecurrent.app").replace(/\/$/, "")
  const manageBookingUrl = studio?.subdomain
    ? `${baseUrl}/${studio.subdomain}/account`
    : `${baseUrl}/account`

  try {
    await sendBookingConfirmationEmail({
      studioId,
      studioName: studio?.name || "Studio",
      clientEmail: bookingResult.booking.client.email,
      clientName: bookingResult.booking.client.firstName,
      booking: {
        bookingId: bookingResult.booking.id,
        className: targetSession.classType.name,
        teacherName: `${targetSession.teacher.user.firstName} ${targetSession.teacher.user.lastName}`,
        locationName: targetSession.location.name,
        locationAddress: targetSession.location.address || undefined,
        startTime: targetSession.startTime,
        endTime: targetSession.endTime,
        timeZone: targetSession.timezone || targetSession.location.timezone || undefined,
        amount: paidAmount,
        status: bookingResult.booking.status,
      },
      manageBookingUrl,
    })
  } catch (error) {
    console.error("[WEBHOOK] Failed sending weekly booking email:", error)
  }

  void scheduleAutomationJobsForBookingCreated(bookingResult.booking.id).catch((automationError) => {
    console.error("[WEBHOOK] Failed to schedule weekly automation jobs:", automationError)
  })

  return true
}

async function handleSubscriptionUpdated(subscription: Stripe.Subscription, context: StripeWebhookContext) {
  const candidateSubscribers = await db.vaultSubscriber.findMany({
    where: { stripeSubscriptionId: subscription.id, stripeProcessor: context.processor },
    select: {
      id: true,
      stripeConnectedAccountId: true,
      clientId: true,
      plan: { select: { studioId: true } },
    },
  })
  const affectedSubscribers = filterWebhookAccountScopedRecords(
    context,
    candidateSubscribers,
    "VaultSubscriber"
  )

  const status = normalizeSubscriptionStatus(subscription.status)
  const shouldSetCancelledAt =
    status === "cancelled" ||
    Boolean(subscription.cancel_at_period_end) ||
    Boolean(subscription.canceled_at)
  const period = getSubscriptionPeriod(subscription)

  const updateData: {
    status: string
    cancelledAt: Date | null
    currentPeriodStart?: Date
    currentPeriodEnd?: Date
    stripeConnectedAccountId?: string
    stripeProcessor: string
  } = {
    status,
    cancelledAt: shouldSetCancelledAt
      ? new Date((subscription.canceled_at || Math.floor(Date.now() / 1000)) * 1000)
      : null,
    stripeProcessor: context.processor,
  }

  if (period) {
    updateData.currentPeriodStart = period.start
    updateData.currentPeriodEnd = period.end
  }
  if (context.accountScopeId) {
    updateData.stripeConnectedAccountId = context.accountScopeId
  }

  await db.vaultSubscriber.updateMany({
    where: { id: { in: affectedSubscribers.map((subscriber) => subscriber.id) } },
    data: updateData,
  })

  for (const subscriber of affectedSubscribers) {
    if (!subscriber.clientId) continue
    void resyncMembershipExpiringAutomationJobsForClient(subscriber.plan.studioId, subscriber.clientId).catch((automationError) => {
      console.error("[WEBHOOK] Failed to resync membership-expiring automations:", automationError)
    })
  }
}

async function handleSubscriptionDeleted(subscription: Stripe.Subscription, context: StripeWebhookContext) {
  const candidateSubscribers = await db.vaultSubscriber.findMany({
    where: { stripeSubscriptionId: subscription.id, stripeProcessor: context.processor },
    select: {
      id: true,
      stripeConnectedAccountId: true,
      clientId: true,
      plan: { select: { studioId: true } },
    },
  })
  const affectedSubscribers = filterWebhookAccountScopedRecords(
    context,
    candidateSubscribers,
    "VaultSubscriber"
  )

  const period = getSubscriptionPeriod(subscription)

  const updateData: {
    status: string
    cancelledAt: Date
    currentPeriodStart?: Date
    currentPeriodEnd?: Date
    stripeConnectedAccountId?: string
    stripeProcessor: string
  } = {
    status: "cancelled",
    cancelledAt: new Date((subscription.canceled_at || Math.floor(Date.now() / 1000)) * 1000),
    stripeProcessor: context.processor,
  }

  if (period) {
    updateData.currentPeriodStart = period.start
    updateData.currentPeriodEnd = period.end
  }
  if (context.accountScopeId) {
    updateData.stripeConnectedAccountId = context.accountScopeId
  }

  await db.vaultSubscriber.updateMany({
    where: { id: { in: affectedSubscribers.map((subscriber) => subscriber.id) } },
    data: updateData,
  })

  for (const subscriber of affectedSubscribers) {
    if (!subscriber.clientId) continue
    void resyncMembershipExpiringAutomationJobsForClient(subscriber.plan.studioId, subscriber.clientId).catch((automationError) => {
      console.error("[WEBHOOK] Failed to resync membership-expiring automations:", automationError)
    })
  }
}

async function handleInvoicePaymentSucceeded(
  invoice: Stripe.Invoice,
  context: StripeWebhookContext
) {
  const subscriptionId = getSubscriptionIdFromInvoice(invoice)
  if (!subscriptionId) return

  try {
    const subscription = await context.runtime.stripe.subscriptions.retrieve(
      subscriptionId,
      getStripeRequestOptions(context.runtime)
    )
    const handled = await handleClassBookingSubscriptionInvoicePayment(invoice, subscription, context)
    if (handled) return
  } catch (error) {
    console.error("[WEBHOOK] Failed class subscription handling:", error)
  }

  const updateData: {
    status: string
    paidAmount?: number
    currentPeriodStart?: Date
    currentPeriodEnd?: Date
    stripeConnectedAccountId?: string
    stripeProcessor: string
  } = {
    status: "active",
    stripeProcessor: context.processor,
  }

  if (typeof invoice.amount_paid === "number") {
    updateData.paidAmount = toMajorCurrencyAmount(invoice.amount_paid, invoice.currency || "usd")
  }

  if (typeof invoice.period_start === "number" && typeof invoice.period_end === "number") {
    updateData.currentPeriodStart = new Date(invoice.period_start * 1000)
    updateData.currentPeriodEnd = new Date(invoice.period_end * 1000)
  }
  if (context.accountScopeId) {
    updateData.stripeConnectedAccountId = context.accountScopeId
  }

  const candidateSubscribers = await db.vaultSubscriber.findMany({
    where: { stripeSubscriptionId: subscriptionId, stripeProcessor: context.processor },
    select: {
      id: true,
      stripeConnectedAccountId: true,
      clientId: true,
      plan: { select: { studioId: true } },
    },
  })
  const affectedSubscribers = filterWebhookAccountScopedRecords(
    context,
    candidateSubscribers,
    "VaultSubscriber"
  )

  await db.vaultSubscriber.updateMany({
    where: { id: { in: affectedSubscribers.map((subscriber) => subscriber.id) } },
    data: updateData,
  })

  for (const subscriber of affectedSubscribers) {
    if (!subscriber.clientId) continue
    void resyncMembershipExpiringAutomationJobsForClient(subscriber.plan.studioId, subscriber.clientId).catch((automationError) => {
      console.error("[WEBHOOK] Failed to resync membership-expiring automations:", automationError)
    })
  }
}

async function handleInvoicePaymentFailed(invoice: Stripe.Invoice, context: StripeWebhookContext) {
  const subscriptionId = getSubscriptionIdFromInvoice(invoice)
  if (!subscriptionId) return

  const candidateSubscribers = await db.vaultSubscriber.findMany({
    where: { stripeSubscriptionId: subscriptionId, stripeProcessor: context.processor },
    select: {
      id: true,
      stripeConnectedAccountId: true,
      clientId: true,
      plan: { select: { studioId: true } },
    },
  })
  const affectedSubscribers = filterWebhookAccountScopedRecords(
    context,
    candidateSubscribers,
    "VaultSubscriber"
  )

  await db.vaultSubscriber.updateMany({
    where: { id: { in: affectedSubscribers.map((subscriber) => subscriber.id) } },
    data: {
      status: "past_due",
      stripeProcessor: context.processor,
      ...(context.accountScopeId ? { stripeConnectedAccountId: context.accountScopeId } : {}),
    },
  })

  for (const subscriber of affectedSubscribers) {
    if (!subscriber.clientId) continue
    void resyncMembershipExpiringAutomationJobsForClient(subscriber.plan.studioId, subscriber.clientId).catch((automationError) => {
      console.error("[WEBHOOK] Failed to resync membership-expiring automations:", automationError)
    })
  }
}
