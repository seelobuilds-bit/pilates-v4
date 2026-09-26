import { NextRequest, NextResponse } from "next/server"
import { headers } from "next/headers"
import { randomUUID } from "node:crypto"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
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
import { NOT_CANCELLED_BY_STUDIO, PLACE_HOLDING_BOOKING_STATUSES } from "@/lib/class-capacity"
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
import { grantClientCredits } from "@/lib/location-scoped-credits"
import { paymentIntentIdFromClientSecret } from "@/lib/stripe-subscription-invoice"
import {
  recoverFailedClientBookingPlanRenewalPayment,
  recoverSucceededClientBookingPlanRenewalPayment,
} from "@/lib/client-booking-plans"
import { recoverMobileSavedCardBookingPayment } from "@/lib/mobile-saved-card-webhook-recovery"
import {
  MOBILE_SAVED_CARD_BOOKING_SOURCE,
  parseMobileSavedCardRecoveryMetadata,
} from "@/lib/mobile-saved-card-recovery-metadata"
import {
  lockVaultProviderTransition,
  resolveVaultProviderLocalStatus,
} from "@/lib/vault-subscription-safety"
import { finalizeVerifiedVaultPaymentSuccess } from "@/lib/vault-payment-finalization"
import {
  finalizeBookingPaymentSettlement,
  type SettledBooking,
} from "@/lib/booking-payment-settlement"
import { deliverGiftPurchase, settlePaidGiftPurchase } from "@/lib/gift-credit-purchases"
import { settleSucceededCreditPurchase } from "@/lib/credit-purchase-settlement"
import {
  hashCreditPurchaseStoredSettlementPlan,
  matchesCreditPurchaseProviderMetadata,
  parseCreditPurchaseStoredSettlementPlan,
} from "@/lib/credit-purchase-settlement-plan"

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

function isProviderNeutralPaymentRecord(payment: {
  provider?: string | null
  providerAccountId?: string | null
  providerTransactionId?: string | null
  providerSessionId?: string | null
}) {
  return Boolean(
    payment.provider ||
      payment.providerAccountId ||
      payment.providerTransactionId ||
      payment.providerSessionId
  )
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

async function runRecoveredBookingSideEffects(input: {
  studioId: string
  paymentId: string
  paymentIntentId: string
  paymentAmount: number
  booking: SettledBooking
  bookings: SettledBooking[]
}) {
  const studio = await db.studio.findUnique({
    where: { id: input.studioId },
    select: { name: true, subdomain: true },
  })
  const baseUrl = (process.env.NEXTAUTH_URL || "https://thecurrent.app").replace(/\/$/, "")
  const manageBookingUrl = studio?.subdomain
    ? `${baseUrl}/${studio.subdomain}/account`
    : `${baseUrl}/account`

  try {
    await sendBookingConfirmationEmail({
      studioId: input.studioId,
      studioName: studio?.name || "Studio",
      clientEmail: input.booking.client.email,
      clientName: input.booking.client.firstName,
      booking: {
        bookingId: input.booking.id,
        className: input.booking.classSession.classType.name,
        teacherName: `${input.booking.classSession.teacher.user.firstName} ${input.booking.classSession.teacher.user.lastName}`,
        locationName: input.booking.classSession.location.name,
        locationAddress: input.booking.classSession.location.address || undefined,
        startTime: input.booking.classSession.startTime,
        endTime: input.booking.classSession.endTime,
        timeZone:
          input.booking.classSession.timezone ||
          input.booking.classSession.location.timezone ||
          undefined,
        amount: input.paymentAmount,
        status: input.booking.status,
      },
      manageBookingUrl,
    })
  } catch (error) {
    console.error("[WEBHOOK] Failed to send recovered booking confirmation:", error)
  }

  for (const booking of input.bookings) {
    void scheduleAutomationJobsForBookingCreated(booking.id).catch((automationError) => {
      console.error("[WEBHOOK] Failed to schedule recovered booking automation jobs:", automationError)
    })
  }

  console.log("[WEBHOOK] Recovered booking from succeeded payment intent", {
    paymentId: input.paymentId,
    paymentIntentId: input.paymentIntentId,
    bookingIds: input.bookings.map((booking) => booking.id),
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

  const primaryWebhookSecrets = [
    process.env.STRIPE_WEBHOOK_SECRET,
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET,
  ]
    .map((secret) => String(secret || "").trim())
    .filter((secret, index, secrets) => Boolean(secret) && secrets.indexOf(secret) === index)

  if (backup.webhookReady && primaryWebhookSecrets.includes(backup.webhookSecret)) {
    console.error("Primary and backup Stripe webhook secrets must be different")
    return NextResponse.json({ error: "Stripe webhook configuration is invalid" }, { status: 500 })
  }

  if (primaryWebhookSecrets.length > 0) {
    try {
      const primaryStripe = getStripe()
      const expectedLivemode = String(process.env.STRIPE_SECRET_KEY || "").startsWith("sk_live_")
      for (const secret of primaryWebhookSecrets) {
        candidates.push({
          processor: STRIPE_PROCESSOR_PRIMARY,
          secret,
          stripe: primaryStripe,
          expectedLivemode,
        })
      }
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
  if (isProviderNeutralPaymentRecord(payment)) {
    console.log("[WEBHOOK] Legacy Stripe endpoint ignored provider-neutral checkout", {
      paymentId: payment.id,
      stripeCheckoutSessionId: session.id,
    })
    return
  }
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
        status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] },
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
        provider: true,
        providerAccountId: true,
        providerTransactionId: true,
        providerSessionId: true,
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
      isProviderNeutralPaymentRecord(payment) ||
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
      provider: true,
      providerAccountId: true,
      providerTransactionId: true,
      providerSessionId: true,
    },
  })

  if (
    !order ||
    order.paymentId !== paymentId ||
    (order.paymentStatus === "paid" || order.paymentStatus === "refunded") ||
    !payment ||
    isProviderNeutralPaymentRecord(payment) ||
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

async function resolveSucceededPaymentIntentPayment(
  paymentIntent: Stripe.PaymentIntent,
  context: StripeWebhookContext
) {
  const paymentByProviderId = await db.payment.findFirst({
    where: { stripePaymentIntentId: paymentIntent.id, stripeProcessor: context.processor },
  })

  if (paymentByProviderId) {
    if (isProviderNeutralPaymentRecord(paymentByProviderId)) {
      console.log("[WEBHOOK] Legacy Stripe endpoint ignored provider-neutral PaymentIntent", {
        paymentId: paymentByProviderId.id,
        stripePaymentIntentId: paymentIntent.id,
      })
      return null
    }
    return paymentByProviderId
  }

  if (paymentIntent.metadata?.type === "vault_subscription") {
    const paymentId = paymentIntent.metadata?.paymentId
    if (!paymentId) {
      throw new Error("Vault PaymentIntent metadata has no Payment id")
    }
    const paymentByMetadata = await db.payment.findUnique({ where: { id: paymentId } })
    if (!paymentByMetadata) {
      throw new Error("Vault PaymentIntent metadata Payment was not found")
    }
    if (
      isProviderNeutralPaymentRecord(paymentByMetadata) ||
      paymentByMetadata.studioId !== paymentIntent.metadata?.studioId ||
      paymentByMetadata.clientId !== paymentIntent.metadata?.clientId ||
      paymentByMetadata.stripeProcessor !== context.processor ||
      !context.accountScopeId ||
      paymentByMetadata.stripeConnectedAccountId !== context.accountScopeId ||
      (paymentByMetadata.stripePaymentIntentId !== null &&
        paymentByMetadata.stripePaymentIntentId !== paymentIntent.id) ||
      !guardWebhookAccountScope(
        context,
        paymentByMetadata.stripeConnectedAccountId,
        "Payment",
        paymentByMetadata.id
      )
    ) {
      throw new Error("Vault metadata fallback Payment identity does not match")
    }
    assertExactSucceededPaymentIntentForPayment(paymentIntent, paymentByMetadata)
    return paymentByMetadata
  }

  // Stripe can deliver payment_intent.succeeded before the create-intent
  // request has attached the provider id to the already-persisted Payment.
  // Resolve that narrow race only through the exact hashed entitlement plan
  // and provider metadata created before the charge was attempted.
  if (paymentIntent.metadata?.purchaseKind === "credits_only") {
    const paymentId = paymentIntent.metadata?.paymentId
    if (!paymentId) {
      throw new Error("Credit-purchase PaymentIntent metadata has no Payment id")
    }
    const paymentByMetadata = await db.payment.findUnique({
      where: { id: paymentId },
    })
    if (!paymentByMetadata) {
      throw new Error("Credit-purchase PaymentIntent metadata Payment was not found")
    }
    let plan
    try {
      plan = parseCreditPurchaseStoredSettlementPlan(
        paymentByMetadata.bookingSettlementPlan
      )
    } catch {
      throw new Error("Credit-purchase metadata fallback has no valid settlement plan")
    }
    const planHash = hashCreditPurchaseStoredSettlementPlan(plan)
    if (
      isProviderNeutralPaymentRecord(paymentByMetadata) ||
      plan.kind !== "credit_purchase" ||
      paymentByMetadata.bookingSettlementPlanHash !== planHash ||
      plan.paymentId !== paymentByMetadata.id ||
      plan.studioId !== paymentByMetadata.studioId ||
      plan.clientId !== paymentByMetadata.clientId ||
      paymentByMetadata.stripeProcessor !== context.processor ||
      !context.accountScopeId ||
      paymentByMetadata.stripeConnectedAccountId !== context.accountScopeId ||
      (paymentByMetadata.stripePaymentIntentId !== null &&
        paymentByMetadata.stripePaymentIntentId !== paymentIntent.id) ||
      !matchesCreditPurchaseProviderMetadata(
        paymentIntent.metadata,
        plan,
        planHash
      ) ||
      !guardWebhookAccountScope(
        context,
        paymentByMetadata.stripeConnectedAccountId,
        "Payment",
        paymentByMetadata.id
      )
    ) {
      throw new Error("Credit-purchase metadata fallback Payment identity does not match")
    }
    assertExactSucceededPaymentIntentForPayment(paymentIntent, paymentByMetadata)
    return paymentByMetadata
  }

  if (paymentIntent.metadata?.source !== MOBILE_SAVED_CARD_BOOKING_SOURCE) {
    return null
  }

  const metadata = parseMobileSavedCardRecoveryMetadata(
    paymentIntent.metadata,
    context.processor
  )
  const paymentByMetadata = await db.payment.findUnique({
    where: { id: metadata.paymentId },
  })
  if (!paymentByMetadata) {
    throw new Error("Saved-card PaymentIntent metadata Payment was not found")
  }
  if (
    isProviderNeutralPaymentRecord(paymentByMetadata) ||
    paymentByMetadata.origin !== "BOOKING" ||
    paymentByMetadata.collectionMethod !== "CARD_ON_FILE" ||
    paymentByMetadata.cardPresent ||
    paymentByMetadata.studioId !== metadata.studioId ||
    paymentByMetadata.clientId !== metadata.clientId ||
    paymentByMetadata.stripeProcessor !== context.processor ||
    !context.accountScopeId ||
    paymentByMetadata.stripeConnectedAccountId !== context.accountScopeId ||
    !guardWebhookAccountScope(
      context,
      paymentByMetadata.stripeConnectedAccountId,
      "Payment",
      paymentByMetadata.id
    )
  ) {
    throw new Error("Saved-card metadata fallback Payment identity does not match")
  }
  assertExactSucceededPaymentIntentForPayment(paymentIntent, paymentByMetadata)
  return paymentByMetadata
}

async function handlePaymentSucceeded(paymentIntent: Stripe.PaymentIntent, context: StripeWebhookContext) {
  const renewalRecovery =
    await recoverSucceededClientBookingPlanRenewalPayment(paymentIntent, {
      processor: context.processor,
      accountScopeId: context.accountScopeId,
    })
  if (renewalRecovery.handled) {
    if (
      renewalRecovery.kind === "REFUND_CONFLICT" ||
      renewalRecovery.kind === "IDENTITY_MISMATCH"
    ) {
      console.error("[WEBHOOK] Renewal PaymentIntent recovery did not settle", {
        paymentIntentId: paymentIntent.id,
        paymentId: renewalRecovery.paymentId || null,
        planId: renewalRecovery.planId || null,
        outcome: renewalRecovery.kind,
      })
    }
    return
  }

  const payment = await resolveSucceededPaymentIntentPayment(paymentIntent, context)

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

  if (paymentIntent.metadata?.type === "vault_subscription") {
    const metadata = paymentIntent.metadata
    const interval = metadata.interval
    const expectedProcessorMetadata =
      context.processor === STRIPE_PROCESSOR_BACKUP ? "backup" : "primary"
    if (
      (metadata.paymentId && metadata.paymentId !== payment.id) ||
      metadata.studioId !== payment.studioId ||
      metadata.clientId !== payment.clientId ||
      !metadata.planId ||
      (interval !== "monthly" && interval !== "yearly") ||
      metadata.currentStripeProcessor !== expectedProcessorMetadata ||
      !context.accountScopeId
    ) {
      throw new Error("Vault PaymentIntent metadata does not match its Payment")
    }

    const { chargeId } = assertExactSucceededPaymentIntentForPayment(
      paymentIntent,
      payment
    )
    const latestCharge =
      typeof paymentIntent.latest_charge === "object" && paymentIntent.latest_charge
        ? paymentIntent.latest_charge
        : null
    const result = await finalizeVerifiedVaultPaymentSuccess({
      paymentId: payment.id,
      paymentIntentId: paymentIntent.id,
      chargeId,
      amountMinor: paymentIntent.amount,
      amountReceivedMinor: paymentIntent.amount_received,
      currency: paymentIntent.currency,
      studioId: payment.studioId,
      clientId: payment.clientId,
      planId: metadata.planId,
      interval,
      accountScopeId: context.accountScopeId,
      processor: context.processor,
      receiptUrl: latestCharge?.receipt_url || null,
    })
    if (result.kind !== "CONFIRMED") {
      throw new Error(`Vault payment finalization did not complete: ${result.kind}`)
    }

    void resyncMembershipExpiringAutomationJobsForClient(
      payment.studioId,
      payment.clientId
    ).catch((automationError) => {
      console.error("[WEBHOOK] Failed to resync Vault membership automations:", automationError)
    })
    return
  }

  if (paymentIntent.metadata?.purchaseKind === "gift_credits") {
    if (!context.accountScopeId) throw new Error("Gift webhook account scope is missing")
    const { chargeId } = assertExactSucceededPaymentIntentForPayment(paymentIntent, payment)
    const settled = await settlePaidGiftPurchase({
      paymentId: payment.id,
      paymentIntentId: paymentIntent.id,
      stripeChargeId: chargeId,
      accountScopeId: context.accountScopeId,
      processor: context.processor,
      metadata: paymentIntent.metadata,
    })
    await deliverGiftPurchase(settled.giftPurchaseId)
    return
  }

  // Persisted, hashed credit plans are the routing authority. Provider metadata
  // is still validated exactly by the shared settlement helper, but missing or
  // edited metadata must never let a paid credit purchase fall through to the
  // generic non-class success path without its entitlement.
  let storedCreditSettlementKind:
    | "credit_purchase"
    | "legacy_credit_purchase"
    | "historical_backup_booking_resolution"
    | null = null
  if (payment.bookingSettlementPlan) {
    try {
      storedCreditSettlementKind = parseCreditPurchaseStoredSettlementPlan(
        payment.bookingSettlementPlan
      ).kind
    } catch {
      // Ordinary booking settlement plans use a different schema and continue
      // through the canonical booking recovery path below.
    }
    if (storedCreditSettlementKind === "historical_backup_booking_resolution") {
      const settlement = await settleSucceededCreditPurchase({
        paymentIntent,
        paymentId: payment.id,
        expectedStudioId: payment.studioId,
        expectedClientId: payment.clientId,
        processor: context.processor,
        accountScopeId: context.accountScopeId,
      })
      if (settlement.kind === "MANUAL_REVIEW") {
        console.error("[WEBHOOK] Historical backup resolution needs review", {
          paymentIntentId: paymentIntent.id,
          paymentId: payment.id,
          reason: settlement.reason,
        })
      } else if (settlement.kind !== "MANUALLY_RESOLVED") {
        throw new Error(
          `Historical backup resolution returned an unexpected outcome: ${settlement.kind}`
        )
      }
      return
    }
  }

  if (
    storedCreditSettlementKind === "credit_purchase" ||
    storedCreditSettlementKind === "legacy_credit_purchase"
  ) {
    const providerMarkedCreditPurchase =
      paymentIntent.metadata?.purchaseKind === "credits_only"
    const settlement = await settleSucceededCreditPurchase({
      paymentIntent,
      paymentId: payment.id,
      expectedStudioId: payment.studioId,
      expectedClientId: payment.clientId,
      processor: context.processor,
      accountScopeId: context.accountScopeId,
    })
    if (!providerMarkedCreditPurchase || settlement.kind === "MANUAL_REVIEW") {
      console.error("[WEBHOOK] Credit purchase needs manual review", {
        paymentIntentId: paymentIntent.id,
        paymentId: payment.id,
        reason:
          settlement.kind === "MANUAL_REVIEW"
            ? settlement.reason
            : "PROVIDER_IDENTITY_MISMATCH",
      })
      return
    }
    if (settlement.kind === "MANUALLY_RESOLVED") {
      console.error("[WEBHOOK] Credit purchase reached a booking-only resolution", {
        paymentIntentId: paymentIntent.id,
        paymentId: payment.id,
      })
    }
    return
  }

  if (paymentIntent.metadata?.purchaseKind === "credits_only") {
    // Pre-plan purchases which were already fulfilled keep their historical
    // rows untouched. The finite retryable set is sealed by the predeploy
    // reconciliation; anything else fails closed without writing a manual
    // marker and without falling through to generic booking recovery.
    console.error("[WEBHOOK] Unplanned legacy credit purchase ignored safely", {
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id,
    })
    return
  }

  if (paymentIntent.metadata?.source === MOBILE_SAVED_CARD_BOOKING_SOURCE) {
    await recoverMobileSavedCardBookingPayment({
      paymentIntent,
      paymentId: payment.id,
      processor: context.processor,
      accountScopeId: context.accountScopeId,
    })
    return
  }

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
  if (payment.bookingSettlementPlan) {
    if (!context.accountScopeId) {
      throw new Error("Planned booking recovery has no exact Stripe account scope")
    }
    const plannedChargeId = stripeObjectId(paymentIntent.latest_charge)
    if (!plannedChargeId) {
      throw new Error("Planned booking recovery has no Stripe charge identity")
    }
    const latestCharge =
      typeof paymentIntent.latest_charge === "object" && paymentIntent.latest_charge
        ? paymentIntent.latest_charge
        : null
    const plannedSettlement = await finalizeBookingPaymentSettlement({
      paymentId: payment.id,
      provider: {
        paymentIntentId: paymentIntent.id,
        status: paymentIntent.status,
        amountMinor: paymentIntent.amount,
        amountReceivedMinor: paymentIntent.amount_received,
        currency: paymentIntent.currency,
        chargeId: plannedChargeId,
        receiptUrl: latestCharge?.receipt_url || null,
        processor: context.processor,
        accountScopeId: context.accountScopeId,
        settlementPlanHash:
          paymentIntent.metadata?.bookingSettlementPlanHash || null,
        paymentMethodId: stripeObjectId(paymentIntent.payment_method),
        customerId: stripeObjectId(paymentIntent.customer),
      },
    })

    if (plannedSettlement.kind === "BOOKED") {
      await runRecoveredBookingSideEffects({
        studioId,
        paymentId: payment.id,
        paymentIntentId: paymentIntent.id,
        paymentAmount: toMajorCurrencyAmount(payment.amount, payment.currency),
        booking: plannedSettlement.booking,
        bookings: plannedSettlement.bookings,
      })
      return
    }
    if (plannedSettlement.kind === "ALREADY_SETTLED") {
      console.log("[WEBHOOK] Planned booking payment replay matched the complete seat set", {
        paymentId: payment.id,
        bookingIds: plannedSettlement.bookings.map((booking) => booking.id),
      })
      return
    }
    if (
      plannedSettlement.kind === "ROLLBACK" ||
      plannedSettlement.kind === "ROLLBACK_RETRY_REQUIRED"
    ) {
      console.log("[WEBHOOK] Planned booking payment could not settle and entered rollback", {
        paymentId: payment.id,
        reason: plannedSettlement.reason,
        paymentRefundId: plannedSettlement.refundAttemptId,
        refundStatus:
          plannedSettlement.kind === "ROLLBACK"
            ? plannedSettlement.refundStatus
            : "RETRY_REQUIRED",
      })
      return
    }
    console.error("[WEBHOOK] Planned booking settlement requires manual review", {
      paymentId: payment.id,
      outcome: plannedSettlement.kind,
      details: plannedSettlement,
    })
    return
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
        status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] },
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

  await runRecoveredBookingSideEffects({
    studioId,
    paymentId: payment.id,
    paymentIntentId: paymentIntent.id,
    paymentAmount,
    booking: result.booking,
    bookings: result.bookings,
  })
}

async function handlePaymentFailed(paymentIntent: Stripe.PaymentIntent, context: StripeWebhookContext) {
  if (paymentIntent.metadata?.source === "public_store_checkout") {
    await handleStorePaymentFailed(paymentIntent, context)
    return
  }

  if (paymentIntent.metadata?.type === "class_credit_membership_rebill") {
    const errorChargeId =
      typeof paymentIntent.last_payment_error?.charge === "string"
        ? paymentIntent.last_payment_error.charge
        : null
    const latestChargeId =
      typeof paymentIntent.latest_charge === "string"
        ? paymentIntent.latest_charge
        : paymentIntent.latest_charge?.id || null
    let outcomeType: string | null = null
    const chargeId = errorChargeId || latestChargeId
    if (chargeId) {
      try {
        const charge = await context.runtime.stripe.charges.retrieve(
          chargeId,
          getStripeRequestOptions(context.runtime)
        )
        outcomeType = charge.outcome?.type || null
      } catch (error) {
        console.warn("[WEBHOOK] Could not retrieve membership renewal charge outcome", {
          paymentIntentId: paymentIntent.id,
          chargeId,
          error,
        })
      }
    }
    const recovery = await recoverFailedClientBookingPlanRenewalPayment({
      paymentIntent,
      stripeProcessor: context.processor,
      accountScopeId: context.accountScopeId,
      outcomeType,
    })
    console.log("[WEBHOOK] Membership renewal failure reconciled", {
      paymentIntentId: paymentIntent.id,
      outcome: recovery.kind,
    })
    return
  }

  const payment = await db.payment.findFirst({
    where: { stripePaymentIntentId: paymentIntent.id, stripeProcessor: context.processor },
  })

  if (payment) {
    if (isProviderNeutralPaymentRecord(payment)) {
      console.log("[WEBHOOK] Legacy Stripe endpoint ignored provider-neutral failed PaymentIntent", {
        paymentId: payment.id,
        stripePaymentIntentId: paymentIntent.id,
      })
      return
    }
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
      provider: true,
      providerAccountId: true,
      providerTransactionId: true,
      providerSessionId: true,
    },
  })

  if (
    !order ||
    order.paymentId !== paymentId ||
    (order.paymentStatus === "paid" || order.paymentStatus === "refunded") ||
    !payment ||
    isProviderNeutralPaymentRecord(payment) ||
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
  const invoiceWithPaymentIntent = invoice as Stripe.Invoice & {
    payment_intent?: string | Stripe.PaymentIntent | null
    confirmation_secret?: {
      type?: string | null
      client_secret?: string | null
    } | null
  }
  const paymentIntentRef = invoiceWithPaymentIntent.payment_intent
  if (paymentIntentRef) {
    if (typeof paymentIntentRef === "string") return paymentIntentRef
    return paymentIntentRef.id
  }
  if (invoiceWithPaymentIntent.confirmation_secret?.type !== "payment_intent") {
    return null
  }
  return paymentIntentIdFromClientSecret(
    invoiceWithPaymentIntent.confirmation_secret.client_secret
  )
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
  const amountMinor = Math.max(0, Math.trunc(invoice.amount_paid ?? 0))
  const paidAmount = toMajorCurrencyAmount(amountMinor, currency)

  // A provider PaymentIntent is the durable, unique invoice identity. Without
  // it there is no safe way to make either a booking or fallback credit
  // idempotent across webhook replays.
  if (!paymentIntentId || amountMinor <= 0) {
    console.error("[WEBHOOK] Class subscription invoice has no paid PaymentIntent", {
      invoiceId: invoice.id,
      subscriptionId: subscription.id,
      paymentIntentId,
      amountMinor,
    })
    return true
  }

  const [creditStudio, client, location, classType, teacher] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: { id: true, locationScopedCreditsEnabled: true },
    }),
    db.client.findFirst({
      where: { id: clientId, studioId },
      select: { id: true },
    }),
    db.location.findFirst({
      where: { id: locationId, studioId },
      select: { id: true },
    }),
    db.classType.findFirst({
      where: { id: classTypeId, studioId },
      select: { id: true, name: true },
    }),
    db.teacher.findFirst({
      where: { id: teacherId, studioId },
      select: { id: true },
    }),
  ])

  if (!creditStudio || !client || !location || !classType || !teacher) {
    console.error("[WEBHOOK] Class subscription metadata is outside its studio scope", {
      invoiceId: invoice.id,
      subscriptionId: subscription.id,
      studioId,
      clientId,
      classTypeId,
      teacherId,
      locationId,
    })
    return true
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
      ...NOT_CANCELLED_BY_STUDIO,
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

  const bookingResult = await db.$transaction(async (tx) => {
    if (targetSession) {
      await lockClassSession(tx, targetSession.id)
    }

    // A row lock cannot serialize the first delivery before the Payment row
    // exists. This transaction-scoped provider-id lock closes that one-time
    // creation race; all later deliveries serialize on Payment below.
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`class-subscription-invoice:${paymentIntentId}`}))`
    )
    const existingPayment = await tx.payment.findUnique({
      where: { stripePaymentIntentId: paymentIntentId },
      select: { id: true },
    })
    let paymentId = existingPayment?.id || null
    if (!paymentId) {
      const createdPayment = await tx.payment.create({
        data: {
          amount: amountMinor,
          currency,
          status: "PROCESSING",
          stripePaymentIntentId: paymentIntentId,
          stripeConnectedAccountId: context.accountScopeId,
          stripeProcessor: context.processor,
          description: "Class subscription renewal",
          studioId,
          clientId,
        },
        select: { id: true },
      })
      paymentId = createdPayment.id
    }

    // Refund reservation uses this same lock. No provider-success write or
    // entitlement can cross a committed or unresolved refund.
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
    )
    const currentPayment = await tx.payment.findUnique({
      where: { id: paymentId },
      select: {
        id: true,
        studioId: true,
        clientId: true,
        amount: true,
        currency: true,
        status: true,
        stripePaymentIntentId: true,
        stripeProcessor: true,
        stripeConnectedAccountId: true,
      },
    })
    if (
      !currentPayment ||
      currentPayment.studioId !== studioId ||
      currentPayment.clientId !== clientId ||
      currentPayment.stripePaymentIntentId !== paymentIntentId ||
      currentPayment.stripeProcessor !== context.processor ||
      !guardWebhookAccountScope(
        context,
        currentPayment.stripeConnectedAccountId,
        "Payment",
        currentPayment.id
      ) ||
      currentPayment.stripeConnectedAccountId !== context.accountScopeId ||
      Math.round(currentPayment.amount) !== amountMinor ||
      normalizeCurrencyCode(currentPayment.currency) !== currency
    ) {
      return { kind: "IDENTITY_MISMATCH" as const }
    }

    const paymentRefunds = await tx.paymentRefund.findMany({
      where: { paymentId: currentPayment.id },
      orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
      select: { status: true },
    })
    if (
      currentPayment.status === "REFUNDED" ||
      currentPayment.status === "PARTIALLY_REFUNDED" ||
      paymentRefunds.some(
        (refund) => refund.status !== "FAILED" && refund.status !== "CANCELED"
      )
    ) {
      return { kind: "REFUND_CONFLICT" as const }
    }

    const linkedPlan = await tx.clientBookingPlan.findUnique({
      where: { stripeSubscriptionId: subscription.id },
      select: {
        id: true,
        kind: true,
        studioId: true,
        clientId: true,
        stripeProcessor: true,
        stripeConnectedAccountId: true,
      },
    })
    if (
      linkedPlan &&
      (linkedPlan.kind !== "MEMBERSHIP" ||
        linkedPlan.studioId !== studioId ||
        linkedPlan.clientId !== clientId ||
        linkedPlan.stripeProcessor !== context.processor ||
        linkedPlan.stripeConnectedAccountId !== context.accountScopeId)
    ) {
      return { kind: "IDENTITY_MISMATCH" as const }
    }

    // Payment is the serialization boundary. These exact links are durable
    // replay evidence even after a booking is cancelled or a grant is revoked.
    const [existingPaymentBooking, existingPaymentGrant, existingPaymentCreditLedger] =
      await Promise.all([
        tx.booking.findFirst({
          where: { paymentId: currentPayment.id },
          select: { id: true },
        }),
        tx.clientCreditGrant.findFirst({
          where: { paymentId: currentPayment.id },
          select: { id: true },
        }),
        tx.clientCreditLedger.findFirst({
          where: { paymentId: currentPayment.id },
          select: { id: true },
        }),
      ])
    const wasAlreadySucceeded = currentPayment.status === "SUCCEEDED"

    await tx.payment.update({
      where: { id: currentPayment.id },
      data: {
        status: "SUCCEEDED",
        description: "Class subscription renewal",
      },
    })

    if (existingPaymentBooking || existingPaymentGrant || existingPaymentCreditLedger) {
      return { kind: "PAYMENT_REPLAY" as const }
    }
    if (wasAlreadySucceeded) {
      // Older deployments could increment Client.credits without leaving a
      // payment-linked grant or ledger row. There is no safe evidence that
      // distinguishes that fulfilled webhook from a mid-handler crash, so do
      // not issue a second entitlement on replay.
      return { kind: "UNATTRIBUTED_LEGACY_REPLAY" as const }
    }

    const grantFallbackCredit = async (
      reason: "no_session" | "class_full" | "duplicate_booking"
    ) => {
      await grantClientCredits(tx, {
        studio: creditStudio,
        studioId,
        clientId,
        locationId,
        amount: 1,
        ledger: {
          reason: "class_subscription_invoice_fallback",
          source: "stripe",
          paymentId: currentPayment.id,
          clientBookingPlanId: linkedPlan?.id || null,
          metadata: {
            invoiceId: invoice.id,
            stripeSubscriptionId: subscription.id,
            fallbackReason: reason,
          },
        },
        grant: {
          kind: ClientCreditGrantKind.MEMBERSHIP,
          title: subscription.metadata?.offerLabel || classType.name,
          amountPaid: paidAmount,
          currency,
          metadata: {
            invoiceId: invoice.id,
            stripeSubscriptionId: subscription.id,
            fallbackReason: reason,
          },
        },
      })
      return { kind: "CREDIT_GRANTED" as const }
    }

    if (!targetSession) {
      return grantFallbackCredit("no_session")
    }

    const duplicate = await tx.booking.findFirst({
      where: {
        clientId,
        classSessionId: targetSession.id,
        status: { in: ["CONFIRMED", "PENDING"] },
      },
      select: { id: true },
    })
    if (duplicate) return grantFallbackCredit("duplicate_booking")

    const activeBookingsCount = await tx.booking.count({
      where: {
        classSessionId: targetSession.id,
        status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] },
      },
    })
    // Read the size again under the class lock: it may have been lowered since the class was picked.
    const lockedSession = await tx.classSession.findUnique({
      where: { id: targetSession.id },
      select: { capacity: true },
    })

    if (!lockedSession || activeBookingsCount >= lockedSession.capacity) {
      return grantFallbackCredit("class_full")
    }

    const booking = await tx.booking.create({
      data: {
        studioId,
        clientId,
        classSessionId: targetSession.id,
        status: "CONFIRMED",
        paymentId: currentPayment.id,
        paidAmount,
        cashPaidAmountMinor: amountMinor,
      },
      include: {
        client: true,
      },
    })

    return { kind: "BOOKED" as const, booking, session: targetSession }
  })

  if (
    bookingResult.kind === "CREDIT_GRANTED" ||
    bookingResult.kind === "PAYMENT_REPLAY"
  ) {
    return true
  }

  if (
    bookingResult.kind === "REFUND_CONFLICT" ||
    bookingResult.kind === "IDENTITY_MISMATCH" ||
    bookingResult.kind === "UNATTRIBUTED_LEGACY_REPLAY"
  ) {
    console.error("[WEBHOOK] Class subscription invoice settlement blocked", {
      invoiceId: invoice.id,
      subscriptionId: subscription.id,
      paymentIntentId,
      reason: bookingResult.kind,
    })
    return true
  }

  const studioDetails = await db.studio.findUnique({
    where: { id: studioId },
    select: { name: true, subdomain: true },
  })

  const baseUrl = (process.env.NEXTAUTH_URL || "https://thecurrent.app").replace(/\/$/, "")
  const manageBookingUrl = studioDetails?.subdomain
    ? `${baseUrl}/${studioDetails.subdomain}/account`
    : `${baseUrl}/account`

  try {
    await sendBookingConfirmationEmail({
      studioId,
      studioName: studioDetails?.name || "Studio",
      clientEmail: bookingResult.booking.client.email,
      clientName: bookingResult.booking.client.firstName,
      booking: {
        bookingId: bookingResult.booking.id,
        className: bookingResult.session.classType.name,
        teacherName: `${bookingResult.session.teacher.user.firstName} ${bookingResult.session.teacher.user.lastName}`,
        locationName: bookingResult.session.location.name,
        locationAddress: bookingResult.session.location.address || undefined,
        startTime: bookingResult.session.startTime,
        endTime: bookingResult.session.endTime,
        timeZone:
          bookingResult.session.timezone ||
          bookingResult.session.location.timezone ||
          undefined,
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

async function reconcileVaultProviderSubscriptionFromStripe(
  stripeSubscriptionId: string,
  context: StripeWebhookContext,
  options: { paidInvoice?: Stripe.Invoice } = {}
) {
  const candidateSubscribers = await db.vaultSubscriber.findMany({
    where: { stripeSubscriptionId, stripeProcessor: context.processor },
    select: {
      id: true,
      stripeConnectedAccountId: true,
    },
  })
  const affectedSubscribers = filterWebhookAccountScopedRecords(
    context,
    candidateSubscribers,
    "VaultSubscriber"
  )

  for (const subscriber of affectedSubscribers) {
    const reconciliation = await db.$transaction(async (tx) => {
      // Cancel, resume, and every webhook reconciliation use this same critical
      // section. The event is only a trigger: after waiting for any newer local
      // transition, fetch Stripe's current state instead of applying stale event
      // contents that may have been delivered out of order.
      await lockVaultProviderTransition(tx, subscriber.id)
      const current = await tx.vaultSubscriber.findFirst({
        where: {
          id: subscriber.id,
          stripeSubscriptionId,
          stripeProcessor: context.processor,
        },
        select: {
          id: true,
          status: true,
          cancelledAt: true,
          stripeSubscriptionId: true,
          stripeConnectedAccountId: true,
          stripeProcessor: true,
          planId: true,
          clientId: true,
          plan: { select: { studioId: true } },
        },
      })
      if (!current || current.status === "refunded") return null
      if (!webhookAccountScopeMatches(context, current.stripeConnectedAccountId)) {
        return null
      }
      if (
        current.stripeProcessor !== STRIPE_PROCESSOR_PRIMARY &&
        current.stripeProcessor !== STRIPE_PROCESSOR_BACKUP
      ) {
        throw new Error("Vault subscription has an invalid pinned Stripe processor")
      }

      // A verified primary Connect event may be the first trustworthy account
      // scope for a legacy row. Otherwise the persisted account remains pinned.
      const accountScopeId =
        current.stripeConnectedAccountId || context.accountScopeId
      const runtime = getStripeRuntime(current.stripeProcessor, accountScopeId)
      if (
        runtime.processor !== current.stripeProcessor ||
        runtime.processor !== context.processor ||
        runtime.accountScopeId !== accountScopeId ||
        runtime.accountScopeId !== context.accountScopeId
      ) {
        throw new Error("Vault webhook runtime does not match the pinned Stripe scope")
      }

      const providerSubscription = await runtime.stripe.subscriptions.retrieve(
        stripeSubscriptionId,
        getStripeRequestOptions(runtime)
      )
      const metadata = providerSubscription.metadata || {}
      const expectedProcessorMetadata =
        runtime.processor === STRIPE_PROCESSOR_BACKUP ? "backup" : "primary"
      if (
        providerSubscription.id !== current.stripeSubscriptionId ||
        (metadata.vaultSubscriberId && metadata.vaultSubscriberId !== current.id) ||
        (metadata.planId && metadata.planId !== current.planId) ||
        (metadata.studioId && metadata.studioId !== current.plan.studioId) ||
        (metadata.clientId && metadata.clientId !== current.clientId) ||
        (metadata.type && metadata.type !== "vault_subscription") ||
        (metadata.currentStripeProcessor &&
          metadata.currentStripeProcessor !== expectedProcessorMetadata)
      ) {
        throw new Error("Stripe Vault subscription identity does not match the local record")
      }

      const status = resolveVaultProviderLocalStatus(providerSubscription)
      const period = getSubscriptionPeriod(providerSubscription)
      const providerCancelledAt = providerSubscription.canceled_at
        ? new Date(providerSubscription.canceled_at * 1000)
        : null
      const updateData: {
        status: string
        cancelledAt: Date | null
        currentPeriodStart?: Date
        currentPeriodEnd?: Date
        stripeConnectedAccountId?: string
        paidAmount?: number
      } = {
        status,
        cancelledAt:
          status === "cancelled"
            ? providerCancelledAt || current.cancelledAt || new Date()
            : null,
      }
      if (period) {
        updateData.currentPeriodStart = period.start
        updateData.currentPeriodEnd = period.end
      }
      if (!current.stripeConnectedAccountId && runtime.accountScopeId) {
        updateData.stripeConnectedAccountId = runtime.accountScopeId
      }

      const paidInvoice = options.paidInvoice
      if (
        paidInvoice &&
        stripeObjectId(providerSubscription.latest_invoice) === paidInvoice.id &&
        typeof paidInvoice.amount_paid === "number"
      ) {
        updateData.paidAmount = toMajorCurrencyAmount(
          paidInvoice.amount_paid,
          paidInvoice.currency || "usd"
        )
      }

      const updated = await tx.vaultSubscriber.updateMany({
        where: {
          id: current.id,
          status: current.status,
          stripeSubscriptionId: current.stripeSubscriptionId,
          stripeConnectedAccountId: current.stripeConnectedAccountId,
          stripeProcessor: current.stripeProcessor,
        },
        data: updateData,
      })
      if (updated.count !== 1) {
        throw new Error("Vault subscription changed during webhook reconciliation")
      }
      return {
        clientId: current.clientId,
        studioId: current.plan.studioId,
      }
    }, { maxWait: 10_000, timeout: 30_000 })

    if (!reconciliation?.clientId) continue
    void resyncMembershipExpiringAutomationJobsForClient(
      reconciliation.studioId,
      reconciliation.clientId
    ).catch((automationError) => {
      console.error("[WEBHOOK] Failed to resync membership-expiring automations:", automationError)
    })
  }
}

async function handleSubscriptionUpdated(
  subscription: Stripe.Subscription,
  context: StripeWebhookContext
) {
  await reconcileVaultProviderSubscriptionFromStripe(subscription.id, context)
}

async function handleSubscriptionDeleted(
  subscription: Stripe.Subscription,
  context: StripeWebhookContext
) {
  await reconcileVaultProviderSubscriptionFromStripe(subscription.id, context)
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
    // Returning 2xx here would permanently lose a paid class or fallback
    // credit after a transient database/provider failure. Let Stripe retry the
    // exact idempotent settlement instead.
    throw error
  }

  await reconcileVaultProviderSubscriptionFromStripe(subscriptionId, context, {
    paidInvoice: invoice,
  })
}

async function handleInvoicePaymentFailed(invoice: Stripe.Invoice, context: StripeWebhookContext) {
  const subscriptionId = getSubscriptionIdFromInvoice(invoice)
  if (!subscriptionId) return
  await reconcileVaultProviderSubscriptionFromStripe(subscriptionId, context)
}
