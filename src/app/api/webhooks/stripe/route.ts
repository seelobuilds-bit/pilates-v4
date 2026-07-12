import { NextRequest, NextResponse } from "next/server"
import { headers } from "next/headers"
import { randomUUID } from "node:crypto"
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
  resyncMembershipExpiringAutomationJobsForClient,
  scheduleAutomationJobsForBookingCancelled,
  scheduleAutomationJobsForBookingCreated,
} from "@/lib/automation-jobs"
import Stripe from "stripe"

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

      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge
        await handleRefund(charge, webhookContext)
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

  // Update payment record
  const payment = await db.payment.findFirst({
    where: { stripeCheckoutSessionId: session.id, stripeProcessor: context.processor },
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
    const sessionCurrency = normalizeCurrencyCode(session.currency || payment.currency)
    const sessionAmount = toMajorCurrencyAmount(session.amount_total || 0, sessionCurrency)
    // Mark payment succeeded (idempotent)
    if (payment.status !== "SUCCEEDED") {
      await db.payment.update({
        where: { id: payment.id },
        data: {
          status: "SUCCEEDED",
          stripePaymentIntentId: session.payment_intent as string,
          stripeConnectedAccountId: payment.stripeConnectedAccountId || context.accountScopeId,
          stripeProcessor: context.processor,
        },
      })
    }

    // Create the booking atomically (avoid duplicates / overbooking)
    const result = await db.$transaction(async (tx) => {
      await lockClassSession(tx, classSessionId)

      const existingPaymentBookingInTransaction = await tx.booking.findFirst({
        where: { paymentId: payment.id },
        select: { id: true },
      })
      if (existingPaymentBookingInTransaction) {
        return { kind: "DUPLICATE_PAYMENT" as const }
      }

      const classSession = await tx.classSession.findFirst({
        where: { id: classSessionId, studioId },
        include: {
          classType: true,
          teacher: { include: { user: true } },
          location: true,
        },
      })

      if (!classSession) return { kind: "NO_CLASS" as const }

      const existingBooking = await tx.booking.findFirst({
        where: {
          clientId,
          classSessionId,
          status: { in: ["CONFIRMED", "PENDING"] },
        },
        select: { id: true },
      })
      if (existingBooking) return { kind: "DUPLICATE" as const, bookingId: existingBooking.id }

      const activeBookingsCount = await tx.booking.count({
        where: {
          classSessionId,
          status: { in: ["CONFIRMED", "PENDING"] },
        },
      })
      if (activeBookingsCount >= classSession.capacity) return { kind: "FULL" as const }

      const booking = await tx.booking.create({
        data: {
          status: "CONFIRMED",
          paidAmount: sessionAmount,
          studioId,
          clientId,
          classSessionId,
          paymentId: payment.id,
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

    if (result.kind === "BOOKED") {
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
    } else {
      console.log("[WEBHOOK] checkout.session.completed booking skipped:", result.kind)
    }
  }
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
    const order = await tx.merchOrder.findUnique({
      where: { id: orderId },
      select: { id: true, paymentStatus: true, paymentId: true },
    })
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      select: { stripeProcessor: true, stripeConnectedAccountId: true },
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
    select: { stripeProcessor: true, stripeConnectedAccountId: true },
  })

  if (
    !order ||
    order.paymentId !== paymentId ||
    order.paymentStatus === "paid" ||
    !payment ||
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
  const latestCharge = paymentIntent.latest_charge
  const receiptUrl =
    latestCharge && typeof latestCharge !== "string"
      ? latestCharge.receipt_url || null
      : null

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
    const updatedPayment = await db.payment.update({
      where: { id: payment.id },
      data: {
        status: "SUCCEEDED",
        netAmount: paymentIntent.amount_received,
        receiptUrl,
        stripeConnectedAccountId: payment.stripeConnectedAccountId || context.accountScopeId,
        stripeProcessor: context.processor,
      },
    })

    await recoverSucceededBookingPaymentIntent(paymentIntent, updatedPayment)
  }
}

async function recoverSucceededBookingPaymentIntent(
  paymentIntent: Stripe.PaymentIntent,
  payment: Awaited<ReturnType<typeof db.payment.update>>
) {
  if (paymentIntent.metadata?.source === "public_store_checkout") return
  if (payment.origin !== "BOOKING") return

  const { clientId, studioId, classSessionId } = paymentIntent.metadata || {}
  if (!clientId || !studioId || !classSessionId) return
  if (payment.clientId !== clientId || payment.studioId !== studioId) {
    console.error("[WEBHOOK] Booking recovery skipped due to payment metadata mismatch", {
      paymentId: payment.id,
      clientId,
      studioId,
      classSessionId,
    })
    return
  }

  const existingPaymentBooking = await db.booking.findFirst({
    where: { paymentId: payment.id },
    select: { id: true },
  })
  if (existingPaymentBooking) return

  const bookingType = paymentIntent.metadata?.bookingType || "single"
  if (bookingType !== "single") {
    console.error("[WEBHOOK] Booking recovery skipped for non-single booking payment", {
      paymentId: payment.id,
      bookingType,
    })
    return
  }

  const seatQuantity = normalizeSeatQuantity(paymentIntent.metadata?.quantity)
  const paymentAmount = toMajorCurrencyAmount(payment.amount, payment.currency)
  const unitBookingAmount = paymentAmount / seatQuantity

  try {
    const result = await db.$transaction(async (tx) => {
      await lockClassSession(tx, classSessionId)

      const existingPaymentBookingInTransaction = await tx.booking.findFirst({
        where: { paymentId: payment.id },
        select: { id: true },
      })
      if (existingPaymentBookingInTransaction) {
        return { kind: "DUPLICATE_PAYMENT" as const }
      }

      const classSession = await tx.classSession.findFirst({
        where: { id: classSessionId, studioId },
        include: {
          classType: true,
          teacher: { include: { user: true } },
          location: true,
        },
      })

      if (!classSession) return { kind: "NO_CLASS" as const }

      const activeBookingsCount = await tx.booking.count({
        where: {
          classSessionId,
          status: { in: ["CONFIRMED", "PENDING"] },
        },
      })
      if (activeBookingsCount + seatQuantity > classSession.capacity) return { kind: "FULL" as const }

      const bookingGroupId = seatQuantity > 1 ? `bg_${randomUUID().replace(/-/g, "")}` : null
      const bookings = []
      for (let seatIndex = 0; seatIndex < seatQuantity; seatIndex += 1) {
        const booking = await tx.booking.create({
          data: {
            status: "CONFIRMED",
            paidAmount: unitBookingAmount,
            studioId,
            clientId,
            classSessionId,
            paymentId: payment.id,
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

    if (result.kind === "DUPLICATE_PAYMENT") {
      return
    }

    if (result.kind !== "BOOKED") {
      await db.payment.update({
        where: { id: payment.id },
        data: {
          failureMessage: `Stripe payment succeeded but automatic booking recovery skipped: ${result.kind}.`,
        },
      })
      console.error("[WEBHOOK] Booking recovery skipped:", result.kind, { paymentId: payment.id })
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
  } catch (error) {
    console.error("[WEBHOOK] Booking recovery failed:", error)
    await db.payment.update({
      where: { id: payment.id },
      data: {
        failureMessage:
          "Stripe payment succeeded but automatic booking recovery failed; manual intervention required.",
      },
    })
  }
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
    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: "FAILED",
        failureMessage: paymentIntent.last_payment_error?.message,
        stripeConnectedAccountId: payment.stripeConnectedAccountId || context.accountScopeId,
        stripeProcessor: context.processor,
      },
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
    select: { stripeProcessor: true, stripeConnectedAccountId: true },
  })

  if (
    !order ||
    order.paymentId !== paymentId ||
    order.paymentStatus === "paid" ||
    !payment ||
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

async function handleRefund(charge: Stripe.Charge, context: StripeWebhookContext) {
  const paymentIntentId =
    typeof charge.payment_intent === "string"
      ? charge.payment_intent
      : charge.payment_intent?.id || null
  const payment = await db.payment.findFirst({
    where: {
      stripeProcessor: context.processor,
      OR: [
        { stripeChargeId: charge.id },
        ...(paymentIntentId ? [{ stripePaymentIntentId: paymentIntentId }] : []),
      ],
    },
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
    const refundedAmount = charge.amount_refunded
    const isFullRefund = refundedAmount >= charge.amount
    const refundCurrency = normalizeCurrencyCode(charge.currency || payment.currency)
    const refundedMajor = toMajorCurrencyAmount(refundedAmount, refundCurrency)

    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: isFullRefund ? "REFUNDED" : "PARTIALLY_REFUNDED",
        stripeConnectedAccountId: payment.stripeConnectedAccountId || context.accountScopeId,
        stripeProcessor: context.processor,
        refundedAmount: refundedMajor,
        refundedAt: new Date(),
        failureMessage: `Stripe webhook refund processed (charge=${charge.id}, refunded=${refundedMajor.toFixed(2)} ${refundCurrency.toUpperCase()})`,
      },
    })

    // If full refund, cancel the booking
    if (isFullRefund) {
      const booking = await db.booking.findFirst({
        where: { paymentId: payment.id },
      })

      if (booking) {
        const cancelled = await db.booking.update({
          where: { id: booking.id },
          data: {
            status: "CANCELLED",
            cancelledAt: new Date(),
            cancellationReason: "Cancelled after Stripe refund webhook (full refund)",
          },
          select: { id: true },
        })

        void scheduleAutomationJobsForBookingCancelled(cancelled.id).catch((automationError) => {
          console.error("[WEBHOOK] Failed to schedule cancellation automation jobs:", automationError)
        })
      }

      const merchOrder = await db.merchOrder.findFirst({
        where: { paymentId: payment.id },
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
