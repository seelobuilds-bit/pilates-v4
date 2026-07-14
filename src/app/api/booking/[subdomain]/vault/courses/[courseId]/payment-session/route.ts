import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"
import {
  buildPaymentOperationKey,
  createPaymentOperationReservation,
  type JsonValue,
} from "@/lib/payments/operations"
import { PAYMENT_PROVIDER_RYFT } from "@/lib/payments/provider"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import {
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntimeForRoute,
  resolveStripePaymentRoute,
  verifyStripePaymentRouteCanCharge,
} from "@/lib/stripe-payment-processor"
import { resolveRyftPaymentRoute } from "@/lib/ryft-payment-routing"
import {
  buildRyftInitialRecurringDetail,
  createRyftPaymentSessionForReservedPayment,
  type RyftCheckoutContext,
} from "@/lib/ryft-payment-service"
import {
  buildNextVaultBillingDate,
  canReactivateVaultEnrollment,
  vaultCoursePurchaseLockKey,
  type VaultPaymentCheckoutContext,
} from "@/lib/commerce-payment-fulfillment"
import { readRyftCheckoutContext } from "@/lib/ryft-payment-safety"

function jsonValue(value: unknown) {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue & JsonValue
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string; courseId: string }> }
) {
  try {
    const { subdomain, courseId } = await params
    const body = await request.json().catch(() => ({}))
    const affiliateCode =
      typeof body?.affiliateCode === "string" && body.affiliateCode.trim()
        ? body.affiliateCode.trim()
        : null

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
        paymentProvider: true,
        stripeAccountId: true,
        stripeChargesEnabled: true,
        backupStripeEnabled: true,
        stripePayoutsEnabled: true,
        stripeOnboardingComplete: true,
        stripeCurrency: true,
        multiStripeAccountsAllowed: true,
        multiStripeAccountsEnabled: true,
        stripeAccounts: {
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            id: true,
            label: true,
            stripeAccountId: true,
            currency: true,
            locationId: true,
            isDefault: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            onboardingComplete: true,
            disabledAt: true,
            status: true,
          },
        },
      },
    })
    if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

    const disabled = await requireStudioFeatureGate(studio.id, "vaultEnabled", "Vault")
    if (disabled) return disabled

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Please sign in before purchasing this course" }, { status: 401 })
    }

    const [client, course, existingEnrollment] = await Promise.all([
      db.client.findFirst({
        where: { id: decoded.clientId, studioId: studio.id, isActive: true },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          stripeCustomerId: true,
        },
      }),
      db.vaultCourse.findFirst({
        where: { id: courseId, studioId: studio.id, isPublished: true },
        select: {
          id: true,
          title: true,
          slug: true,
          pricingType: true,
          price: true,
          currency: true,
          subscriptionPrice: true,
          subscriptionInterval: true,
          accessType: true,
          accessDays: true,
          affiliateCommission: true,
        },
      }),
      db.vaultEnrollment.findUnique({
        where: { courseId_clientId: { courseId, clientId: decoded.clientId } },
        select: { id: true, status: true, subscriptionStatus: true, expiresAt: true },
      }),
    ])
    if (!client) return NextResponse.json({ error: "Client not found" }, { status: 404 })
    if (!course) return NextResponse.json({ error: "Course not found" }, { status: 404 })
    if (existingEnrollment && !canReactivateVaultEnrollment(existingEnrollment)) {
      return NextResponse.json({ error: "You are already enrolled in this course" }, { status: 409 })
    }
    if (course.pricingType === "FREE") {
      return NextResponse.json({ error: "This course does not require payment" }, { status: 400 })
    }
    if (course.pricingType === "BUNDLE") {
      return NextResponse.json({ error: "This course is only available through its bundle" }, { status: 400 })
    }
    if (course.pricingType === "SUBSCRIPTION" && !course.subscriptionInterval) {
      return NextResponse.json({ error: "Course subscription interval is not configured" }, { status: 400 })
    }

    const affiliateLink = affiliateCode
      ? await db.vaultAffiliateLink.findFirst({
          where: { code: affiliateCode, courseId: course.id, isActive: true },
          select: { id: true },
        })
      : null
    const price =
      course.pricingType === "SUBSCRIPTION"
        ? course.subscriptionPrice ?? course.price
        : course.price
    if (!Number.isFinite(price) || price <= 0) {
      return NextResponse.json({ error: "Course price is not configured" }, { status: 400 })
    }

    const provider = resolvePaymentProviderForStudio(studio)
    const ryftRoute =
      provider === PAYMENT_PROVIDER_RYFT
        ? await resolveRyftPaymentRoute({
            studioId: studio.id,
            ...(course.currency ? { currency: course.currency } : {}),
          })
        : null
    const currency = normalizeCurrencyCode(
      course.currency || ryftRoute?.currency || studio.stripeCurrency
    )
    const amountMinor = toMinorCurrencyAmount(price, currency)
    const now = new Date()
    const nextBillingDate =
      course.pricingType === "SUBSCRIPTION"
        ? buildNextVaultBillingDate(course.subscriptionInterval, now)
        : null
    const context: VaultPaymentCheckoutContext = {
      kind: "vault_course",
      courseId: course.id,
      studioId: studio.id,
      clientId: client.id,
      affiliateLinkId: affiliateLink?.id || null,
      pricingType: course.pricingType,
      accessType: course.accessType,
      accessDays: course.accessDays,
      subscriptionInterval: course.subscriptionInterval,
      nextBillingDate: nextBillingDate?.toISOString() || null,
      requiresStoredCredential: course.pricingType === "SUBSCRIPTION",
    }
    const ryftCheckoutContext: RyftCheckoutContext = {
      ...context,
      storedCredentialUsage:
        course.pricingType === "SUBSCRIPTION" ? "RECURRING" : undefined,
      consentSource:
        course.pricingType === "SUBSCRIPTION"
          ? "vault_course_subscription_checkout"
          : undefined,
    }
    const origin = request.nextUrl.origin
    if (course.pricingType === "SUBSCRIPTION" && provider !== PAYMENT_PROVIDER_RYFT) {
      return NextResponse.json(
        {
          error:
            "Course subscriptions are unavailable until this studio completes Ryft recurring-payment setup",
        },
        { status: 400 }
      )
    }

    if (provider === PAYMENT_PROVIDER_RYFT) {
      if (amountMinor < 30) {
        return NextResponse.json(
          { error: "Ryft requires a course price of at least 30 minor currency units" },
          { status: 400 }
        )
      }
      if (!ryftRoute) throw new Error("Ryft payment routing is unavailable")
      const route = ryftRoute
      const reservation = await db.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${vaultCoursePurchaseLockKey({
            studioId: studio.id,
            courseId: course.id,
            clientId: client.id,
          })}))::text AS "lock"`
        )

        const lockedEnrollment = await tx.vaultEnrollment.findUnique({
          where: { courseId_clientId: { courseId: course.id, clientId: client.id } },
          select: { id: true, status: true, subscriptionStatus: true, expiresAt: true },
        })
        if (lockedEnrollment && !canReactivateVaultEnrollment(lockedEnrollment)) {
          return { kind: "ENROLLED" as const, payment: null }
        }

        const existing = await tx.payment.findFirst({
          where: {
            studioId: studio.id,
            clientId: client.id,
            status: { in: ["PENDING", "PROCESSING", "SUCCEEDED"] },
            AND: [
              { checkoutContext: { path: ["kind"], equals: "vault_course" } },
              { checkoutContext: { path: ["courseId"], equals: course.id } },
            ],
          },
          orderBy: { createdAt: "desc" },
        })
        if (existing?.status === "SUCCEEDED") {
          return { kind: "FINALIZING" as const, payment: existing }
        }
        if (existing) {
          const reusable =
            existing.provider === "RYFT" &&
            existing.providerAccountScopeId === route.accountScopeId &&
            Math.trunc(existing.amount) === amountMinor &&
            normalizeCurrencyCode(existing.currency) === currency
          return reusable
            ? { kind: "PAYMENT" as const, payment: existing }
            : { kind: "CONFLICT" as const, payment: existing }
        }

        const payment = await tx.payment.create({
          data: {
            amount: amountMinor,
            currency,
            status: "PENDING",
            provider: "RYFT",
            providerAccountScopeId: route.accountScopeId,
            checkoutContext: jsonValue(ryftCheckoutContext),
            description: `Vault course: ${course.title}`,
            origin: "IN_APP_PURCHASE",
            collectionMethod: "ONLINE",
            studioId: studio.id,
            clientId: client.id,
          },
        })
        return { kind: "PAYMENT" as const, payment }
      })
      if (reservation.kind === "ENROLLED") {
        return NextResponse.json(
          { error: "You are already enrolled in this course" },
          { status: 409 }
        )
      }
      if (reservation.kind === "FINALIZING") {
        return NextResponse.json(
          {
            error: "Your previous course payment is being finalized",
            paymentId: reservation.payment.id,
          },
          { status: 409 }
        )
      }
      if (reservation.kind === "CONFLICT") {
        return NextResponse.json(
          {
            error:
              "An earlier course checkout is still open under different payment terms. Wait for it to finish before trying again.",
            paymentId: reservation.payment.id,
          },
          { status: 409 }
        )
      }
      const payment = reservation.payment
      const reservedContext = readRyftCheckoutContext(payment.checkoutContext)
      const reservedNextBillingDate =
        typeof reservedContext.nextBillingDate === "string"
          ? new Date(reservedContext.nextBillingDate)
          : null
      try {
        const checkout = await createRyftPaymentSessionForReservedPayment({
          paymentId: payment.id,
          studioId: studio.id,
          client,
          route,
          amountMinor,
          currency,
          description: `Vault course: ${course.title}`,
          checkoutContext: reservedContext,
          paymentType: course.pricingType === "SUBSCRIPTION" ? "Recurring" : "Standard",
          rebillingDetail:
            course.pricingType === "SUBSCRIPTION" &&
            reservedNextBillingDate &&
            !Number.isNaN(reservedNextBillingDate.getTime())
              ? buildRyftInitialRecurringDetail({
                  intervalStart: payment.createdAt,
                  intervalEnd: reservedNextBillingDate,
                })
              : undefined,
          returnUrl: `${origin}/${subdomain}/vault/${course.slug}`,
          storedCredentialUsage: course.pricingType === "SUBSCRIPTION" ? "RECURRING" : undefined,
        })
        return NextResponse.json({
          provider: "RYFT",
          paymentType: checkout.paymentType,
          clientSecret: checkout.clientSecret,
          paymentSessionId: checkout.paymentSession.id,
          providerPaymentSessionId: checkout.paymentSession.id,
          paymentId: payment.id,
          publicKey: route.publicKey,
          accountId: route.providerAccountId,
          merchantName: studio.name,
          merchantCountryCode: route.country || undefined,
          amount: amountMinor,
          currency,
        })
      } catch (error) {
        const operation = await db.paymentOperation.findFirst({
          where: { paymentId: payment.id, provider: "RYFT", type: "CREATE_PAYMENT" },
          orderBy: { createdAt: "desc" },
          select: { status: true },
        })
        const ambiguous = operation && ["IN_PROGRESS", "RETRYABLE_FAILED", "SUCCEEDED"].includes(operation.status)
        await db.payment.update({
          where: { id: payment.id },
          data: {
            status: ambiguous ? "PROCESSING" : "FAILED",
            failureMessage: error instanceof Error ? error.message : "Ryft initialization failed",
          },
        })
        if (ambiguous) {
          return NextResponse.json(
            {
              error: "Payment initialization is being reconciled. Do not start another purchase.",
              paymentId: payment.id,
            },
            { status: 503 }
          )
        }
        throw error
      }
    }

    const route = resolveStripePaymentRoute(studio, { currency })
    await verifyStripePaymentRouteCanCharge(route)
    const runtime = getStripeRuntimeForRoute(route)
    const stripeCustomerId = await ensureStripeCustomerForRuntime({
      runtime,
      legacyStudioStripeAccountId: studio.stripeAccountId,
      client: { ...client, studioId: studio.id },
    })
    const operationKey = buildPaymentOperationKey({
      type: "vault-payment-create",
      studioId: studio.id,
      resourceId: `${course.id}:${client.id}`,
      sequence: Date.now(),
    })
    const reservation = createPaymentOperationReservation({
      provider: "STRIPE",
      accountScopeId: route.accountScopeId,
      operationKey,
      request: { amountMinor, currency, context: jsonValue(context) },
    })
    const payment = await db.payment.create({
      data: {
        amount: amountMinor,
        currency,
        status: "PENDING",
        provider: "STRIPE",
        providerAccountScopeId: route.accountScopeId,
        providerCustomerId: stripeCustomerId,
          checkoutContext: context,
        description: `Vault course: ${course.title}`,
        origin: "IN_APP_PURCHASE",
        collectionMethod: "ONLINE",
        stripeConnectedAccountId: route.accountScopeId,
        stripeProcessor: route.processor,
        studioId: studio.id,
        clientId: client.id,
        providerOperations: {
          create: {
            provider: "STRIPE",
            accountScopeId: reservation.accountScopeId,
            operationKey: reservation.operationKey,
            type: "CREATE_PAYMENT",
            status: "IN_PROGRESS",
            requestFingerprint: reservation.requestFingerprint,
            amountMinor,
            currency,
            attemptCount: 1,
            lastAttemptAt: new Date(),
            studioId: studio.id,
          },
        },
      },
    })
    try {
      const intent = await runtime.stripe.paymentIntents.create(
        {
          amount: amountMinor,
          currency,
          customer: stripeCustomerId,
          automatic_payment_methods: { enabled: true, allow_redirects: "never" },
          setup_future_usage: course.pricingType === "SUBSCRIPTION" ? "off_session" : undefined,
          metadata: {
            source: "vault_course_checkout",
            paymentId: payment.id,
            studioId: studio.id,
            clientId: client.id,
            courseId: course.id,
            ...getStripeMetadata(route.processor),
          },
        },
        getStripeRequestOptions(runtime, { idempotencyKey: `vault-payment:${payment.id}` })
      )
      if (!intent.client_secret) throw new Error("Stripe did not return a client secret")
      await db.$transaction([
        db.payment.update({
          where: { id: payment.id },
          data: {
            stripePaymentIntentId: intent.id,
            providerPaymentSessionId: intent.id,
          },
        }),
        db.paymentOperation.update({
          where: {
            provider_accountScopeId_operationKey: {
              provider: "STRIPE",
              accountScopeId: reservation.accountScopeId,
              operationKey: reservation.operationKey,
            },
          },
          data: {
            status: "SUCCEEDED",
            providerResourceId: intent.id,
            completedAt: new Date(),
          },
        }),
      ])
      return NextResponse.json({
        provider: "STRIPE",
        clientSecret: intent.client_secret,
        paymentIntentId: intent.id,
        paymentId: payment.id,
        publishableKey: runtime.publishableKey,
        connectedAccountId: runtime.connectedAccountId,
        amount: amountMinor,
        currency,
      })
    } catch (error) {
      await db.$transaction([
        db.payment.update({
          where: { id: payment.id },
          data: {
            status: "PROCESSING",
            failureMessage: error instanceof Error ? error.message : "Stripe initialization failed",
          },
        }),
        db.paymentOperation.update({
          where: {
            provider_accountScopeId_operationKey: {
              provider: "STRIPE",
              accountScopeId: reservation.accountScopeId,
              operationKey: reservation.operationKey,
            },
          },
          data: {
            status: "RETRYABLE_FAILED",
            lastErrorMessage: error instanceof Error ? error.message : "Stripe initialization failed",
          },
        }),
      ])
      throw error
    }
  } catch (error) {
    console.error("Failed to create Vault payment session:", error)
    const message = error instanceof Error ? error.message : "Failed to initialize payment"
    const status = /sign in/i.test(message) ? 401 : /not found/i.test(message) ? 404 : /already enrolled/i.test(message) ? 409 : /not configured|not available|does not require|only available|unsupported/i.test(message) ? 400 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
