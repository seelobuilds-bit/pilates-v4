import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  findCompetingMembershipPlanForOffer,
  hashMembershipArrangementSettlementPlan,
  loadMembershipArrangementByToken,
  settlementPlanFromArrangement,
} from "@/lib/payments/membership-arrangement"
import {
  getProviderCheckoutPublicConfiguration,
  getProviderCheckoutService,
  paymentProviderRuntimeEnvironment,
} from "@/lib/payments/provider-platform-runtime"
import {
  createProviderRecurringConsentEvidence,
  prepareProviderRecurringCheckoutCustomer,
} from "@/lib/payments/provider-recurring-checkout"
import {
  createProviderCustomerSavedMethodConsentEvidence,
} from "@/lib/payments/provider-customer-saved-method-consent"
import { prepareProviderCustomerSavedMethodCheckout } from "@/lib/payments/provider-customer-saved-method"
import { buildPaymentOperationKey } from "@/lib/payments/payment-operations"
import { membershipArrangementCheckoutAccess } from "@/lib/payments/membership-arrangement-checkout-access"
import {
  buildPublicRateLimitKey,
  checkPublicRateLimit,
  isSameOriginPost,
} from "@/lib/public-request-security"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  if (!isSameOriginPost(request)) {
    return NextResponse.json({ error: "Request origin is not allowed." }, { status: 403 })
  }
  const limit = checkPublicRateLimit({
    key: buildPublicRateLimitKey("membership-arrangement-checkout", request),
    limit: 12,
    windowMs: 15 * 60_000,
  })
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    )
  }
  try {
    const { token } = await params
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null
    const arrangement = await loadMembershipArrangementByToken(token)
    if (!arrangement) {
      return NextResponse.json({ error: "This membership link is not valid." }, { status: 404 })
    }
    if (["EXPIRED", "CANCELLED"].includes(arrangement.status)) {
      return NextResponse.json(
        { error: "This membership link has expired. Ask the studio for a new one." },
        { status: 410 }
      )
    }
    if (arrangement.status === "COMPLETED" || arrangement.status === "MANUAL_REVIEW") {
      return NextResponse.json(
        { completed: true, status: arrangement.status },
        { headers: { "Cache-Control": "no-store" } }
      )
    }
    const checkoutAccess = membershipArrangementCheckoutAccess({
      arrangementStatus: arrangement.status,
      paymentStatus: arrangement.payment?.status || null,
      paymentOperationStatus:
        arrangement.payment?.paymentOperations[0]?.status || null,
    })
    if (checkoutAccess === "WAIT_FOR_REVIEW") {
      return NextResponse.json(
        {
          error:
            "This payment is already being confirmed. Please do not pay again while the studio checks it.",
        },
        { status: 409, headers: { "Cache-Control": "no-store" } }
      )
    }
    if (checkoutAccess === "CLOSED") {
      return NextResponse.json(
        { error: "This membership payment cannot be started." },
        { status: 409 }
      )
    }
    const configuration = getProviderCheckoutPublicConfiguration()
    const plan = settlementPlanFromArrangement(arrangement)
    const planHash = hashMembershipArrangementSettlementPlan(plan)
    if (plan.existingPlanId) {
      const currentOldPlan = await db.clientBookingPlan.findFirst({
        where: {
          id: plan.existingPlanId,
          studioId: plan.studioId,
          clientId: plan.clientId,
          kind: "MEMBERSHIP",
        },
        select: { updatedAt: true },
      })
      if (
        !currentOldPlan ||
        currentOldPlan.updatedAt.toISOString() !== plan.existingPlanUpdatedAt
      ) {
        await db.membershipArrangement.updateMany({
          where: { id: arrangement.id, status: { in: ["READY", "OPENED"] } },
          data: { status: "CANCELLED", cancelledAt: new Date() },
        })
        return NextResponse.json(
          {
            error:
              "The existing membership changed after this link was prepared. No payment was started; ask the studio for a fresh link.",
          },
          { status: 409 }
        )
      }
    }
    // The paid link can only create the membership if no other live copy of
    // it exists, so check that before taking the customer's money, not after.
    if (checkoutAccess === "START" && plan.action !== "COLLECT_HISTORIC_ONLY") {
      const competingPlan = await findCompetingMembershipPlanForOffer(db, {
        studioId: plan.studioId,
        clientId: plan.clientId,
        replacingPlanId: plan.existingPlanId,
        offer: {
          offerId: plan.offerId,
          locationId: plan.locationId,
          currency: plan.currency,
          amountMinor: plan.membershipAmountMinor,
          creditsPerInterval: plan.creditsPerInterval,
          billingInterval: plan.billingInterval,
          billingIntervalCount: plan.billingIntervalCount,
        },
      })
      if (competingPlan) {
        await db.membershipArrangement.updateMany({
          where: { id: arrangement.id, status: { in: ["READY", "OPENED"] } },
          data: { status: "CANCELLED", cancelledAt: new Date() },
        })
        return NextResponse.json(
          {
            error:
              "This membership is already on your account. No payment was started; ask the studio for a fresh link.",
          },
          { status: 409 }
        )
      }
    }
    const returnUrl = new URL(
      `/membership/arrangement/${encodeURIComponent(token)}`,
      configuration.checkoutBaseUrl
    )
    returnUrl.searchParams.set("payment_return", "membership")

    const restartsMembership = arrangement.action !== "COLLECT_HISTORIC_ONLY"
    const recurring = restartsMembership
      ? {
          consent: createProviderRecurringConsentEvidence({
            request: body?.recurringConsent,
            checkoutBaseUrl: configuration.checkoutBaseUrl,
            source: "membership_arrangement",
            evidence: {
              membershipArrangementId: arrangement.id,
              membershipArrangementPlanHash: planHash,
              offerId: arrangement.offerId,
              locationId: arrangement.locationId,
              currency: arrangement.currency,
              amountMinor: arrangement.totalAmountMinor,
              renewalAmountMinor: arrangement.membershipAmountMinor,
              creditsPerInterval: arrangement.creditsPerInterval,
              startsAt: arrangement.startsAt.toISOString(),
              nextChargeAt: arrangement.nextChargeAt.toISOString(),
            },
          }),
          customer: await prepareProviderRecurringCheckoutCustomer({
            studioId: arrangement.studioId,
            client: arrangement.client,
            locationId: arrangement.locationId,
            currency: arrangement.currency,
            presentationPreference: "EMBEDDED_WEB",
          }),
        }
      : null

    const saveHistoricCard =
      !restartsMembership && body?.savePaymentMethod !== false
    const historicSavedMethodConsent = saveHistoricCard
      ? createProviderCustomerSavedMethodConsentEvidence({
          request: body?.savedMethodConsent,
          checkoutBaseUrl: configuration.checkoutBaseUrl,
          source: "membership_arrangement",
          evidence: {
            membershipArrangementId: arrangement.id,
            membershipArrangementPlanHash: planHash,
            locationId: arrangement.locationId,
            currency: arrangement.currency,
            amountMinor: arrangement.totalAmountMinor,
          },
        })
      : null
    const historicCustomer = !restartsMembership
      ? await prepareProviderCustomerSavedMethodCheckout({
          studioId: arrangement.studioId,
          client: arrangement.client,
          locationId: arrangement.locationId,
          currency: arrangement.currency,
          saveRequested: saveHistoricCard,
        })
      : null

    const started = await getProviderCheckoutService().start({
      studioId: arrangement.studioId,
      clientId: arrangement.clientId,
      locationId: arrangement.locationId,
      amountMinor: arrangement.totalAmountMinor,
      currency: arrangement.currency,
      description: `${arrangement.offerLabel} - ${arrangement.location.name}`,
      purpose: "MEMBERSHIP_ARRANGEMENT",
      origin: "MEMBERSHIP",
      collectionMethod: "ONLINE",
      operationKey: buildPaymentOperationKey({
        type: "membership-arrangement",
        studioId: arrangement.studioId,
        resourceId: arrangement.id,
      }),
      metadata: {
        membershipArrangementId: arrangement.id,
        membershipArrangementPlanHash: planHash,
        ...(recurring
          ? {
              recurringConsentVersion: String(recurring.consent.version),
              recurringConsentTermsHash: recurring.consent.termsTextHash,
            }
          : {}),
      },
      requestFingerprintPayload: {
        version: 1,
        purpose: "membership_arrangement",
        membershipArrangementId: arrangement.id,
        planHash,
        studioId: arrangement.studioId,
        clientId: arrangement.clientId,
        locationId: arrangement.locationId,
        amountMinor: arrangement.totalAmountMinor,
        currency: arrangement.currency,
        recurringConsentVersion: recurring?.consent.version || null,
        recurringConsentTermsHash: recurring?.consent.termsTextHash || null,
        savedMethodConsentVersion: historicSavedMethodConsent?.version || null,
        savedMethodConsentTermsHash:
          historicSavedMethodConsent?.termsTextHash || null,
      },
      clientReturnUrl: returnUrl.toString(),
      clientCancelUrl: returnUrl.toString(),
      environment: paymentProviderRuntimeEnvironment(),
      presentationPreference: "EMBEDDED_WEB",
      savePaymentMethod:
        recurring?.customer.checkoutCanSavePaymentMethod === true ||
        saveHistoricCard,
      savePaymentMethodFor: recurring ? "MERCHANT" : saveHistoricCard ? "CUSTOMER" : undefined,
      storedCredentialUsage:
        recurring?.customer.checkoutCanSavePaymentMethod === true
          ? "RECURRING"
          : undefined,
      expectedProviderAccountId:
        recurring?.customer.route.providerAccountId ||
        historicCustomer?.route.providerAccountId,
      providerCustomerId:
        recurring?.customer.externalCustomerId ||
        historicCustomer?.externalCustomerId,
      customerSavedPaymentMethods:
        historicCustomer?.savedPaymentMethods || [],
      localMetadata: {
        version: 1,
        membershipArrangementId: arrangement.id,
        membershipArrangementPlanHash: planHash,
        ...(recurring
          ? {
              recurringConsent: {
                version: recurring.consent.version,
                source: recurring.consent.source,
                termsTextHash: recurring.consent.termsTextHash,
                termsUrl: recurring.consent.termsUrl,
                consentedAt: recurring.consent.consentedAt.toISOString(),
                evidence: recurring.consent.evidence,
              },
              recurringAcquisition: {
                version: 1,
                checkoutCanSavePaymentMethod:
                  recurring.customer.checkoutCanSavePaymentMethod,
                requiresPostPaymentSetup:
                  recurring.customer.requiresPostPaymentSetup,
                setupRouteId: recurring.customer.setupRoute.routeId,
              },
            }
          : {}),
        ...(historicSavedMethodConsent
          ? {
              customerSavedMethodConsent: {
                version: historicSavedMethodConsent.version,
                source: historicSavedMethodConsent.source,
                termsTextHash: historicSavedMethodConsent.termsTextHash,
                termsUrl: historicSavedMethodConsent.termsUrl,
                consentedAt:
                  historicSavedMethodConsent.consentedAt.toISOString(),
                evidence: historicSavedMethodConsent.evidence,
              },
            }
          : {}),
      },
      paymentData: {
        subtotalAmountMinor: arrangement.totalAmountMinor,
        discountAmountMinor: 0,
        bookingSettlementPlan: plan as unknown as Prisma.InputJsonValue,
        bookingSettlementPlanHash: planHash,
        initialProviderCustomerRefId:
          recurring?.customer.providerCustomerRefId ||
          historicCustomer?.providerCustomerRefId,
      },
    })
    const linked = await db.membershipArrangement.updateMany({
      where: {
        id: arrangement.id,
        status: { in: ["READY", "OPENED", "PROCESSING"] },
        OR: [{ paymentId: null }, { paymentId: started.paymentId }],
      },
      data: {
        status: "PROCESSING",
        paymentId: started.paymentId,
        checkoutStartedAt: new Date(),
      },
    })
    if (linked.count !== 1) {
      const exact = await db.membershipArrangement.findFirst({
        where: { id: arrangement.id, paymentId: started.paymentId },
        select: { status: true },
      })
      if (exact?.status === "COMPLETED" || exact?.status === "MANUAL_REVIEW") {
        return NextResponse.json(
          { completed: true, status: exact.status },
          { headers: { "Cache-Control": "no-store" } }
        )
      }
      throw new Error(
        "This membership link changed while payment was starting. Do not pay again."
      )
    }
    return NextResponse.json(
      { checkout: started.checkout, paymentId: started.paymentId },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    console.error("Membership arrangement checkout failed", error)
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Secure membership payment could not be started",
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    )
  }
}
