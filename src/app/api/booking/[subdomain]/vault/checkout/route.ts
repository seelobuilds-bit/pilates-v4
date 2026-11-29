import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import {
  normalizeCurrencyCode,
  toMinorCurrencyAmount,
} from "@/lib/currency-minor-units"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { currentVaultSubscriptionAccessWhere } from "@/lib/vault-access"
import { isBackupStripeRequestedForStudio } from "@/lib/stripe-payment-processor"
import { paymentLocationScopeKey } from "@/lib/payments/payment-routing"
import {
  ProviderRouteCutoverError, providerRouteCutoverPublicMessage,
  providerRouteCutoverDecision,
} from "@/lib/payments/provider-route-cutover"
import {
  getProviderCheckoutPublicConfiguration,
  getProviderCheckoutService,
  paymentProviderRuntimeEnvironment,
} from "@/lib/payments/provider-platform-runtime"
import {
  ProviderRecurringCheckoutError,
  createProviderRecurringConsentEvidence,
  prepareProviderRecurringCheckoutCustomer,
} from "@/lib/payments/provider-recurring-checkout"
import {
  buildProviderVaultCoursePlan,
  buildProviderVaultSubscriptionPlan,
  hashProviderVaultSettlementPlan,
} from "@/lib/payments/provider-vault-checkout"
import {
  createProviderCustomerSavedMethodConsentEvidence,
  isProviderCustomerSavedMethodConsentRequest,
} from "@/lib/payments/provider-customer-saved-method-consent"
import { prepareProviderCustomerSavedMethodCheckout } from "@/lib/payments/provider-customer-saved-method"
import { resolveCustomerPaymentAttemptKey } from "@/lib/payments/customer-payment-attempt"

const PURCHASE_ATTEMPT_PATTERN = /^[A-Za-z0-9_-]{16,128}$/

function checkoutError(error: unknown) {
  const code =
    error && typeof error === "object" && "code" in error
      ? String(error.code)
      : "VAULT_CHECKOUT_UNAVAILABLE"
  const outcomeUnknown = code === "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN"
  return NextResponse.json(
    {
      error: outcomeUnknown
        ? "The provider may have received this checkout. Do not start another payment; reopen this purchase to check the same attempt."
        : error instanceof Error
          ? error.message
          : "Vault checkout is unavailable",
      code,
    },
    { status: outcomeUnknown ? 409 : 503 }
  )
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json().catch(() => ({}))
    const kind = body?.kind === "SUBSCRIPTION" ? "SUBSCRIPTION" : "COURSE"
    const customerSavedMethodConsentRequested =
      body?.customerSavedMethodConsent !== undefined &&
      body?.customerSavedMethodConsent !== null
    if (
      customerSavedMethodConsentRequested &&
      !isProviderCustomerSavedMethodConsentRequest(
        body?.customerSavedMethodConsent
      )
    ) {
      return NextResponse.json(
        { error: "Accept the save-payment-method option again before continuing" },
        { status: 400 }
      )
    }
    if (kind === "SUBSCRIPTION" && customerSavedMethodConsentRequested) {
      return NextResponse.json(
        {
          error:
            "This purchase already uses the separate recurring-payment authorisation",
        },
        { status: 400 }
      )
    }
    const purchaseAttemptId =
      typeof body?.purchaseAttemptId === "string"
        ? body.purchaseAttemptId.trim()
        : ""
    if (!PURCHASE_ATTEMPT_PATTERN.test(purchaseAttemptId)) {
      return NextResponse.json(
        {
          error: "Refresh this Vault purchase and try again.",
          code: "VAULT_PURCHASE_ATTEMPT_REQUIRED",
        },
        { status: 400 }
      )
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
        stripeCurrency: true,
        backupStripeEnabled: true,
      },
    })
    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json(
        { error: "Please sign in before purchasing Vault access" },
        { status: 401 }
      )
    }
    const disabled = await requireStudioFeatureGate(
      studio.id,
      "vaultEnabled",
      "Vault"
    )
    if (disabled) return disabled

    const client = await db.client.findFirst({
      where: { id: decoded.clientId, studioId: studio.id, isActive: true },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
      },
    })
    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const environment = paymentProviderRuntimeEnvironment()
    const configuredRoutes = await db.paymentRoute.findMany({
      where: {
        studioId: studio.id,
        locationId: null,
        locationScopeKey: paymentLocationScopeKey(null),
        environment,
      },
      select: { purpose: true, currency: true },
    })

    if (kind === "COURSE") {
      const courseId =
        typeof body?.courseId === "string" ? body.courseId.trim() : ""
      const course = await db.vaultCourse.findFirst({
        where: {
          id: courseId,
          studioId: studio.id,
          isPublished: true,
          audience: { in: ["CLIENTS", "ALL"] },
          pricingType: "ONE_TIME",
          price: { gt: 0 },
        },
        select: {
          id: true,
          slug: true,
          title: true,
          price: true,
          currency: true,
          accessType: true,
          accessDays: true,
        },
      })
      if (!course) {
        return NextResponse.json(
          { error: "Paid course is not available" },
          { status: 404 }
        )
      }
      const existingEnrollment = await db.vaultEnrollment.findUnique({
        where: {
          courseId_clientId: { courseId: course.id, clientId: client.id },
        },
        select: { status: true, expiresAt: true },
      })
      if (existingEnrollment) {
        // VaultEnrollment is unique per course/client and carries the exact
        // Payment reference used by refund reconciliation. Never overwrite an
        // older row (even an expired one) after taking a second payment.
        return NextResponse.json(
          {
            error:
              "This course already has an enrollment record. Contact the studio before purchasing it again.",
            code: "VAULT_COURSE_ENTITLEMENT_EXISTS",
          },
          { status: 409 }
        )
      }
      let providerDecision
      try {
        providerDecision = providerRouteCutoverDecision({
          configuredRoutes,
          requiredPurpose: "ON_SESSION",
          preferredCurrency: course.currency,
          emergencyBackupRequested:
            isBackupStripeRequestedForStudio(studio),
        })
      } catch (error) {
        if (error instanceof ProviderRouteCutoverError) {
          return NextResponse.json(
            { error: providerRouteCutoverPublicMessage(error), code: error.code },
            { status: 409 }
          )
        }
        throw error
      }
      if (!providerDecision.useProviderLayer) {
        // There was no historical paid-course Stripe checkout to preserve.
        // Never invent one or route through a platform merchant account.
        return NextResponse.json(
          {
            error:
              "This studio has not enabled secure paid-course checkout yet.",
            code: "VAULT_COURSE_PROVIDER_ROUTE_REQUIRED",
          },
          { status: 409 }
        )
      }
      const currency = providerDecision.currency
      if (currency !== normalizeCurrencyCode(course.currency)) {
        return NextResponse.json(
          {
            error:
              "The course currency does not match this studio's Vault payment route.",
            code: "VAULT_CURRENCY_MISMATCH",
          },
          { status: 409 }
        )
      }
      const amountMinor = toMinorCurrencyAmount(course.price, currency)
      const affiliateCode =
        typeof body?.affiliateCode === "string"
          ? body.affiliateCode.trim()
          : ""
      const affiliate = affiliateCode
        ? await db.vaultAffiliateLink.findFirst({
            where: {
              code: affiliateCode,
              courseId: course.id,
              isActive: true,
            },
            select: { id: true },
          })
        : null
      const plan = buildProviderVaultCoursePlan({
        purchaseAttemptId,
        studioId: studio.id,
        clientId: client.id,
        currency,
        paymentAmountMinor: amountMinor,
        courseId: course.id,
        courseTitle: course.title,
        accessType: course.accessType,
        accessDays: course.accessDays,
        affiliateLinkId: affiliate?.id || null,
      })
      const planHash = hashProviderVaultSettlementPlan(plan)
      const configuration = getProviderCheckoutPublicConfiguration()
      const returnUrl = new URL(
        `/${encodeURIComponent(subdomain)}/vault/${encodeURIComponent(course.slug)}`,
        configuration.checkoutBaseUrl
      )
      const customerSavedMethodConsent = customerSavedMethodConsentRequested
        ? createProviderCustomerSavedMethodConsentEvidence({
            request: body?.customerSavedMethodConsent,
            checkoutBaseUrl: configuration.checkoutBaseUrl,
            source: "web_vault",
            evidence: {
              purchaseKind: "vault_course",
              courseId: course.id,
              locationId: null,
              currency,
              amountMinor,
              providerVaultSettlementPlanHash: planHash,
            },
          })
        : null
      const customerSavedMethods =
        await prepareProviderCustomerSavedMethodCheckout({
          studioId: studio.id,
          client,
          locationId: null,
          currency,
          saveRequested: Boolean(customerSavedMethodConsent),
        })
      const checkoutRequestFingerprint = {
        version: 1,
        purpose: "VAULT_COURSE",
        planHash,
        studioId: studio.id,
        clientId: client.id,
        amountMinor,
        currency,
        customerSavedMethodConsentVersion:
          customerSavedMethodConsent?.version || null,
        customerSavedMethodConsentTermsHash:
          customerSavedMethodConsent?.termsTextHash || null,
      }
      const checkoutOperationKey = await resolveCustomerPaymentAttemptKey({
        studioId: studio.id,
        baseKey: `vault-course:${studio.id}:${client.id}:${purchaseAttemptId}`,
      })
      const started = await getProviderCheckoutService().start({
        studioId: studio.id,
        clientId: client.id,
        locationId: null,
        amountMinor,
        currency,
        description: course.title,
        purpose: "VAULT_COURSE",
        origin: "IN_APP_PURCHASE",
        collectionMethod: "ONLINE",
        operationKey: checkoutOperationKey,
        metadata: {
          purchaseKind: "vault_course",
          courseId: course.id,
          providerVaultSettlementPlanHash: planHash,
        },
        requestFingerprintPayload: checkoutRequestFingerprint,
        clientReturnUrl: returnUrl.toString(),
        clientCancelUrl: returnUrl.toString(),
        environment,
        presentationPreference:
          body?.checkoutPresentation === "EMBEDDED_WEB"
            ? "EMBEDDED_WEB"
            : "HOSTED_REDIRECT",
        savePaymentMethod: Boolean(customerSavedMethodConsent),
        savePaymentMethodFor: customerSavedMethodConsent
          ? "CUSTOMER"
          : undefined,
        expectedProviderAccountId:
          customerSavedMethods?.route.providerAccountId,
        providerCustomerId: customerSavedMethods?.externalCustomerId,
        customerSavedPaymentMethods:
          customerSavedMethods?.savedPaymentMethods || [],
        localMetadata: {
          providerVaultSettlementPlanHash: planHash,
          ...(customerSavedMethodConsent
            ? {
                customerSavedMethodConsent: {
                  version: customerSavedMethodConsent.version,
                  source: customerSavedMethodConsent.source,
                  termsTextHash: customerSavedMethodConsent.termsTextHash,
                  termsUrl: customerSavedMethodConsent.termsUrl,
                  consentedAt:
                    customerSavedMethodConsent.consentedAt.toISOString(),
                  evidence: customerSavedMethodConsent.evidence,
                },
              }
            : {}),
        },
        paymentData: {
          subtotalAmountMinor: amountMinor,
          discountAmountMinor: 0,
          bookingSettlementPlan: plan,
          bookingSettlementPlanHash: planHash,
          initialProviderCustomerRefId:
            customerSavedMethods?.providerCustomerRefId,
        },
      })
      return NextResponse.json({
        checkoutMode: "PROVIDER_CHECKOUT",
        paymentId: started.paymentId,
        checkout: started.checkout,
      })
    }

    const planId = typeof body?.planId === "string" ? body.planId.trim() : ""
    const interval = body?.interval
    if (
      interval !== "monthly" &&
      interval !== "quarterly" &&
      interval !== "yearly"
    ) {
      return NextResponse.json({ error: "Invalid billing interval" }, { status: 400 })
    }
    const vaultPlan = await db.vaultSubscriptionPlan.findFirst({
      where: {
        id: planId,
        studioId: studio.id,
        isActive: true,
        audience: { in: ["CLIENTS", "ALL"] },
      },
      select: {
        id: true,
        name: true,
        currency: true,
        monthlyPrice: true,
        quarterlyPrice: true,
        yearlyPrice: true,
      },
    })
    if (!vaultPlan) {
      return NextResponse.json(
        { error: "Subscription plan not available" },
        { status: 404 }
      )
    }
    const price =
      interval === "monthly"
        ? vaultPlan.monthlyPrice
        : interval === "quarterly"
          ? vaultPlan.quarterlyPrice
          : vaultPlan.yearlyPrice
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
      return NextResponse.json(
        { error: "Paid subscription price is not configured" },
        { status: 400 }
      )
    }
    const existingSubscription = await db.vaultSubscriber.findFirst({
      where: {
        clientId: client.id,
        planId: vaultPlan.id,
        ...currentVaultSubscriptionAccessWhere(),
      },
      select: { id: true },
    })
    if (existingSubscription) {
      return NextResponse.json(
        { error: "You already have this Vault subscription" },
        { status: 409 }
      )
    }
    let providerDecision
    try {
      providerDecision = providerRouteCutoverDecision({
        configuredRoutes,
        requiredPurpose: "ON_SESSION",
        preferredCurrency: vaultPlan.currency,
        emergencyBackupRequested:
          isBackupStripeRequestedForStudio(studio),
      })
    } catch (error) {
      if (error instanceof ProviderRouteCutoverError) {
        return NextResponse.json(
          { error: providerRouteCutoverPublicMessage(error), code: error.code },
          { status: 409 }
        )
      }
      throw error
    }
    if (!providerDecision.useProviderLayer) {
      return NextResponse.json({ checkoutMode: "LEGACY_STRIPE" })
    }
    const currency = providerDecision.currency
    if (currency !== normalizeCurrencyCode(vaultPlan.currency)) {
      return NextResponse.json(
        {
          error:
            "The subscription currency does not match this studio's Vault payment route.",
          code: "VAULT_CURRENCY_MISMATCH",
        },
        { status: 409 }
      )
    }
    const amountMinor = toMinorCurrencyAmount(price, currency)
    const configuration = getProviderCheckoutPublicConfiguration()
    const consent = createProviderRecurringConsentEvidence({
      request: body?.recurringConsent,
      checkoutBaseUrl: configuration.checkoutBaseUrl,
      source: "web_booking",
      evidence: {
        surface: "vault_account",
        planId: vaultPlan.id,
        interval,
        userAgent: request.headers.get("user-agent") || "unknown",
      },
    })
    let recurring
    try {
      recurring = await prepareProviderRecurringCheckoutCustomer({
        studioId: studio.id,
        client,
        locationId: null,
        currency,
        presentationPreference:
          body?.checkoutPresentation === "EMBEDDED_WEB"
            ? "EMBEDDED_WEB"
            : "HOSTED_REDIRECT",
      })
    } catch (error) {
      if (error instanceof ProviderRecurringCheckoutError) {
        return NextResponse.json(
          { error: error.message, code: error.code },
          { status: 409 }
        )
      }
      throw error
    }
    const settlementPlan = buildProviderVaultSubscriptionPlan({
      purchaseAttemptId,
      studioId: studio.id,
      clientId: client.id,
      currency,
      paymentAmountMinor: amountMinor,
      planId: vaultPlan.id,
      planName: vaultPlan.name,
      interval,
      recurringConsentVersion: consent.version,
      recurringConsentTermsTextHash: consent.termsTextHash,
    })
    const settlementPlanHash = hashProviderVaultSettlementPlan(settlementPlan)
    const returnUrl = new URL(
      `/${encodeURIComponent(subdomain)}/account`,
      configuration.checkoutBaseUrl
    )
    returnUrl.searchParams.set("payment_view", "vault")
    if (recurring.requiresPostPaymentSetup) {
      returnUrl.searchParams.set("recurring_setup", "required")
    }
    const persistedConsent = {
      ...consent,
      consentedAt: consent.consentedAt.toISOString(),
    }
    const checkoutRequestFingerprint = {
      version: 1,
      purpose: "VAULT_PLAN_ACCESS",
      settlementPlanHash,
      providerAccountId: recurring.route.providerAccountId,
      providerCustomerRefId: recurring.providerCustomerRefId,
      studioId: studio.id,
      clientId: client.id,
      amountMinor,
      currency,
    }
    const checkoutOperationKey = await resolveCustomerPaymentAttemptKey({
      studioId: studio.id,
      baseKey: `vault-plan:${studio.id}:${client.id}:${purchaseAttemptId}`,
    })
    const started = await getProviderCheckoutService().start({
      studioId: studio.id,
      clientId: client.id,
      locationId: null,
      amountMinor,
      currency,
      description: `${vaultPlan.name} - ${interval}`,
      purpose: "VAULT_PLAN_ACCESS",
      origin: "IN_APP_PURCHASE",
      collectionMethod: "ONLINE",
      operationKey: checkoutOperationKey,
      metadata: {
        purchaseKind: "vault_subscription",
        planId: vaultPlan.id,
        providerVaultSettlementPlanHash: settlementPlanHash,
      },
      requestFingerprintPayload: checkoutRequestFingerprint,
      clientReturnUrl: returnUrl.toString(),
      clientCancelUrl: returnUrl.toString(),
      environment,
      presentationPreference:
        body?.checkoutPresentation === "EMBEDDED_WEB"
          ? "EMBEDDED_WEB"
          : "HOSTED_REDIRECT",
      savePaymentMethod: recurring.checkoutCanSavePaymentMethod,
      storedCredentialUsage: recurring.checkoutCanSavePaymentMethod
        ? "RECURRING"
        : undefined,
      expectedProviderAccountId: recurring.route.providerAccountId,
      providerCustomerId: recurring.externalCustomerId,
      localMetadata: {
        providerVaultSettlementPlanHash: settlementPlanHash,
        recurringConsent: persistedConsent,
        recurringAcquisition: {
          version: 1,
          checkoutCanSavePaymentMethod:
            recurring.checkoutCanSavePaymentMethod,
          requiresPostPaymentSetup: recurring.requiresPostPaymentSetup,
          setupRouteId: recurring.setupRoute.routeId,
        },
      },
      paymentData: {
        subtotalAmountMinor: amountMinor,
        discountAmountMinor: 0,
        bookingSettlementPlan: settlementPlan,
        bookingSettlementPlanHash: settlementPlanHash,
        initialProviderCustomerRefId: recurring.providerCustomerRefId,
      },
    })
    return NextResponse.json({
      checkoutMode: "PROVIDER_CHECKOUT",
      paymentId: started.paymentId,
      checkout: started.checkout,
    })
  } catch (error) {
    console.error("Vault provider checkout failed:", error)
    return checkoutError(error)
  }
}
