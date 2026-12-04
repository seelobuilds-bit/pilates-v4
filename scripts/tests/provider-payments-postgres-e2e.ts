import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { db } from "../../src/lib/db"
import {
  buildBookingSettlementPlan,
  hashBookingSettlementPlan,
} from "../../src/lib/booking-payment-settlement"
import {
  executeReservedPaymentRefund,
  reconcileProviderNeutralRefundEvent,
  reservePaymentRefundAttempt,
} from "../../src/lib/payment-refund-service"
import { resolveMembershipBillingPeriodEnd } from "../../src/lib/membership-dunning"
import type { PaymentProviderAdapter } from "../../src/lib/payments/provider-adapter"
import {
  configurePaymentProviderRuntimeForTests,
  resetPaymentProviderAccountRuntimeForTests,
} from "../../src/lib/payments/provider-account-runtime"
import type { ProviderCredentialVaultPort } from "../../src/lib/payments/provider-account-service"
import { finalizeGenericBookingCheckout } from "../../src/lib/payments/provider-booking-finalization"
import {
  buildProviderCreditPurchasePlan,
  finalizeGenericCreditCheckout,
  hashProviderCreditPurchasePlan,
} from "../../src/lib/payments/provider-credit-purchase"
import {
  getProviderCheckoutRefreshService,
  getProviderCheckoutService,
  resetPaymentProviderPlatformRuntimeForTests,
} from "../../src/lib/payments/provider-platform-runtime"
import {
  loadProviderCheckoutOperation,
  recordProviderPaymentOperationOutcome,
} from "../../src/lib/payments/payment-operation-service"
import { ProviderCheckoutRefreshError } from "../../src/lib/payments/provider-checkout-refresh-service"
import { processProviderPaymentReconciliation } from "../../src/lib/payments/provider-reconciliation-worker"
import { PaymentProviderRegistry } from "../../src/lib/payments/provider-registry"
import {
  createProviderRecurringConsentEvidence,
  prepareProviderRecurringCheckoutCustomer,
} from "../../src/lib/payments/provider-recurring-checkout"
import {
  chargeProviderNeutralMembershipPeriod,
  createVerifiedProviderBillingAgreement,
  recordVerifiedStoredPaymentAuthority,
  settleSucceededProviderNeutralMembershipRenewalOperation,
} from "../../src/lib/payments/provider-recurring-billing-service"
import {
  confirmProviderPlanPaymentMethodRecovery,
  prepareProviderPlanPaymentMethodRecovery,
} from "../../src/lib/payments/provider-plan-payment-method-recovery"
import { providerInitialRecurringSetupPlaceholderMatches } from "../../src/lib/payments/provider-initial-recurring-setup"
import { triggerProviderNeutralPackAutoRenew } from "../../src/lib/payments/provider-pack-recurring-billing-service"
import { settleTerminalProviderCheckout } from "../../src/lib/payments/provider-checkout-fulfillment"
import {
  buildProviderStoreOrderPlan,
  hashProviderStoreOrderPlan,
} from "../../src/lib/payments/provider-store-order"
import {
  processDueProviderNeutralVaultRebilling,
  settleSucceededProviderVaultRenewal,
} from "../../src/lib/payments/provider-vault-recurring-billing-service"
import { buildProviderPaymentReport } from "../../src/lib/payments/provider-reporting"
import {
  activateStudioPaymentRoute,
  resolvePaymentRouteFromDatabase,
} from "../../src/lib/payments/payment-routing-service"
import {
  executeProviderAccountTransition,
  previewProviderAccountTransition,
} from "../../src/lib/payments/provider-switch-operation-service"
import { fingerprintProviderSetupMetadata } from "../../src/lib/payments/provider-types"
import type {
  PaymentProviderCapability,
  PaymentProviderName,
  ProviderExecutionContext,
  ProviderPaymentMethodSetupRequest,
  ProviderPaymentMethodSetupVerification,
  ProviderPaymentRequest,
  ProviderPaymentResult,
  ProviderRefundRequest,
} from "../../src/lib/payments/provider-types"
import { processProviderWebhookInbox } from "../../src/lib/payments/provider-webhook-worker"
import {
  PROVIDER_SETTLEMENT_RETRY_REQUIRED,
  providerSettlementRetryAt,
} from "../../src/lib/payments/provider-settlement-retry"
import { reserveVariantStock } from "../../src/lib/store/inventory-reservations"
import { buildVaultPaymentReference } from "../../src/lib/vault-subscription-safety"

const CAPABILITIES = [
  "ACCOUNT_CONNECTION",
  "ACCOUNT_HEALTH",
  "HOSTED_CHECKOUT",
  "EMBEDDED_CHECKOUT",
  "PAYMENTS",
  "FULL_REFUNDS",
  "PARTIAL_REFUNDS",
  "CUSTOMERS",
  "SAVED_PAYMENT_METHODS",
  "OFF_SESSION_PAYMENTS",
  "WEBHOOKS",
  "PAYMENT_RECONCILIATION",
] as const satisfies readonly PaymentProviderCapability[]

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 24)
}

class FakeProviderAdapter implements PaymentProviderAdapter {
  readonly capabilities = new Set<PaymentProviderCapability>(CAPABILITIES)
  readonly hostedCheckoutCanSavePaymentMethod = true as const
  readonly refundSettlementObservation = "RECONCILIATION" as const
  readonly checkoutWrites: ProviderPaymentRequest[] = []
  readonly savedMethodWrites: ProviderPaymentRequest[] = []
  readonly refundWrites: ProviderRefundRequest[] = []
  readonly customerWrites: string[] = []
  readonly setupWrites: ProviderPaymentMethodSetupRequest[] = []
  private readonly paymentIdByLocalId = new Map<string, string>()
  private readonly payments = new Map<string, ProviderPaymentResult>()
  private readonly setups = new Map<
    string,
    ProviderPaymentMethodSetupVerification
  >()
  private readonly methodsByCustomer = new Map<
    string,
    Array<{
      providerPaymentMethodId: string
      providerCustomerId: string
      type: string
      brand: string
      last4: string
      expiryMonth: number
      expiryYear: number
      reusable: true
      status: "ACTIVE"
    }>
  >()
  private nextSavedMethodStatus: "SUCCEEDED" | "FAILED" | "PROCESSING" =
    "SUCCEEDED"

  constructor(
    readonly provider: PaymentProviderName,
    private readonly accountScopeId: string,
    private readonly hostedOrigin: string
  ) {}

  async inspectAccount() {
    return {
      valid: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      merchantId: this.accountScopeId,
      businessName: `${this.provider} E2E studio`,
      country: "IE",
      defaultCurrency: "eur",
      problems: [],
      capabilities: [...this.capabilities],
    }
  }

  async createCustomer(
    _context: ProviderExecutionContext,
    request: { localClientId: string }
  ) {
    this.customerWrites.push(request.localClientId)
    return {
      providerCustomerId: `cus_${this.provider.toLowerCase()}_${digest(request.localClientId)}`,
    }
  }

  async createCheckoutSession(
    _context: ProviderExecutionContext,
    request: ProviderPaymentRequest
  ) {
    this.checkoutWrites.push(request)
    const providerPaymentId = `pay_${this.provider.toLowerCase()}_${digest(request.localPaymentId)}`
    const providerSessionId = `session_${this.provider.toLowerCase()}_${digest(request.idempotencyKey)}`
    this.paymentIdByLocalId.set(request.localPaymentId, providerPaymentId)
    this.payments.set(providerPaymentId, {
      provider: this.provider,
      accountScopeId: this.accountScopeId,
      providerPaymentId,
      status: "PROCESSING",
      amountMinor: request.amountMinor,
      currency: request.currency,
      rawReference: {
        localPaymentId: request.localPaymentId,
        checkoutReference: request.idempotencyKey,
      },
    })
    return {
      provider: this.provider,
      accountScopeId: this.accountScopeId,
      providerPaymentId,
      providerSessionId,
      status: "REQUIRES_ACTION" as const,
      presentation: {
        kind: "HOSTED_REDIRECT" as const,
        url: `${this.hostedOrigin}/checkout/${providerSessionId}`,
      },
      expiresAt: new Date(Date.now() + 30 * 60_000),
      rawReference: { localPaymentId: request.localPaymentId },
    }
  }

  async createPaymentMethodSetup(
    _context: ProviderExecutionContext,
    request: ProviderPaymentMethodSetupRequest
  ) {
    this.setupWrites.push(request)
    const providerSetupId = `setup_${this.provider.toLowerCase()}_${digest(request.idempotencyKey)}`
    const providerMetadata = {
      ...request.metadata,
      localClientId: request.localClientId,
      usage: request.usage,
      consentVersion: String(request.consentVersion),
      consentTextHash: request.consentTextHash,
    }
    const setupFingerprint = `setup_${createHash("sha256")
      .update(fingerprintProviderSetupMetadata(providerMetadata))
      .digest("hex")}`
    this.setups.set(providerSetupId, {
      providerSetupId,
      status: "PROCESSING",
      providerCustomerId: request.providerCustomerId,
      providerMandateId: null,
      usage: request.usage,
      paymentMethod: null,
      metadata: { ...providerMetadata, setupFingerprint },
    })
    return {
      providerSetupId,
      status: "REQUIRES_ACTION" as const,
      presentation: {
        kind: "EMBEDDED_WEB" as const,
        // The embedded form must come from the account's own processor.
        sdk: this.provider as "STRIPE" | "SUMUP" | "SQUARE" | "REVOLUT" | "MOLLIE" | "PAYPAL",
        clientSecret: `secret_${digest(providerSetupId)}`,
        publicKey: `pk_${this.provider.toLowerCase()}_e2e`,
        sessionId: providerSetupId,
      },
    }
  }

  markSetupSucceeded(
    providerSetupId: string,
    input: {
      providerPaymentMethodId: string
      providerCustomerId?: string
    }
  ) {
    const current = this.setups.get(providerSetupId)
    assert.ok(current, "fake provider setup must exist before it can succeed")
    const providerCustomerId =
      input.providerCustomerId || current.providerCustomerId
    assert.ok(providerCustomerId)
    const verification: ProviderPaymentMethodSetupVerification = {
      ...current,
      status: "SUCCEEDED",
      providerCustomerId,
      providerMandateId: providerSetupId,
      paymentMethod: {
        providerPaymentMethodId: input.providerPaymentMethodId,
        providerCustomerId,
        type: "CARD",
        brand: "visa",
        last4: "4242",
        expiryMonth: 12,
        expiryYear: 2032,
        reusable: true,
        status: "ACTIVE",
      },
    }
    this.setups.set(providerSetupId, verification)
    return verification
  }

  async retrievePaymentMethodSetup(
    _context: ProviderExecutionContext,
    providerSetupId: string
  ) {
    const setup = this.setups.get(providerSetupId)
    if (!setup) throw new Error("Fake provider setup was not found")
    return setup
  }

  async retrievePayment(
    _context: ProviderExecutionContext,
    providerPaymentId: string
  ) {
    const payment = this.payments.get(providerPaymentId)
    if (!payment) throw new Error("Fake provider payment was not found")
    return payment
  }

  markSucceeded(
    localPaymentId: string,
    recurring?: {
      customerId: string
      paymentMethodId: string
      mandateId: string
    }
  ) {
    const providerPaymentId = this.paymentIdByLocalId.get(localPaymentId)
    assert.ok(providerPaymentId, "fake checkout must exist before it can succeed")
    const current = this.payments.get(providerPaymentId)
    assert.ok(current)
    const result: ProviderPaymentResult = {
      ...current,
      status: "SUCCEEDED",
      providerChargeId: `charge_${digest(providerPaymentId)}`,
      receiptUrl: `https://receipts.current.test/${providerPaymentId}`,
      customerId: recurring?.customerId || null,
      paymentMethodId: recurring?.paymentMethodId || null,
      mandateId: recurring?.mandateId || null,
      providerCreatedAt: new Date(),
    }
    this.payments.set(providerPaymentId, result)
    if (recurring) {
      this.methodsByCustomer.set(recurring.customerId, [
        {
          providerPaymentMethodId: recurring.paymentMethodId,
          providerCustomerId: recurring.customerId,
          type: "CARD",
          brand: "visa",
          last4: "4242",
          expiryMonth: 12,
          expiryYear: 2032,
          reusable: true,
          status: "ACTIVE",
        },
      ])
    }
    return result
  }

  async listPaymentMethods(
    _context: ProviderExecutionContext,
    providerCustomerId: string
  ) {
    return this.methodsByCustomer.get(providerCustomerId) || []
  }

  async deletePaymentMethod(
    _context: ProviderExecutionContext,
    providerPaymentMethodId: string
  ) {
    for (const [customerId, methods] of this.methodsByCustomer) {
      this.methodsByCustomer.set(
        customerId,
        methods.filter(
          (method) =>
            method.providerPaymentMethodId !== providerPaymentMethodId
        )
      )
    }
  }

  async verifyAndNormalizeWebhook() {
    return []
  }

  async reconcile() {
    return {
      payments: [...this.payments.values()],
      refunds: [],
      nextCursor: null,
    }
  }

  setNextSavedMethodStatus(status: "SUCCEEDED" | "FAILED" | "PROCESSING") {
    this.nextSavedMethodStatus = status
  }

  markProviderPaymentSucceeded(providerPaymentId: string) {
    const current = this.payments.get(providerPaymentId)
    assert.ok(current, "fake provider payment must exist before it can succeed")
    const result: ProviderPaymentResult = {
      ...current,
      status: "SUCCEEDED",
      providerChargeId: `charge_${digest(providerPaymentId)}`,
      failureCode: null,
      failureMessage: null,
      receiptUrl: `https://receipts.current.test/${providerPaymentId}`,
      providerCreatedAt: new Date(),
    }
    this.payments.set(providerPaymentId, result)
    return result
  }

  async chargeSavedPaymentMethod(
    _context: ProviderExecutionContext,
    request: ProviderPaymentRequest
  ) {
    this.savedMethodWrites.push(request)
    const status = this.nextSavedMethodStatus
    this.nextSavedMethodStatus = "SUCCEEDED"
    const providerPaymentId = `renewal_${this.provider.toLowerCase()}_${digest(request.idempotencyKey)}`
    const result: ProviderPaymentResult = {
      provider: this.provider,
      accountScopeId: this.accountScopeId,
      providerPaymentId,
      providerChargeId:
        status === "SUCCEEDED" ? `charge_${digest(providerPaymentId)}` : null,
      status,
      amountMinor: request.amountMinor,
      currency: request.currency,
      failureCode: status === "FAILED" ? "card_declined" : null,
      failureMessage: status === "FAILED" ? "The test card was declined" : null,
      receiptUrl:
        status === "SUCCEEDED"
          ? `https://receipts.current.test/${providerPaymentId}`
          : null,
      providerCreatedAt: new Date(),
      rawReference: { localPaymentId: request.localPaymentId },
    }
    this.payments.set(providerPaymentId, result)
    return result
  }

  async createRefund(
    _context: ProviderExecutionContext,
    request: ProviderRefundRequest
  ) {
    this.refundWrites.push(request)
    return {
      provider: this.provider,
      accountScopeId: this.accountScopeId,
      providerRefundId: `refund_${this.provider.toLowerCase()}_${digest(request.idempotencyKey)}`,
      providerPaymentId: request.providerPaymentId,
      status: "SUCCEEDED" as const,
      amountMinor: request.amountMinor,
      currency: request.currency,
      providerCreatedAt: new Date(),
      rawReference: { refundAttemptId: request.metadata.refundAttemptId },
    }
  }
}

function requireDisposableLocalDatabase() {
  assert.equal(
    process.env.PAYMENT_PROVIDER_E2E_ALLOW_LOCAL_DB,
    "true",
    "Set PAYMENT_PROVIDER_E2E_ALLOW_LOCAL_DB=true for this destructive isolated test"
  )
  const raw = process.env.DATABASE_URL
  assert.ok(raw, "DATABASE_URL is required")
  const url = new URL(raw)
  assert.ok(
    url.hostname === "127.0.0.1" || url.hostname === "localhost",
    "The provider E2E suite refuses non-local databases"
  )
  assert.match(
    decodeURIComponent(url.pathname),
    /current_payments_e2e/,
    "The provider E2E suite requires a clearly disposable database name"
  )
  assert.equal(process.env.PAYMENT_PROVIDER_TEST_RUNTIME, "true")
}

function asJson(value: unknown) {
  return value as Prisma.InputJsonValue
}

async function createProviderAccount(input: {
  studioId: string
  provider: PaymentProviderName
  merchantId: string
  label: string
}) {
  return db.paymentProviderAccount.create({
    data: {
      studioId: input.studioId,
      provider: input.provider,
      environment: "SANDBOX",
      externalMerchantAccountId: input.merchantId,
      label: input.label,
      ownership: "STUDIO_OWNED",
      connectionType: "API_CREDENTIALS",
      status: "ACTIVE",
      acceptsNewPayments: true,
      defaultCurrency: "eur",
      supportedCurrencies: ["eur"],
      lastValidatedAt: new Date(),
      lastHealthAt: new Date(),
      credentialVersions: {
        create: {
          version: 1,
          authScheme: "API_KEY",
          credentialRef: `pcv1:memory:${randomUUID()}`,
          status: "ACTIVE",
          lastValidatedAt: new Date(),
        },
      },
      capabilities: {
        create: CAPABILITIES.map((capability) => ({
          capability,
          status: "AVAILABLE" as const,
          verifiedAt: new Date(),
        })),
      },
    },
  })
}

async function main() {
  requireDisposableLocalDatabase()
  // This suite runs only after the disposable-local database guard above. It
  // must explicitly enable the schema/runtime kill switch so scheduled worker
  // paths are exercised instead of returning their safe disabled result.
  process.env.PAYMENT_PROVIDER_INFRASTRUCTURE_ENABLED = "true"
  process.env.PAYMENT_PROVIDER_HOSTED_ORIGINS_JSON = JSON.stringify({
    MOLLIE: {
      SANDBOX: ["https://checkout.mollie.e2e"],
    },
  })
  process.env.PAYMENT_CHECKOUT_BASE_URL =
    "https://payments-e2e.current.test"
  process.env.PAYMENT_CHECKOUT_ACCESS_SECRET =
    "provider-payment-e2e-secret-32-bytes-minimum"
  process.env.PAYMENT_PROVIDER_DEFAULT_ENVIRONMENT = "SANDBOX"
  const runId = randomUUID().replaceAll("-", "")
  const stripeMerchantId = `merchant_stripe_${runId}`
  const mollieMerchantId = `merchant_mollie_${runId}`
  const stripeAdapter = new FakeProviderAdapter(
    "STRIPE",
    stripeMerchantId,
    "https://checkout.stripe.com"
  )
  const mollieAdapter = new FakeProviderAdapter(
    "MOLLIE",
    mollieMerchantId,
    "https://checkout.mollie.e2e"
  )
  const registry = new PaymentProviderRegistry()
    .register(stripeAdapter)
    .register(mollieAdapter)
  const vault = {
    async read(_credentialRef: unknown, expected?: {
      provider?: PaymentProviderName
      environment?: "SANDBOX" | "LIVE"
      authScheme?: "API_KEY" | "OAUTH2" | "BASIC" | "KEY_PAIR"
    }) {
      return {
        schemaVersion: 1 as const,
        provider: expected?.provider || "STRIPE",
        environment: expected?.environment || "SANDBOX",
        authScheme: expected?.authScheme || "API_KEY",
        secrets: { apiKey: "local-e2e-only", secretKey: "local-e2e-only" },
      }
    },
  } as unknown as ProviderCredentialVaultPort

  configurePaymentProviderRuntimeForTests({ vault, registry })
  resetPaymentProviderPlatformRuntimeForTests()

  const owner = await db.user.create({
    data: {
      email: `owner-${runId}@current.test`,
      password: "not-used-in-e2e",
      firstName: "E2E",
      lastName: "Owner",
      role: "OWNER",
    },
  })
  const studio = await db.studio.create({
    data: {
      ownerId: owner.id,
      name: `Provider E2E ${runId}`,
      subdomain: `provider-e2e-${runId}`,
      country: "IE",
      timezone: "Europe/Dublin",
      locationScopedCreditsEnabled: true,
    },
  })
  const [dublin, cork] = await Promise.all([
    db.location.create({
      data: {
        studioId: studio.id,
        name: "Dublin",
        address: "1 Test Street",
        city: "Dublin",
        state: "Dublin",
        zipCode: "D01",
        timezone: "Europe/Dublin",
      },
    }),
    db.location.create({
      data: {
        studioId: studio.id,
        name: "Cork",
        address: "2 Test Street",
        city: "Cork",
        state: "Cork",
        zipCode: "T12",
        timezone: "Europe/Dublin",
      },
    }),
  ])
  const client = await db.client.create({
    data: {
      studioId: studio.id,
      email: `client-${runId}@current.test`,
      firstName: "E2E",
      lastName: "Client",
    },
  })
  const classType = await db.classType.create({
    data: {
      studioId: studio.id,
      name: "Reformer",
      price: 25,
      capacity: 10,
    },
  })
  const teacherUser = await db.user.create({
    data: {
      email: `teacher-${runId}@current.test`,
      password: "not-used-in-e2e",
      firstName: "E2E",
      lastName: "Teacher",
      role: "TEACHER",
    },
  })
  const teacher = await db.teacher.create({
    data: {
      studioId: studio.id,
      userId: teacherUser.id,
      specialties: ["Reformer"],
    },
  })
  const classStart = new Date(Date.now() + 7 * 24 * 60 * 60_000)
  const classSession = await db.classSession.create({
    data: {
      studioId: studio.id,
      classTypeId: classType.id,
      teacherId: teacher.id,
      locationId: dublin.id,
      startTime: classStart,
      endTime: new Date(classStart.getTime() + 60 * 60_000),
      timezone: "Europe/Dublin",
      capacity: 10,
    },
  })

  const [stripeAccount, mollieAccount] = await Promise.all([
    createProviderAccount({
      studioId: studio.id,
      provider: "STRIPE",
      merchantId: stripeMerchantId,
      label: "Dublin Stripe",
    }),
    createProviderAccount({
      studioId: studio.id,
      provider: "MOLLIE",
      merchantId: mollieMerchantId,
      label: "Cork Mollie",
    }),
  ])
  const stripeRoute = await activateStudioPaymentRoute({
    studioId: studio.id,
    userId: owner.id,
    providerAccountId: stripeAccount.id,
    locationId: dublin.id,
    currency: "eur",
    purpose: "ON_SESSION",
    environment: "SANDBOX",
    requiredCapabilities: ["HOSTED_CHECKOUT"],
  })
  await activateStudioPaymentRoute({
    studioId: studio.id,
    userId: owner.id,
    providerAccountId: stripeAccount.id,
    locationId: dublin.id,
    currency: "eur",
    purpose: "OFF_SESSION",
    environment: "SANDBOX",
    requiredCapabilities: ["OFF_SESSION_PAYMENTS"],
  })
  await activateStudioPaymentRoute({
    studioId: studio.id,
    userId: owner.id,
    providerAccountId: mollieAccount.id,
    locationId: cork.id,
    currency: "eur",
    purpose: "ON_SESSION",
    environment: "SANDBOX",
    requiredCapabilities: ["HOSTED_CHECKOUT"],
  })
  await activateStudioPaymentRoute({
    studioId: studio.id,
    userId: owner.id,
    providerAccountId: stripeAccount.id,
    locationId: null,
    currency: "eur",
    purpose: "ON_SESSION",
    environment: "SANDBOX",
    requiredCapabilities: ["HOSTED_CHECKOUT"],
  })
  await activateStudioPaymentRoute({
    studioId: studio.id,
    userId: owner.id,
    providerAccountId: stripeAccount.id,
    locationId: null,
    currency: "eur",
    purpose: "OFF_SESSION",
    environment: "SANDBOX",
    requiredCapabilities: ["OFF_SESSION_PAYMENTS"],
  })
  await activateStudioPaymentRoute({
    studioId: studio.id,
    userId: owner.id,
    providerAccountId: stripeAccount.id,
    locationId: dublin.id,
    currency: "eur",
    purpose: "SAVED_METHOD_SETUP",
    environment: "SANDBOX",
    requiredCapabilities: ["SAVED_PAYMENT_METHODS"],
  })
  assert.equal(
    (
      await resolvePaymentRouteFromDatabase({
        studioId: studio.id,
        locationId: dublin.id,
        currency: "eur",
        purpose: "ON_SESSION",
        environment: "SANDBOX",
      })
    ).providerAccountId,
    stripeAccount.id
  )
  assert.equal(
    (
      await resolvePaymentRouteFromDatabase({
        studioId: studio.id,
        locationId: cork.id,
        currency: "eur",
        purpose: "ON_SESSION",
        environment: "SANDBOX",
      })
    ).providerAccountId,
    mollieAccount.id
  )

  const checkoutService = getProviderCheckoutService()
  const refreshService = getProviderCheckoutRefreshService()

  // Booking: reserve locally, redirect, retrieve exact provider payment, and
  // settle the seat twice to prove browser/webhook replay is idempotent.
  const bookingPlan = buildBookingSettlementPlan({
    studioId: studio.id,
    clientId: client.id,
    locationId: dublin.id,
    currency: "eur",
    paymentAmountMinor: 2_500,
    bookingType: "single",
    seats: [
      {
        classSessionId: classSession.id,
        seatNumber: 1,
        cashAmountMinor: 2_500,
        creditFunding: "NONE",
        existingCreditGrantId: null,
      },
    ],
    waitlistClaimId: null,
    introEligibilityRequired: false,
    benefit: null,
    renewal: null,
  })
  const bookingPlanHash = hashBookingSettlementPlan(bookingPlan)
  const bookingInput = {
    studioId: studio.id,
    clientId: client.id,
    locationId: dublin.id,
    amountMinor: 2_500,
    currency: "eur",
    description: "E2E Reformer class",
    purpose: "BOOKING" as const,
    origin: "BOOKING" as const,
    collectionMethod: "ONLINE" as const,
    operationKey: `e2e-booking:${runId}`,
    metadata: { classSessionId: classSession.id },
    requestFingerprintPayload: {
      classSessionId: classSession.id,
      settlementPlanHash: bookingPlanHash,
    },
    clientReturnUrl: `https://${studio.subdomain}.current.test/bookings`,
    clientCancelUrl: `https://${studio.subdomain}.current.test/book`,
    environment: "SANDBOX" as const,
    paymentData: {
      bookingSettlementPlan: asJson(bookingPlan),
      bookingSettlementPlanHash: bookingPlanHash,
      bookingCashAllocations: asJson([
        {
          classSessionId: classSession.id,
          seatNumber: 1,
          cashAmountMinor: 2_500,
        },
      ]),
    },
  }
  const bookingCheckout = await checkoutService.start(bookingInput)
  assert.equal(bookingCheckout.checkout.provider, "STRIPE")
  stripeAdapter.markSucceeded(bookingCheckout.paymentId)
  const refreshedBooking = await refreshService.refresh(
    bookingCheckout.checkout.checkoutId
  )
  assert.equal(refreshedBooking.status, "SUCCEEDED")
  assert.equal(
    await db.booking.count({
      where: { paymentId: bookingCheckout.paymentId, status: "CONFIRMED" },
    }),
    1,
    "terminal checkout refresh must durably settle the paid booking"
  )
  const bookingSettlement = await finalizeGenericBookingCheckout(
    bookingCheckout.checkout.checkoutId
  )
  assert.equal(bookingSettlement.kind, "ALREADY_SETTLED")
  const bookingReplay = await finalizeGenericBookingCheckout(
    bookingCheckout.checkout.checkoutId
  )
  assert.equal(bookingReplay.kind, "ALREADY_SETTLED")
  assert.equal(
    await db.booking.count({
      where: { paymentId: bookingCheckout.paymentId, status: "CONFIRMED" },
    }),
    1
  )

  // Credits: settle one exact payment-backed pack, replay it, then later prove
  // that an old-account refund revokes only this grant after a provider switch.
  const creditPlan = buildProviderCreditPurchasePlan({
    purchaseKind: "credits_only",
    purchaseAttemptId: `attempt_${runId}`,
    purchaseStartedAt: new Date().toISOString(),
    studioId: studio.id,
    clientId: client.id,
    locationId: dublin.id,
    locationName: dublin.name,
    classTypeId: classType.id,
    classTypeName: classType.name,
    currency: "eur",
    paymentAmountMinor: 4_500,
    subtotalAmountMinor: 4_500,
    discountAmountMinor: 0,
    bookingType: "pack",
    offerId: `offer_${runId}`,
    offerLabel: "Five Class Pack",
    creditsPurchased: 5,
    packExpiresAfterDays: 90,
    promotionRedemptionId: null,
    giftRecipient: null,
  })
  const creditPlanHash = hashProviderCreditPurchasePlan(creditPlan)
  const creditInput = {
    studioId: studio.id,
    clientId: client.id,
    locationId: dublin.id,
    amountMinor: 4_500,
    currency: "eur",
    description: creditPlan.offerLabel,
    purpose: "CREDIT_PURCHASE" as const,
    origin: "CREDIT_PURCHASE" as const,
    collectionMethod: "ONLINE" as const,
    operationKey: `e2e-credit:${runId}`,
    metadata: { offerId: creditPlan.offerId },
    requestFingerprintPayload: {
      offerId: creditPlan.offerId,
      settlementPlanHash: creditPlanHash,
    },
    clientReturnUrl: `https://${studio.subdomain}.current.test/credits`,
    clientCancelUrl: `https://${studio.subdomain}.current.test/book`,
    environment: "SANDBOX" as const,
    paymentData: {
      subtotalAmountMinor: 4_500,
      discountAmountMinor: 0,
      bookingSettlementPlan: asJson(creditPlan),
      bookingSettlementPlanHash: creditPlanHash,
    },
  }
  const writesBeforeCredit = stripeAdapter.checkoutWrites.length
  const concurrentCreditCheckouts = await Promise.all(
    Array.from({ length: 8 }, () => checkoutService.start(creditInput))
  )
  const creditCheckout = concurrentCreditCheckouts[0]
  assert.ok(creditCheckout)
  assert.ok(
    concurrentCreditCheckouts.every(
      (checkout) =>
        checkout.paymentId === creditCheckout.paymentId &&
        checkout.checkout.checkoutId === creditCheckout.checkout.checkoutId
    ),
    "simultaneous starts for one stable customer attempt must converge on one checkout"
  )
  assert.equal(stripeAdapter.checkoutWrites.length, writesBeforeCredit + 1)
  const creditPrePaymentReplay = await checkoutService.start(creditInput)
  assert.equal(creditPrePaymentReplay.checkout.checkoutId, creditCheckout.checkout.checkoutId)
  assert.equal(
    stripeAdapter.checkoutWrites.length,
    writesBeforeCredit + 1,
    "replaying a customer attempt must not create a second provider checkout"
  )
  await assert.rejects(
    checkoutService.start({
      ...creditInput,
      requestFingerprintPayload: {
        ...creditInput.requestFingerprintPayload,
        offerId: `different-offer-${runId}`,
      },
    }),
    /already reserved with a different request/
  )
  assert.equal(
    stripeAdapter.checkoutWrites.length,
    writesBeforeCredit + 1,
    "a mutated replay must fail before making another provider checkout"
  )
  stripeAdapter.markSucceeded(creditCheckout.paymentId)
  await refreshService.refresh(creditCheckout.checkout.checkoutId)
  const creditSettlement = await finalizeGenericCreditCheckout(
    creditCheckout.checkout.checkoutId
  )
  assert.equal(creditSettlement.kind, "creditPurchase")
  assert.equal(
    creditSettlement.replay,
    true,
    "terminal checkout refresh must settle the credit purchase before returning"
  )
  const creditReplay = await finalizeGenericCreditCheckout(
    creditCheckout.checkout.checkoutId
  )
  assert.equal(creditReplay.replay, true)
  const purchasedGrant = await db.clientCreditGrant.findFirstOrThrow({
    where: { paymentId: creditCheckout.paymentId },
  })
  assert.equal(purchasedGrant.remainingCredits, 5)

  // A store checkout reserves finite stock before the hosted payment returns.
  // If the successful payment is fully refunded before local fulfillment, the
  // reservation is restored once; replaying the exact refund event is harmless.
  const store = await db.studioStore.create({
    data: {
      studioId: studio.id,
      isEnabled: true,
      storeName: "Provider E2E Store",
      flatShippingRate: 0,
    },
  })
  const storeProduct = await db.product.create({
    data: {
      name: `Provider E2E Socks ${runId}`,
      slug: `provider-e2e-socks-${runId}`,
      description: "Disposable provider payment inventory fixture",
      category: "ACCESSORIES",
      baseCost: 5,
      suggestedRetail: 10,
      images: [],
      logoPlacement: [],
      status: "ACTIVE",
      createdByStudioId: studio.id,
    },
  })
  const storeVariant = await db.productVariant.create({
    data: {
      productId: storeProduct.id,
      sku: `provider-e2e-socks-${runId}`,
      name: "Standard",
      priceAdjustment: 0,
      inStock: true,
      stockQuantity: 10,
      images: [],
    },
  })
  const studioProduct = await db.studioProduct.create({
    data: {
      storeId: store.id,
      productId: storeProduct.id,
      price: 10,
      isActive: true,
    },
  })
  await db.studioProductVariant.create({
    data: {
      studioProductId: studioProduct.id,
      variantId: storeVariant.id,
      price: 10,
      isActive: true,
    },
  })
  const storeOrder = await db.$transaction(async (tx) => {
    await reserveVariantStock(tx, [
      {
        variantId: storeVariant.id,
        productId: storeProduct.id,
        variantName: storeVariant.name,
        quantity: 2,
        availableQuantity: 10,
      },
    ])
    return tx.merchOrder.create({
      data: {
        orderNumber: `E2E-STORE-${runId}`,
        storeId: store.id,
        clientId: client.id,
        customerEmail: client.email,
        customerName: `${client.firstName} ${client.lastName}`,
        shippingName: `${client.firstName} ${client.lastName}`,
        shippingAddress: "1 Test Street",
        shippingCity: "Dublin",
        shippingState: "Dublin",
        shippingZip: "D01TEST",
        shippingCountry: "IE",
        subtotal: 20,
        shippingCost: 0,
        taxAmount: 0,
        discount: 0,
        total: 20,
        paymentStatus: "pending",
        paymentMethod: "ONLINE",
        fulfillmentMethod: "SHIPPING",
        status: "PENDING",
        notes: "Provider E2E reserved inventory",
        items: {
          create: {
            studioProductId: studioProduct.id,
            variantId: storeVariant.id,
            productName: storeProduct.name,
            variantName: storeVariant.name,
            quantity: 2,
            unitPrice: 10,
            totalPrice: 20,
          },
        },
      },
    })
  })
  assert.equal(
    (
      await db.productVariant.findUniqueOrThrow({
        where: { id: storeVariant.id },
      })
    ).stockQuantity,
    8
  )
  const storePlan = buildProviderStoreOrderPlan({
    orderId: storeOrder.id,
    orderNumber: storeOrder.orderNumber,
    storeId: store.id,
    studioId: studio.id,
    clientId: client.id,
    locationId: dublin.id,
    currency: "eur",
    subtotalMinor: 2_000,
    shippingMinor: 0,
    taxMinor: 0,
    discountMinor: 0,
    totalMinor: 2_000,
    fulfillmentMethod: "SHIPPING",
    items: [
      {
        studioProductId: studioProduct.id,
        variantId: storeVariant.id,
        quantity: 2,
        unitPriceMinor: 1_000,
        totalPriceMinor: 2_000,
      },
    ],
  })
  const storePlanHash = hashProviderStoreOrderPlan(storePlan)
  const storeCheckout = await checkoutService.start({
    studioId: studio.id,
    clientId: client.id,
    locationId: dublin.id,
    amountMinor: 2_000,
    currency: "eur",
    description: `Store order ${storeOrder.orderNumber}`,
    purpose: "STORE_ORDER",
    origin: "STORE",
    collectionMethod: "ONLINE",
    operationKey: `e2e-store-refund:${runId}`,
    metadata: {
      source: "provider_store_checkout",
      orderId: storeOrder.id,
      providerStoreOrderPlanHash: storePlanHash,
    },
    requestFingerprintPayload: {
      version: 1,
      purpose: "STORE_ORDER",
      orderId: storeOrder.id,
      planHash: storePlanHash,
    },
    clientReturnUrl: `https://${studio.subdomain}.current.test/account`,
    clientCancelUrl: `https://${studio.subdomain}.current.test/store/cart`,
    environment: "SANDBOX",
    savePaymentMethod: false,
    localMetadata: asJson({
      providerStoreOrderPlan: storePlan,
      providerStoreOrderPlanHash: storePlanHash,
    }),
    paymentData: {
      subtotalAmountMinor: 2_000,
      discountAmountMinor: 0,
      merchOrder: {
        orderId: storeOrder.id,
        locationId: dublin.id,
        amountMinor: 2_000,
        currency: "eur",
        settlementPlanHash: storePlanHash,
      },
    },
  })
  const storeProviderResult = stripeAdapter.markSucceeded(
    storeCheckout.paymentId
  )
  const storeProviderSucceededAt = new Date()
  await recordProviderPaymentOperationOutcome({
    operationId: storeCheckout.checkout.checkoutId,
    status: "SUCCEEDED",
    providerResourceId: storeProviderResult.providerPaymentId,
    providerTransactionId: storeProviderResult.providerPaymentId,
    providerChargeId: storeProviderResult.providerChargeId,
    errorCode: PROVIDER_SETTLEMENT_RETRY_REQUIRED,
    errorMessage:
      "Simulated process stop after provider success and before local store fulfilment.",
    nextRetryAt: providerSettlementRetryAt(storeProviderSucceededAt),
    responseMetadata: {
      version: 1,
      providerStatus: storeProviderResult.status,
    },
  })
  const storeCheckoutState = await db.payment.findUniqueOrThrow({
    where: { id: storeCheckout.paymentId },
  })
  assert.equal(storeCheckoutState.status, "SUCCEEDED")
  const preRefundOrder = await db.merchOrder.findUniqueOrThrow({
    where: { id: storeOrder.id },
  })
  assert.equal(preRefundOrder.paymentStatus, "pending")
  assert.equal(preRefundOrder.status, "PENDING")
  const storeRefundReservation = await db.$transaction((tx) =>
    reservePaymentRefundAttempt(tx, {
      paymentId: storeCheckout.paymentId,
      amountMinor: 2_000,
      operationKey: `e2e-store-full-refund:${runId}`,
      source: "POSTGRES_E2E",
      reason: "Refund before local store fulfillment",
    })
  )
  const storeRefund = await executeReservedPaymentRefund(
    storeRefundReservation.attempt.id
  )
  const [restoredStoreVariant, refundedStoreOrder] = await Promise.all([
    db.productVariant.findUniqueOrThrow({ where: { id: storeVariant.id } }),
    db.merchOrder.findUniqueOrThrow({ where: { id: storeOrder.id } }),
  ])
  assert.equal(restoredStoreVariant.stockQuantity, 10)
  assert.equal(refundedStoreOrder.paymentStatus, "refunded")
  assert.equal(refundedStoreOrder.status, "REFUNDED")
  assert.ok(storeRefund.attempt.providerRefundId)
  assert.ok(storeCheckoutState.providerTransactionId)
  const refundReplayEvent = {
    provider: "STRIPE" as const,
    providerAccountId: stripeAccount.id,
    providerRefundId: storeRefund.attempt.providerRefundId!,
    eventId: `e2e-store-refund-replay:${runId}`,
    eventCreatedAt: new Date(),
    normalizedStatus: "SUCCEEDED",
    payload: {
      refundAttemptId: storeRefund.attempt.id,
      providerPaymentId: storeCheckoutState.providerTransactionId!,
      amountMinor: 2_000,
      currency: "eur",
    },
  }
  await reconcileProviderNeutralRefundEvent(refundReplayEvent)
  await reconcileProviderNeutralRefundEvent(refundReplayEvent)
  assert.equal(
    (
      await db.productVariant.findUniqueOrThrow({
        where: { id: storeVariant.id },
      })
    ).stockQuantity,
    10,
    "replaying the exact refund reconciliation must not restore inventory twice"
  )

  // A second location goes through a different studio-owned account and is
  // completed by the durable webhook worker rather than the browser refresh.
  const mollieCheckout = await checkoutService.start({
    studioId: studio.id,
    clientId: client.id,
    locationId: cork.id,
    amountMinor: 1_200,
    currency: "eur",
    description: "Cork account routing check",
    purpose: "MANUAL_CUSTOMER_ACTION",
    origin: "MANUAL",
    collectionMethod: "ONLINE",
    operationKey: `e2e-cork:${runId}`,
    metadata: { locationId: cork.id },
    requestFingerprintPayload: { locationId: cork.id, amountMinor: 1_200 },
    clientReturnUrl: `https://${studio.subdomain}.current.test/payments`,
    environment: "SANDBOX",
  })
  assert.equal(mollieCheckout.checkout.provider, "MOLLIE")
  const mollieResult = mollieAdapter.markSucceeded(mollieCheckout.paymentId)
  const webhookEndpoint = await db.providerWebhookEndpoint.create({
    data: {
      providerAccountId: mollieAccount.id,
      externalEndpointId: `endpoint_${runId}`,
      signingSecretRef: `pcv1:memory:${randomUUID()}`,
      status: "ACTIVE",
      subscribedEvents: ["payment.succeeded"],
      lastVerifiedAt: new Date(),
    },
  })
  const webhookEvent = await db.providerWebhookEvent.create({
    data: {
      endpointId: webhookEndpoint.id,
      providerAccountId: mollieAccount.id,
      studioId: studio.id,
      providerEventId: `event_${runId}`,
      eventType: "payment.succeeded",
      providerCreatedAt: new Date(),
      payload: {
        paymentId: mollieCheckout.paymentId,
        _current: {
          version: 1,
          resourceType: "PAYMENT",
          resourceId: mollieResult.providerPaymentId,
          normalizedStatus: "SUCCEEDED",
        },
      },
    },
  })
  const webhookSummary = await processProviderWebhookInbox({
    workerId: `e2e-webhook-${runId}`,
  })
  assert.equal(webhookSummary.processed, 1)
  assert.equal(
    (await db.providerWebhookEvent.findUniqueOrThrow({ where: { id: webhookEvent.id } }))
      .status,
    "PROCESSED"
  )
  assert.equal(
    (await db.payment.findUniqueOrThrow({ where: { id: mollieCheckout.paymentId } }))
      .status,
    "SUCCEEDED"
  )

  // A signed event for payment A cannot use same-account/same-amount metadata
  // to settle payment B. The resource/hint conflict is dead-lettered without a
  // second provider call or a local success mutation.
  const wrongHintCheckout = await checkoutService.start({
    studioId: studio.id,
    clientId: client.id,
    locationId: cork.id,
    amountMinor: 1_200,
    currency: "eur",
    description: "Wrong webhook hint regression",
    purpose: "MANUAL_CUSTOMER_ACTION",
    origin: "MANUAL",
    collectionMethod: "ONLINE",
    operationKey: `e2e-webhook-wrong-hint:${runId}`,
    metadata: { locationId: cork.id },
    requestFingerprintPayload: {
      locationId: cork.id,
      amountMinor: 1_200,
      regression: "wrong_hint",
    },
    clientReturnUrl: `https://${studio.subdomain}.current.test/payments`,
    environment: "SANDBOX",
  })
  const wrongHintEvent = await db.providerWebhookEvent.create({
    data: {
      endpointId: webhookEndpoint.id,
      providerAccountId: mollieAccount.id,
      studioId: studio.id,
      providerEventId: `event_wrong_hint_${runId}`,
      eventType: "payment.succeeded",
      providerCreatedAt: new Date(),
      payload: {
        paymentId: wrongHintCheckout.paymentId,
        _current: {
          version: 1,
          resourceType: "PAYMENT",
          resourceId: mollieResult.providerPaymentId,
          normalizedStatus: "SUCCEEDED",
        },
      },
    },
  })
  const wrongHintSummary = await processProviderWebhookInbox({
    workerId: `e2e-webhook-wrong-hint-${runId}`,
  })
  assert.equal(wrongHintSummary.deadLetter, 1)
  assert.equal(
    (
      await db.providerWebhookEvent.findUniqueOrThrow({
        where: { id: wrongHintEvent.id },
      })
    ).lastErrorCode,
    "PAYMENT_IDENTITY_MISMATCH"
  )
  assert.equal(
    (
      await db.payment.findUniqueOrThrow({
        where: { id: wrongHintCheckout.paymentId },
      })
    ).status,
    "PROCESSING"
  )
  const wrongHintOperation = await db.paymentOperation.findFirstOrThrow({
    where: { paymentId: wrongHintCheckout.paymentId },
  })
  await db.$transaction(async (tx) => {
    await tx.providerWebhookEvent.delete({ where: { id: wrongHintEvent.id } })
    await tx.paymentOperationAttempt.deleteMany({
      where: { operationId: wrongHintOperation.id },
    })
    await tx.paymentOperation.delete({ where: { id: wrongHintOperation.id } })
    await tx.payment.delete({ where: { id: wrongHintCheckout.paymentId } })
  })

  // Recurring setup: create the exact provider customer first, collect explicit
  // consent, complete a customer-initiated payment, and verify the reusable
  // method before creating a Current-scheduled billing agreement.
  const preparedCustomer = await prepareProviderRecurringCheckoutCustomer({
    studioId: studio.id,
    client: {
      id: client.id,
      email: client.email,
      firstName: client.firstName,
      lastName: client.lastName,
      phone: client.phone,
    },
    locationId: dublin.id,
    currency: "eur",
  })
  const consent = createProviderRecurringConsentEvidence({
    request: { accepted: true, version: 1 },
    checkoutBaseUrl: "https://current.test",
    source: "web_booking",
    evidence: { userAgentClass: "e2e", ipEvidenceRef: `ip_${runId}` },
  })
  const recurringMethodId = `pm_${runId}`
  const recurringMandateId = `mandate_${runId}`
  const membershipSetup = await checkoutService.start({
    studioId: studio.id,
    clientId: client.id,
    locationId: dublin.id,
    amountMinor: 3_000,
    currency: "eur",
    description: "Initial membership payment",
    purpose: "MEMBERSHIP_PAYMENT_METHOD_UPDATE",
    origin: "MEMBERSHIP",
    collectionMethod: "ONLINE",
    operationKey: `e2e-membership-setup:${runId}`,
    metadata: { kind: "membership_setup" },
    requestFingerprintPayload: { kind: "membership_setup", amountMinor: 3_000 },
    clientReturnUrl: `https://${studio.subdomain}.current.test/memberships`,
    clientCancelUrl: `https://${studio.subdomain}.current.test/book`,
    environment: "SANDBOX",
    savePaymentMethod: true,
    storedCredentialUsage: "RECURRING",
    providerCustomerId: preparedCustomer.externalCustomerId,
    expectedProviderAccountId: stripeAccount.id,
    paymentData: {
      initialProviderCustomerRefId: preparedCustomer.providerCustomerRefId,
    },
    localMetadata: asJson({
      recurringConsent: {
        ...consent,
        consentedAt: consent.consentedAt.toISOString(),
      },
    }),
  })
  stripeAdapter.markSucceeded(membershipSetup.paymentId, {
    customerId: preparedCustomer.externalCustomerId,
    paymentMethodId: recurringMethodId,
    mandateId: recurringMandateId,
  })
  await assert.rejects(
    refreshService.refresh(membershipSetup.checkout.checkoutId),
    (error: unknown) =>
      error instanceof ProviderCheckoutRefreshError &&
      error.code === "CHECKOUT_SETTLEMENT_RETRY_REQUIRED",
    "a payment-method update must remain visible until its dedicated authority finalizer succeeds"
  )
  const recurringCheckoutState = await loadProviderCheckoutOperation(
    membershipSetup.checkout.checkoutId
  )
  assert.ok(recurringCheckoutState)
  const recurringResponse = recurringCheckoutState.responseMetadata as Record<
    string,
    unknown
  >
  assert.equal(recurringResponse.customerId, preparedCustomer.externalCustomerId)
  assert.equal(recurringResponse.paymentMethodId, recurringMethodId)
  const authorityInput = {
    studioId: studio.id,
    clientId: client.id,
    providerAccountId: stripeAccount.id,
    externalCustomerId: preparedCustomer.externalCustomerId,
    externalPaymentMethodId: recurringMethodId,
    paymentMethodType: "CARD",
    brand: "visa",
    last4: "4242",
    expiryMonth: 12,
    expiryYear: 2032,
    externalMandateId: recurringMandateId,
    initialPaymentId: membershipSetup.paymentId,
    initialProviderTransactionId:
      recurringCheckoutState.providerTransactionId ||
      recurringCheckoutState.providerResourceId ||
      "",
    usage: "RECURRING" as const,
    consent: {
      version: consent.version,
      source: consent.source,
      termsTextHash: consent.termsTextHash,
      termsUrl: consent.termsUrl,
      consentedAt: consent.consentedAt,
    },
    evidence: asJson(consent.evidence),
  }
  const stripeWebhookEndpoint = await db.providerWebhookEndpoint.create({
    data: {
      providerAccountId: stripeAccount.id,
      externalEndpointId: `stripe_endpoint_${runId}`,
      signingSecretRef: `pcv1:memory:${randomUUID()}`,
      status: "ACTIVE",
      subscribedEvents: ["payment_method.deleted", "payment.succeeded"],
      lastVerifiedAt: new Date(),
    },
  })
  const deletedBeforeSaveMethodId = `pm_deleted_before_save_${runId}`
  const deletedBeforeSaveEvent = await db.providerWebhookEvent.create({
    data: {
      endpointId: stripeWebhookEndpoint.id,
      providerAccountId: stripeAccount.id,
      studioId: studio.id,
      providerEventId: `event_method_deleted_before_save_${runId}`,
      eventType: "payment_method.deleted",
      providerCreatedAt: new Date(),
      payload: {
        _current: {
          version: 1,
          resourceType: "PAYMENT_METHOD",
          resourceId: deletedBeforeSaveMethodId,
          normalizedStatus: "DELETED",
        },
      },
    },
  })
  const deletedBeforeSaveSummary = await processProviderWebhookInbox({
    workerId: `e2e-method-deleted-before-save-${runId}`,
  })
  assert.equal(deletedBeforeSaveSummary.processed, 1)
  await assert.rejects(
    () =>
      recordVerifiedStoredPaymentAuthority({
        ...authorityInput,
        externalPaymentMethodId: deletedBeforeSaveMethodId,
      }),
    /PROVIDER_PAYMENT_METHOD_AUTHORITY_INVALIDATED/
  )
  assert.equal(
    await db.providerPaymentMethod.count({
      where: {
        providerAccountId: stripeAccount.id,
        externalPaymentMethodId: deletedBeforeSaveMethodId,
      },
    }),
    0,
    "a processed pre-creation deletion tombstone must prevent later authority creation"
  )
  await db.providerWebhookEvent.delete({
    where: { id: deletedBeforeSaveEvent.id },
  })
  const mandate = await recordVerifiedStoredPaymentAuthority(authorityInput)
  const authorityCounts = await Promise.all([
    db.providerCustomer.count({
      where: { providerAccountId: stripeAccount.id, clientId: client.id },
    }),
    db.providerPaymentMethod.count({
      where: {
        providerAccountId: stripeAccount.id,
        externalPaymentMethodId: recurringMethodId,
      },
    }),
    db.storedPaymentMandate.count({
      where: {
        providerAccountId: stripeAccount.id,
        providerPaymentMethodId: mandate.providerPaymentMethodId,
        usage: "RECURRING",
        consentVersion: consent.version,
      },
    }),
  ])
  const mandateReplay = await recordVerifiedStoredPaymentAuthority(authorityInput)
  assert.equal(mandateReplay.id, mandate.id)
  assert.equal(mandateReplay.updatedAt.getTime(), mandate.updatedAt.getTime())
  assert.deepEqual(
    await Promise.all([
      db.providerCustomer.count({
        where: { providerAccountId: stripeAccount.id, clientId: client.id },
      }),
      db.providerPaymentMethod.count({
        where: {
          providerAccountId: stripeAccount.id,
          externalPaymentMethodId: recurringMethodId,
        },
      }),
      db.storedPaymentMandate.count({
        where: {
          providerAccountId: stripeAccount.id,
          providerPaymentMethodId: mandate.providerPaymentMethodId,
          usage: "RECURRING",
          consentVersion: consent.version,
        },
      }),
    ]),
    authorityCounts,
    "an exact authority replay must create or update no authority rows"
  )
  await assert.rejects(
    () =>
      recordVerifiedStoredPaymentAuthority({
        ...authorityInput,
        consent: {
          ...authorityInput.consent,
          source: "changed_replay_source",
        },
      }),
    /stored payment consent is not exact active authority/
  )
  // A returning member buys again with the same card. Until Dec 2026 the
  // card's permission from the first purchase made the new purchase fail, so
  // re-bought memberships never renewed. It is now reused for the new
  // purchase, while different terms are still refused.
  {
    const firstOperation = await db.paymentOperation.findFirstOrThrow({
      where: { paymentId: membershipSetup.paymentId, type: "CREATE_PAYMENT", status: "SUCCEEDED" },
      select: { credentialVersionId: true },
    })
    const rebuyTransactionId = `pi_rebuy_${runId}`
    const rebuyPayment = await db.payment.create({
      data: {
        studioId: studio.id,
        clientId: client.id,
        amount: 30,
        amountMinor: 3_000,
        currency: "eur",
        status: "SUCCEEDED",
        providerAccountId: stripeAccount.id,
        providerTransactionId: rebuyTransactionId,
      } as never,
    })
    await db.paymentOperation.create({
      data: {
        studioId: studio.id,
        providerAccountId: stripeAccount.id,
        paymentId: rebuyPayment.id,
        operationKey: `e2e-rebuy:${runId}`,
        type: "CREATE_PAYMENT",
        status: "SUCCEEDED",
        requestFingerprint: "rebuy",
        requestMetadata: {},
        responseMetadata: {},
        providerResourceId: rebuyTransactionId,
        credentialVersionId: firstOperation.credentialVersionId,
      } as never,
    })
    const rebuyInput = {
      ...authorityInput,
      initialPaymentId: rebuyPayment.id,
      initialProviderTransactionId: rebuyTransactionId,
      consent: { ...authorityInput.consent, source: "mobile_booking" },
    }
    await assert.rejects(
      () =>
        recordVerifiedStoredPaymentAuthority({
          ...rebuyInput,
          consent: { ...rebuyInput.consent, termsTextHash: "0".repeat(64) },
        }),
      /not exact active authority/,
      "different terms are never covered by an earlier permission"
    )
    const reused = await recordVerifiedStoredPaymentAuthority(rebuyInput)
    assert.equal(reused.id, mandate.id, "a new purchase with the same card reuses its standing permission")
    assert.equal(reused.initialPaymentId, membershipSetup.paymentId, "the permission keeps its original proof")
    const pinnedRebuy = await db.payment.findUniqueOrThrow({
      where: { id: rebuyPayment.id },
      select: { providerPaymentMethodRefId: true, providerCustomerRefId: true },
    })
    assert.equal(pinnedRebuy.providerPaymentMethodRefId, mandate.providerPaymentMethodId)
    assert.equal(pinnedRebuy.providerCustomerRefId, mandate.providerCustomerId)
    assert.equal(
      await db.storedPaymentMandate.count({
        where: {
          providerAccountId: stripeAccount.id,
          providerPaymentMethodId: mandate.providerPaymentMethodId,
          usage: "RECURRING",
          consentVersion: consent.version,
        },
      }),
      authorityCounts[2],
      "reusing a permission creates no new one"
    )
    // Keep the later report totals exactly as they were.
    await db.paymentOperation.deleteMany({ where: { paymentId: rebuyPayment.id } })
    await db.payment.delete({ where: { id: rebuyPayment.id } })
  }
  // Keep the simulated billing boundary at or after the recorded consent, but
  // never in the future: the final locked pre-write check uses the real clock
  // and must continue rejecting future billing periods.
  const periodStart = new Date(
    Math.max(Date.now(), consent.consentedAt.getTime())
  )
  const periodEnd = resolveMembershipBillingPeriodEnd({
    billingPeriodStart: periodStart,
    billingInterval: "month",
    billingIntervalCount: 1,
  })
  assert.ok(periodEnd)
  const membershipPlan = await db.clientBookingPlan.create({
    data: {
      studioId: studio.id,
      clientId: client.id,
      locationId: dublin.id,
      kind: "MEMBERSHIP",
      status: "active",
      title: "Four Class Membership",
      description: "Four classes each month",
      autoRenew: true,
      creditsPerInterval: 4,
      creditsUsedInInterval: 0,
      pricePerCycle: 30,
      currency: "eur",
      billingInterval: "month",
      billingIntervalCount: 1,
      currentIntervalStart: new Date(periodStart.getTime() - 30 * 24 * 60 * 60_000),
      currentIntervalEnd: periodStart,
      nextChargeAt: periodStart,
      source: "provider_neutral",
      stripeProcessor: "PROVIDER_NEUTRAL",
      metadata: {
        version: 1,
        billingOwner: "PROVIDER_NEUTRAL",
        provider: "STRIPE",
        providerAccountId: stripeAccount.id,
        initialPaymentId: membershipSetup.paymentId,
        providerBookingRenewalIdentity: {
          version: 1,
          intentOwner: true,
          activationState: "PENDING_AUTHORITY",
          planKind: "MEMBERSHIP",
          locationId: dublin.id,
          currency: "eur",
          renewalAmountMinor: 3_000,
          benefitCredits: 4,
        },
      },
    },
  })
  const agreement = await createVerifiedProviderBillingAgreement({
    studioId: studio.id,
    clientId: client.id,
    clientBookingPlanId: membershipPlan.id,
    providerAccountId: stripeAccount.id,
    providerCustomerRefId: mandate.providerCustomerId,
    providerPaymentMethodRefId: mandate.providerPaymentMethodId,
    storedPaymentMandateId: mandate.id,
    billingMode: "CURRENT_SCHEDULED",
    effectiveFrom: consent.consentedAt,
    currentPeriodStart: membershipPlan.currentIntervalStart,
    currentPeriodEnd: membershipPlan.currentIntervalEnd,
    metadata: { source: "postgres_e2e" },
  })
  const billingAttempt = await db.membershipBillingAttempt.create({
    data: {
      studioId: studio.id,
      clientId: client.id,
      clientBookingPlanId: membershipPlan.id,
      providerBillingAgreementId: agreement.id,
      billingPeriodStart: periodStart,
      billingPeriodEnd: periodEnd,
      attemptNumber: 1,
      scheduledFor: periodStart,
      attemptedAt: periodStart,
      status: "PROCESSING",
    },
  })
  const recurringWritesBefore = stripeAdapter.savedMethodWrites.length
  const concurrentRenewals = await Promise.all(
    Array.from({ length: 8 }, () =>
      chargeProviderNeutralMembershipPeriod({
        agreementId: agreement.id,
        membershipBillingAttemptId: billingAttempt.id,
        expectedPeriodStart: periodStart,
        expectedPeriodEnd: periodEnd,
        amountMinor: 3_000,
        currency: "eur",
        attemptNumber: 1,
        now: periodStart,
      })
    )
  )
  const renewal =
    concurrentRenewals.find(
      (candidate) =>
        candidate.status === "SUCCEEDED" &&
        candidate.settlement?.kind === "SETTLED"
    ) || concurrentRenewals.find((candidate) => candidate.status === "SUCCEEDED")
  assert.ok(renewal, "one simultaneous membership renewal must settle")
  assert.ok(
    concurrentRenewals.every(
      (candidate) =>
        candidate.operationId === renewal.operationId &&
        candidate.paymentId === renewal.paymentId
    ),
    "simultaneous membership renewals must converge on one operation and Payment"
  )
  assert.equal(renewal.status, "SUCCEEDED")
  assert.equal(stripeAdapter.savedMethodWrites.length, recurringWritesBefore + 1)
  assert.ok(
    concurrentRenewals.some(
      (candidate) => candidate.settlement?.kind === "SETTLED"
    ),
    "one simultaneous membership renewal must perform the exact entitlement settlement"
  )
  const renewalReplay = await settleSucceededProviderNeutralMembershipRenewalOperation({
    paymentOperationId: renewal.operationId,
  })
  assert.equal(renewalReplay.kind, "ALREADY_SETTLED")
  assert.equal(
    await db.clientCreditGrant.count({
      where: {
        paymentId: renewal.paymentId,
        clientBookingPlanId: membershipPlan.id,
        kind: "MEMBERSHIP",
      },
    }),
    1
  )

  // If the provider outcome is already terminal but a local settlement step
  // fails, the webhook may eventually dead-letter; the exact operation must
  // still remain selectable for local-only, idempotent reconciliation.
  const renewalOperation = await db.paymentOperation.findUniqueOrThrow({
    where: { id: renewal.operationId },
  })
  assert.ok(renewalOperation.providerResourceId)
  await db.membershipBillingAttempt.update({
    where: { id: billingAttempt.id },
    data: { paymentOperationId: null },
  })
  const settlementRetryEvent = await db.providerWebhookEvent.create({
    data: {
      endpointId: stripeWebhookEndpoint.id,
      providerAccountId: stripeAccount.id,
      studioId: studio.id,
      providerEventId: `event_settlement_retry_${runId}`,
      eventType: "payment.succeeded",
      providerCreatedAt: new Date(),
      payload: {
        paymentId: renewal.paymentId,
        _current: {
          version: 1,
          resourceType: "PAYMENT",
          resourceId: renewalOperation.providerResourceId,
          normalizedStatus: "SUCCEEDED",
        },
      },
    },
  })
  const writesBeforeSettlementRetry = stripeAdapter.savedMethodWrites.length
  const failedSettlementWebhook = await processProviderWebhookInbox({
    workerId: `e2e-settlement-retry-webhook-${runId}`,
  })
  assert.equal(failedSettlementWebhook.retrying, 1)
  const markedRenewalOperation = await db.paymentOperation.findUniqueOrThrow({
    where: { id: renewal.operationId },
  })
  assert.equal(
    markedRenewalOperation.lastErrorCode,
    "PROVIDER_SETTLEMENT_RETRY_REQUIRED"
  )
  assert.ok(markedRenewalOperation.nextRetryAt)
  await db.membershipBillingAttempt.update({
    where: { id: billingAttempt.id },
    data: { paymentOperationId: renewal.operationId },
  })
  const localSettlementRetry = await processProviderPaymentReconciliation({
    limit: 10,
    workerId: `e2e-settlement-retry-reconciliation-${runId}`,
    now: new Date(markedRenewalOperation.nextRetryAt!.getTime() + 1_000),
  })
  assert.equal(localSettlementRetry.resolved, 1)
  assert.equal(
    stripeAdapter.savedMethodWrites.length,
    writesBeforeSettlementRetry,
    "retrying terminal local settlement must never call the provider again"
  )
  assert.equal(
    (
      await db.paymentOperation.findUniqueOrThrow({
        where: { id: renewal.operationId },
      })
    ).lastErrorCode,
    null
  )
  assert.equal(
    await db.clientCreditGrant.count({
      where: { paymentId: renewal.paymentId },
    }),
    1,
    "durable terminal settlement retry must not grant credits twice"
  )
  await db.providerWebhookEvent.delete({
    where: { id: settlementRetryEvent.id },
  })

  // Memberships use the same read-only reconciliation policy. A first
  // canonical PROCESSING read stays OUTCOME_UNKNOWN and scheduled; the later
  // success settles one exact credit grant while preserving the conservative
  // auto-renew stop created during uncertainty.
  const delayedMembershipStart = new Date(
    Math.max(Date.now(), periodStart.getTime() + 1)
  )
  const delayedMembershipEnd = resolveMembershipBillingPeriodEnd({
    billingPeriodStart: delayedMembershipStart,
    billingInterval: "month",
    billingIntervalCount: 1,
  })
  assert.ok(delayedMembershipEnd)
  const delayedMembershipPlan = await db.clientBookingPlan.create({
    data: {
      studioId: studio.id,
      clientId: client.id,
      locationId: dublin.id,
      kind: "MEMBERSHIP",
      status: "active",
      title: "Delayed Membership E2E",
      description: "Reconciliation liveness regression",
      autoRenew: true,
      creditsPerInterval: 4,
      creditsUsedInInterval: 0,
      pricePerCycle: 30,
      currency: "eur",
      billingInterval: "month",
      billingIntervalCount: 1,
      currentIntervalStart: new Date(
        delayedMembershipStart.getTime() - 30 * 24 * 60 * 60_000
      ),
      currentIntervalEnd: delayedMembershipStart,
      nextChargeAt: delayedMembershipStart,
      source: "provider_neutral",
      stripeProcessor: "PROVIDER_NEUTRAL",
      metadata: {
        version: 1,
        billingOwner: "PROVIDER_NEUTRAL",
        provider: "STRIPE",
        providerAccountId: stripeAccount.id,
        initialPaymentId: membershipSetup.paymentId,
        providerBookingRenewalIdentity: {
          version: 1,
          intentOwner: true,
          activationState: "PENDING_AUTHORITY",
          planKind: "MEMBERSHIP",
          locationId: dublin.id,
          currency: "eur",
          renewalAmountMinor: 3_000,
          benefitCredits: 4,
        },
      },
    },
  })
  const delayedMembershipAgreement =
    await createVerifiedProviderBillingAgreement({
      studioId: studio.id,
      clientId: client.id,
      clientBookingPlanId: delayedMembershipPlan.id,
      providerAccountId: stripeAccount.id,
      providerCustomerRefId: mandate.providerCustomerId,
      providerPaymentMethodRefId: mandate.providerPaymentMethodId,
      storedPaymentMandateId: mandate.id,
      billingMode: "CURRENT_SCHEDULED",
      effectiveFrom: consent.consentedAt,
      currentPeriodStart: delayedMembershipPlan.currentIntervalStart,
      currentPeriodEnd: delayedMembershipPlan.currentIntervalEnd,
      metadata: { source: "postgres_e2e_delayed_membership" },
    })
  const delayedMembershipAttempt = await db.membershipBillingAttempt.create({
    data: {
      studioId: studio.id,
      clientId: client.id,
      clientBookingPlanId: delayedMembershipPlan.id,
      providerBillingAgreementId: delayedMembershipAgreement.id,
      billingPeriodStart: delayedMembershipStart,
      billingPeriodEnd: delayedMembershipEnd,
      attemptNumber: 1,
      scheduledFor: delayedMembershipStart,
      attemptedAt: delayedMembershipStart,
      status: "PROCESSING",
    },
  })
  stripeAdapter.setNextSavedMethodStatus("PROCESSING")
  const writesBeforeDelayedMembership = stripeAdapter.savedMethodWrites.length
  const delayedMembershipCharge = await chargeProviderNeutralMembershipPeriod({
    agreementId: delayedMembershipAgreement.id,
    membershipBillingAttemptId: delayedMembershipAttempt.id,
    expectedPeriodStart: delayedMembershipStart,
    expectedPeriodEnd: delayedMembershipEnd!,
    amountMinor: 3_000,
    currency: "eur",
    attemptNumber: 1,
    now: delayedMembershipStart,
  })
  assert.equal(delayedMembershipCharge.status, "OUTCOME_UNKNOWN")
  assert.equal(
    stripeAdapter.savedMethodWrites.length,
    writesBeforeDelayedMembership + 1
  )
  const delayedMembershipOperation =
    await db.paymentOperation.findUniqueOrThrow({
      where: { id: delayedMembershipCharge.operationId },
    })
  assert.ok(delayedMembershipOperation.providerResourceId)
  const processingMembership = await processProviderPaymentReconciliation({
    limit: 10,
    workerId: `e2e-processing-membership-${runId}`,
    now: new Date(delayedMembershipStart.getTime() + 2_000),
  })
  assert.equal(processingMembership.processing, 1)
  const scheduledMembershipOperation =
    await db.paymentOperation.findUniqueOrThrow({
      where: { id: delayedMembershipOperation.id },
    })
  assert.equal(scheduledMembershipOperation.status, "OUTCOME_UNKNOWN")
  assert.ok(scheduledMembershipOperation.nextRetryAt)
  stripeAdapter.markProviderPaymentSucceeded(
    delayedMembershipOperation.providerResourceId!
  )
  const writesBeforeMembershipSuccess = stripeAdapter.savedMethodWrites.length
  const reconciledMembership = await processProviderPaymentReconciliation({
    limit: 10,
    workerId: `e2e-delayed-membership-${runId}`,
    now: new Date(scheduledMembershipOperation.nextRetryAt!.getTime() + 1_000),
  })
  assert.equal(reconciledMembership.succeeded, 1)
  assert.equal(reconciledMembership.manual, 0)
  assert.equal(
    stripeAdapter.savedMethodWrites.length,
    writesBeforeMembershipSuccess,
    "membership reconciliation must not create another saved-method charge"
  )
  assert.equal(
    await db.clientCreditGrant.count({
      where: {
        paymentId: delayedMembershipCharge.paymentId,
        clientBookingPlanId: delayedMembershipPlan.id,
        kind: "MEMBERSHIP",
      },
    }),
    1
  )
  const stoppedDelayedMembership =
    await db.clientBookingPlan.findUniqueOrThrow({
      where: { id: delayedMembershipPlan.id },
    })
  assert.equal(stoppedDelayedMembership.status, "ending")
  assert.equal(stoppedDelayedMembership.autoRenew, false)
  const terminalDelayedMembershipOperation =
    await db.paymentOperation.findUniqueOrThrow({
      where: { id: delayedMembershipOperation.id },
    })
  await settleTerminalProviderCheckout({
    id: terminalDelayedMembershipOperation.id,
    type: terminalDelayedMembershipOperation.type,
    status: terminalDelayedMembershipOperation.status,
    requestMetadata: terminalDelayedMembershipOperation.requestMetadata,
  })
  assert.equal(
    await db.clientCreditGrant.count({
      where: { paymentId: delayedMembershipCharge.paymentId },
    }),
    1,
    "membership terminal settlement replay must not grant credits twice"
  )

  // Vault Current-scheduled billing: the first attempt definitively fails,
  // gets one distinct day-3 operation, then succeeds. Settlement replay cannot
  // extend the period twice, and a full refund revokes only that exact period.
  const vaultInitialCheckout = await checkoutService.start({
    studioId: studio.id,
    clientId: client.id,
    locationId: null,
    amountMinor: 3_500,
    currency: "eur",
    description: "Initial Vault subscription period",
    purpose: "MANUAL_CUSTOMER_ACTION",
    origin: "IN_APP_PURCHASE",
    collectionMethod: "ONLINE",
    operationKey: `e2e-vault-initial:${runId}`,
    metadata: { type: "vault_subscription" },
    requestFingerprintPayload: {
      type: "vault_subscription",
      amountMinor: 3_500,
    },
    clientReturnUrl: `https://${studio.subdomain}.current.test/account`,
    environment: "SANDBOX",
  })
  stripeAdapter.markSucceeded(vaultInitialCheckout.paymentId)
  assert.equal(
    (await refreshService.refresh(vaultInitialCheckout.checkout.checkoutId)).status,
    "SUCCEEDED"
  )
  const vaultPlan = await db.vaultSubscriptionPlan.create({
    data: {
      studioId: studio.id,
      name: "At Home E2E",
      description: "Provider-neutral Vault renewal E2E",
      audience: "CLIENTS",
      monthlyPrice: 35,
      quarterlyPrice: 90,
      yearlyPrice: 350,
      currency: "eur",
      features: ["All courses"],
      isActive: true,
    },
  })
  // Keep the real subscription active while creating the agreement, then use
  // the worker's injected clock to cross the renewal boundary. Backdating the
  // row would correctly fail the activation safety check before this test can
  // exercise dunning.
  const vaultDueAt = new Date(Date.now() + 60_000)
  const vaultCurrentPeriodStart = new Date(vaultDueAt)
  vaultCurrentPeriodStart.setMonth(vaultCurrentPeriodStart.getMonth() - 1)
  const vaultSubscriber = await db.vaultSubscriber.create({
    data: {
      clientId: client.id,
      planId: vaultPlan.id,
      interval: "monthly",
      status: "active",
      startedAt: vaultCurrentPeriodStart,
      currentPeriodStart: vaultCurrentPeriodStart,
      currentPeriodEnd: vaultDueAt,
      paidAmount: 35,
      stripeSubscriptionId: buildVaultPaymentReference(
        vaultInitialCheckout.paymentId
      ),
      stripeConnectedAccountId: stripeAccount.id,
      stripeProcessor: "PROVIDER_NEUTRAL",
    },
  })
  const vaultAgreement = await createVerifiedProviderBillingAgreement({
    studioId: studio.id,
    clientId: client.id,
    vaultSubscriberId: vaultSubscriber.id,
    providerAccountId: stripeAccount.id,
    providerCustomerRefId: mandate.providerCustomerId,
    providerPaymentMethodRefId: mandate.providerPaymentMethodId,
    storedPaymentMandateId: mandate.id,
    billingMode: "CURRENT_SCHEDULED",
    effectiveFrom: consent.consentedAt,
    currentPeriodStart: vaultCurrentPeriodStart,
    currentPeriodEnd: vaultDueAt,
    metadata: { source: "postgres_e2e_vault" },
  })
  process.env.INTERNAL_REBILLING_ENABLED = "true"
  process.env.INTERNAL_REBILLING_ALLOW_ALL_STUDIOS = "true"
  process.env.INTERNAL_REBILLING_MAX_PROVIDER_CALLS_PER_RUN = "10"
  stripeAdapter.setNextSavedMethodStatus("FAILED")
  const writesBeforeVaultFailure = stripeAdapter.savedMethodWrites.length
  const vaultFailureRun = await processDueProviderNeutralVaultRebilling(10, {
    now: new Date(vaultDueAt.getTime() + 2_000),
  })
  assert.equal(vaultFailureRun.failed, 1)
  assert.equal(vaultFailureRun.retryScheduled, 1)
  assert.equal(
    stripeAdapter.savedMethodWrites.length,
    writesBeforeVaultFailure + 1
  )
  const firstVaultAttempt = await db.paymentOperation.findFirstOrThrow({
    where: {
      providerBillingAgreementId: vaultAgreement.id,
      operationKey: { contains: "attempt-1" },
    },
    include: { payment: true },
  })
  assert.equal(firstVaultAttempt.status, "TERMINAL_FAILED")
  assert.ok(firstVaultAttempt.nextRetryAt)
  assert.equal(firstVaultAttempt.payment?.status, "FAILED")

  const vaultRetryRun = await processDueProviderNeutralVaultRebilling(10, {
    now: new Date(firstVaultAttempt.nextRetryAt!.getTime() + 60_000),
  })
  assert.equal(vaultRetryRun.charged, 1)
  assert.equal(
    stripeAdapter.savedMethodWrites.length,
    writesBeforeVaultFailure + 2,
    "the day-3 retry must be one distinct provider write"
  )
  const vaultOperations = await db.paymentOperation.findMany({
    where: { providerBillingAgreementId: vaultAgreement.id },
    orderBy: { createdAt: "asc" },
    include: { payment: true },
  })
  assert.equal(vaultOperations.length, 2)
  assert.equal(vaultOperations[0].status, "TERMINAL_FAILED")
  assert.equal(vaultOperations[0].nextRetryAt, null)
  assert.equal(vaultOperations[1].status, "SUCCEEDED")
  assert.match(vaultOperations[0].operationKey, /attempt-1$/)
  assert.match(vaultOperations[1].operationKey, /attempt-2$/)
  const settledVaultSubscriber = await db.vaultSubscriber.findUniqueOrThrow({
    where: { id: vaultSubscriber.id },
  })
  assert.equal(settledVaultSubscriber.status, "active")
  assert.equal(
    settledVaultSubscriber.currentPeriodStart.getTime(),
    vaultDueAt.getTime()
  )
  const vaultSettlementReplay = await settleSucceededProviderVaultRenewal(
    vaultOperations[1].id
  )
  assert.equal(vaultSettlementReplay.kind, "ALREADY_SETTLED")
  const writesBeforeVaultReplay = stripeAdapter.savedMethodWrites.length
  const vaultWorkerReplay = await processDueProviderNeutralVaultRebilling(10, {
    now: new Date(firstVaultAttempt.nextRetryAt!.getTime() + 60_000),
  })
  assert.equal(
    vaultWorkerReplay.charged,
    0,
    `Vault replay summary: ${JSON.stringify(vaultWorkerReplay)}`
  )
  assert.equal(
    stripeAdapter.savedMethodWrites.length,
    writesBeforeVaultReplay,
    "a settled Vault replay must not make another provider write"
  )

  const successfulVaultPayment = vaultOperations[1].payment
  assert.ok(successfulVaultPayment)
  const vaultRefundReservation = await db.$transaction((tx) =>
    reservePaymentRefundAttempt(tx, {
      paymentId: successfulVaultPayment!.id,
      amountMinor: 3_500,
      operationKey: `e2e-vault-full-refund:${runId}`,
      source: "POSTGRES_E2E",
      reason: "Exact Vault renewal period refund",
    })
  )
  assert.equal(vaultRefundReservation.disposition, "CREATE")
  const vaultRefund = await executeReservedPaymentRefund(
    vaultRefundReservation.attempt.id
  )
  assert.equal(vaultRefund.attempt.status, "SUCCEEDED")
  const [refundedVaultSubscriber, refundedVaultAgreement] = await Promise.all([
    db.vaultSubscriber.findUniqueOrThrow({ where: { id: vaultSubscriber.id } }),
    db.providerBillingAgreement.findUniqueOrThrow({
      where: { id: vaultAgreement.id },
    }),
  ])
  assert.equal(refundedVaultSubscriber.status, "refunded")
  assert.equal(refundedVaultAgreement.status, "CANCELED")

  // A PROCESSING provider result is deliberately paused and never charged a
  // second time. Reconciliation of that exact provider payment must dispatch
  // to Vault (not membership), advance the paid period once, and reactivate
  // only the pause carrying this operation's identity.
  const delayedVaultDueAt = new Date(Date.now() + 60_000)
  const delayedVaultPeriodStart = new Date(delayedVaultDueAt)
  delayedVaultPeriodStart.setMonth(delayedVaultPeriodStart.getMonth() - 1)
  const delayedVaultSubscriber = await db.vaultSubscriber.create({
    data: {
      clientId: client.id,
      planId: vaultPlan.id,
      interval: "monthly",
      status: "active",
      startedAt: delayedVaultPeriodStart,
      currentPeriodStart: delayedVaultPeriodStart,
      currentPeriodEnd: delayedVaultDueAt,
      paidAmount: 35,
      stripeSubscriptionId: buildVaultPaymentReference(
        vaultInitialCheckout.paymentId
      ),
      stripeConnectedAccountId: stripeAccount.id,
      stripeProcessor: "PROVIDER_NEUTRAL",
    },
  })
  const delayedVaultAgreement = await createVerifiedProviderBillingAgreement({
    studioId: studio.id,
    clientId: client.id,
    vaultSubscriberId: delayedVaultSubscriber.id,
    providerAccountId: stripeAccount.id,
    providerCustomerRefId: mandate.providerCustomerId,
    providerPaymentMethodRefId: mandate.providerPaymentMethodId,
    storedPaymentMandateId: mandate.id,
    billingMode: "CURRENT_SCHEDULED",
    effectiveFrom: consent.consentedAt,
    currentPeriodStart: delayedVaultPeriodStart,
    currentPeriodEnd: delayedVaultDueAt,
    metadata: { source: "postgres_e2e_delayed_vault" },
  })
  stripeAdapter.setNextSavedMethodStatus("PROCESSING")
  const writesBeforeDelayedVault = stripeAdapter.savedMethodWrites.length
  const delayedVaultRun = await processDueProviderNeutralVaultRebilling(10, {
    now: new Date(delayedVaultDueAt.getTime() + 2_000),
  })
  assert.equal(delayedVaultRun.outcomeUnknown, 1)
  assert.equal(
    stripeAdapter.savedMethodWrites.length,
    writesBeforeDelayedVault + 1
  )
  const delayedVaultOperation = await db.paymentOperation.findFirstOrThrow({
    where: { providerBillingAgreementId: delayedVaultAgreement.id },
    include: { payment: true },
  })
  assert.equal(delayedVaultOperation.status, "OUTCOME_UNKNOWN")
  assert.ok(delayedVaultOperation.providerResourceId)
  assert.equal(delayedVaultOperation.payment?.status, "PROCESSING")
  const [pausedDelayedAgreement, pausedDelayedSubscriber] = await Promise.all([
    db.providerBillingAgreement.findUniqueOrThrow({
      where: { id: delayedVaultAgreement.id },
    }),
    db.vaultSubscriber.findUniqueOrThrow({
      where: { id: delayedVaultSubscriber.id },
    }),
  ])
  assert.equal(pausedDelayedAgreement.status, "PAUSED")
  assert.equal(pausedDelayedSubscriber.status, "paused")
  assert.equal(
    (pausedDelayedAgreement.metadata as Record<string, unknown>)
      .paymentOperationId,
    delayedVaultOperation.id
  )

  const writesBeforeDelayedReconciliation =
    stripeAdapter.savedMethodWrites.length
  const stillProcessingVault = await processProviderPaymentReconciliation({
    limit: 10,
    workerId: `e2e-processing-vault-${runId}`,
    now: new Date(delayedVaultDueAt.getTime() + 5_000),
  })
  assert.equal(stillProcessingVault.processing, 1)
  assert.equal(stillProcessingVault.succeeded, 0)
  const scheduledDelayedVaultOperation =
    await db.paymentOperation.findUniqueOrThrow({
      where: { id: delayedVaultOperation.id },
    })
  assert.equal(scheduledDelayedVaultOperation.status, "OUTCOME_UNKNOWN")
  assert.ok(scheduledDelayedVaultOperation.nextRetryAt)
  assert.equal(
    scheduledDelayedVaultOperation.lastErrorCode,
    "PROVIDER_RECONCILIATION_STILL_PROCESSING"
  )
  assert.equal(
    stripeAdapter.savedMethodWrites.length,
    writesBeforeDelayedReconciliation,
    "a still-processing reconciliation read must never write another charge"
  )

  stripeAdapter.markProviderPaymentSucceeded(
    delayedVaultOperation.providerResourceId!
  )
  const delayedReconciliation = await processProviderPaymentReconciliation({
    limit: 10,
    workerId: `e2e-delayed-vault-${runId}`,
    now: new Date(
      scheduledDelayedVaultOperation.nextRetryAt!.getTime() + 1_000
    ),
  })
  assert.equal(delayedReconciliation.succeeded, 1)
  assert.equal(delayedReconciliation.manual, 0)
  assert.equal(
    stripeAdapter.savedMethodWrites.length,
    writesBeforeDelayedReconciliation,
    "reconciliation must consume the existing provider payment without another charge"
  )
  const [settledDelayedOperation, settledDelayedAgreement, settledDelayedSubscriber] =
    await Promise.all([
      db.paymentOperation.findUniqueOrThrow({
        where: { id: delayedVaultOperation.id },
      }),
      db.providerBillingAgreement.findUniqueOrThrow({
        where: { id: delayedVaultAgreement.id },
      }),
      db.vaultSubscriber.findUniqueOrThrow({
        where: { id: delayedVaultSubscriber.id },
      }),
    ])
  assert.equal(settledDelayedOperation.status, "SUCCEEDED")
  assert.equal(settledDelayedAgreement.status, "ACTIVE")
  assert.equal(settledDelayedSubscriber.status, "active")
  assert.equal(
    settledDelayedSubscriber.currentPeriodStart.getTime(),
    delayedVaultDueAt.getTime()
  )
  assert.equal(
    settledDelayedAgreement.currentPeriodEnd?.getTime(),
    settledDelayedSubscriber.currentPeriodEnd.getTime()
  )
  const delayedSettledPeriodEnd =
    settledDelayedSubscriber.currentPeriodEnd.getTime()
  await settleTerminalProviderCheckout({
    id: settledDelayedOperation.id,
    type: settledDelayedOperation.type,
    status: settledDelayedOperation.status,
    requestMetadata: settledDelayedOperation.requestMetadata,
  })
  const delayedReplaySubscriber = await db.vaultSubscriber.findUniqueOrThrow({
    where: { id: delayedVaultSubscriber.id },
  })
  assert.equal(
    delayedReplaySubscriber.currentPeriodEnd.getTime(),
    delayedSettledPeriodEnd,
    "terminal settlement replay must not extend the Vault period twice"
  )
  assert.equal(
    stripeAdapter.savedMethodWrites.length,
    writesBeforeDelayedReconciliation,
    "terminal settlement replay must never perform another provider write"
  )

  // Keep the existing report totals stable; the database itself is disposable,
  // but this scenario has finished and owns these exact rows.
  await db.$transaction(async (tx) => {
    await tx.paymentOperationAttempt.deleteMany({
      where: { operationId: delayedVaultOperation.id },
    })
    await tx.paymentOperation.delete({
      where: { id: delayedVaultOperation.id },
    })
    await tx.payment.delete({
      where: { id: delayedVaultOperation.payment!.id },
    })
    await tx.providerBillingAgreement.delete({
      where: { id: delayedVaultAgreement.id },
    })
    await tx.vaultSubscriber.delete({
      where: { id: delayedVaultSubscriber.id },
    })
  })

  // A delayed checkout finalizer cannot resurrect authority after a payment
  // method or its consent has been revoked. Restore the rows only as explicit
  // E2E fixture setup so the later account-loss flow can exercise the same
  // original authority independently.
  const authorityRevokedAt = new Date()
  await db.$transaction(async (tx) => {
    await tx.providerPaymentMethod.update({
      where: { id: mandate.providerPaymentMethodId },
      data: {
        status: "REVOKED",
        reusable: false,
        revokedAt: authorityRevokedAt,
      },
    })
    await tx.storedPaymentMandate.update({
      where: { id: mandate.id },
      data: { status: "REVOKED", revokedAt: authorityRevokedAt },
    })
  })
  await assert.rejects(
    () => recordVerifiedStoredPaymentAuthority(authorityInput),
    /not exact active authority/
  )
  const [stillRevokedMethod, stillRevokedMandate] = await Promise.all([
    db.providerPaymentMethod.findUniqueOrThrow({
      where: { id: mandate.providerPaymentMethodId },
    }),
    db.storedPaymentMandate.findUniqueOrThrow({ where: { id: mandate.id } }),
  ])
  assert.equal(stillRevokedMethod.status, "REVOKED")
  assert.equal(stillRevokedMethod.reusable, false)
  assert.equal(stillRevokedMethod.revokedAt?.getTime(), authorityRevokedAt.getTime())
  assert.equal(stillRevokedMandate.status, "REVOKED")
  assert.equal(stillRevokedMandate.revokedAt?.getTime(), authorityRevokedAt.getTime())
  await db.$transaction(async (tx) => {
    await tx.providerPaymentMethod.update({
      where: { id: mandate.providerPaymentMethodId },
      data: { status: "ACTIVE", reusable: true, revokedAt: null },
    })
    await tx.storedPaymentMandate.update({
      where: { id: mandate.id },
      data: { status: "ACTIVE", revokedAt: null },
    })
  })

  // Payment-method replacement is a provider setup, not a payment. Start with
  // a separate member whose old Stripe authority is still valid, pause both a
  // dated membership and a no-expiry pack, then recover them through the exact
  // Mollie OFF_SESSION route for Dublin. The canonical setup read is the only
  // proof allowed to create the replacement mandate.
  const recoveryClient = await db.client.create({
    data: {
      studioId: studio.id,
      email: `recovery-client-${runId}@current.test`,
      firstName: "Recovery",
      lastName: "Client",
    },
  })
  const recoveryConsent = createProviderRecurringConsentEvidence({
    request: { accepted: true, version: 1 },
    checkoutBaseUrl: "https://current.test",
    source: "web_booking",
    evidence: {
      userAgentClass: "e2e-recovery",
      ipEvidenceRef: `ip_recovery_${runId}`,
    },
  })
  const recoveryStripeCustomer =
    await prepareProviderRecurringCheckoutCustomer({
      studioId: studio.id,
      client: {
        id: recoveryClient.id,
        email: recoveryClient.email,
        firstName: recoveryClient.firstName,
        lastName: recoveryClient.lastName,
        phone: recoveryClient.phone,
      },
      locationId: dublin.id,
      currency: "eur",
    })
  const recoveryOldMethodId = `pm_recovery_old_${runId}`
  const recoveryOldMandateId = `mandate_recovery_old_${runId}`
  const recoveryAuthorityCheckout = await checkoutService.start({
    studioId: studio.id,
    clientId: recoveryClient.id,
    locationId: dublin.id,
    amountMinor: 100,
    currency: "eur",
    description: "Recovery fixture authority payment",
    purpose: "MEMBERSHIP_PAYMENT_METHOD_UPDATE",
    origin: "MEMBERSHIP",
    collectionMethod: "ONLINE",
    operationKey: `e2e-recovery-old-authority:${runId}`,
    metadata: { kind: "payment_method_recovery_fixture" },
    requestFingerprintPayload: {
      kind: "payment_method_recovery_fixture",
      amountMinor: 100,
    },
    clientReturnUrl: `https://${studio.subdomain}.current.test/account`,
    clientCancelUrl: `https://${studio.subdomain}.current.test/account`,
    environment: "SANDBOX",
    savePaymentMethod: true,
    storedCredentialUsage: "RECURRING",
    providerCustomerId: recoveryStripeCustomer.externalCustomerId,
    expectedProviderAccountId: stripeAccount.id,
    paymentData: {
      initialProviderCustomerRefId:
        recoveryStripeCustomer.providerCustomerRefId,
    },
    localMetadata: asJson({
      recurringConsent: {
        ...recoveryConsent,
        consentedAt: recoveryConsent.consentedAt.toISOString(),
      },
    }),
  })
  stripeAdapter.markSucceeded(recoveryAuthorityCheckout.paymentId, {
    customerId: recoveryStripeCustomer.externalCustomerId,
    paymentMethodId: recoveryOldMethodId,
    mandateId: recoveryOldMandateId,
  })
  await assert.rejects(
    refreshService.refresh(recoveryAuthorityCheckout.checkout.checkoutId),
    (error: unknown) =>
      error instanceof ProviderCheckoutRefreshError &&
      error.code === "CHECKOUT_SETTLEMENT_RETRY_REQUIRED",
    "a recovery authority payment must remain visible until its dedicated finalizer succeeds"
  )
  const recoveryAuthorityState = await loadProviderCheckoutOperation(
    recoveryAuthorityCheckout.checkout.checkoutId
  )
  assert.ok(recoveryAuthorityState)
  assert.equal(recoveryAuthorityState.status, "SUCCEEDED")
  const recoveryOldMandate = await recordVerifiedStoredPaymentAuthority({
    studioId: studio.id,
    clientId: recoveryClient.id,
    providerAccountId: stripeAccount.id,
    externalCustomerId: recoveryStripeCustomer.externalCustomerId,
    externalPaymentMethodId: recoveryOldMethodId,
    paymentMethodType: "CARD",
    brand: "visa",
    last4: "4242",
    expiryMonth: 12,
    expiryYear: 2032,
    externalMandateId: recoveryOldMandateId,
    initialPaymentId: recoveryAuthorityCheckout.paymentId,
    initialProviderTransactionId:
      recoveryAuthorityState.providerTransactionId ||
      recoveryAuthorityState.providerResourceId ||
      "",
    usage: "RECURRING",
    consent: {
      version: recoveryConsent.version,
      source: recoveryConsent.source,
      termsTextHash: recoveryConsent.termsTextHash,
      termsUrl: recoveryConsent.termsUrl,
      consentedAt: recoveryConsent.consentedAt,
    },
    evidence: asJson(recoveryConsent.evidence),
  })
  const recoveryBoundary = new Date(Date.now() + 20 * 24 * 60 * 60_000)
  const recoveryPeriodStart = new Date(
    recoveryBoundary.getTime() - 30 * 24 * 60 * 60_000
  )
  const recoveryMembershipPlan = await db.clientBookingPlan.create({
    data: {
      studioId: studio.id,
      clientId: recoveryClient.id,
      locationId: dublin.id,
      kind: "MEMBERSHIP",
      status: "active",
      title: "Recovery Membership",
      autoRenew: true,
      creditsPerInterval: 4,
      creditsUsedInInterval: 0,
      pricePerCycle: 30,
      currency: "eur",
      billingInterval: "month",
      billingIntervalCount: 1,
      currentIntervalStart: recoveryPeriodStart,
      currentIntervalEnd: recoveryBoundary,
      nextChargeAt: null,
      source: "provider_neutral",
      stripeProcessor: "PROVIDER_NEUTRAL",
      metadata: {
        version: 1,
        billingOwner: "PROVIDER_NEUTRAL",
        provider: "STRIPE",
        providerAccountId: stripeAccount.id,
        initialPaymentId: recoveryAuthorityCheckout.paymentId,
        providerBookingRenewalIdentity: {
          version: 1,
          intentOwner: true,
          activationState: "PENDING_AUTHORITY",
          planKind: "MEMBERSHIP",
          locationId: dublin.id,
          currency: "eur",
          renewalAmountMinor: 3_000,
          benefitCredits: 4,
        },
      },
    },
  })
  const recoveryPackPlan = await db.clientBookingPlan.create({
    data: {
      studioId: studio.id,
      clientId: recoveryClient.id,
      locationId: dublin.id,
      kind: "PACK",
      status: "active",
      title: "Recovery No-expiry Pack",
      autoRenew: true,
      creditsPerRenewal: 3,
      pricePerCycle: 12,
      currency: "eur",
      currentIntervalStart: recoveryPeriodStart,
      currentIntervalEnd: null,
      nextChargeAt: null,
      lastRenewedAt: recoveryPeriodStart,
      source: "provider_neutral",
      stripeProcessor: "PROVIDER_NEUTRAL",
      metadata: {
        version: 1,
        billingOwner: "PROVIDER_NEUTRAL",
        provider: "STRIPE",
        providerAccountId: stripeAccount.id,
        initialPaymentId: recoveryAuthorityCheckout.paymentId,
        offerId: `recovery_pack_offer_${runId}`,
        providerCreditRenewalIdentity: {
          version: 1,
          intentOwner: true,
          activationState: "PENDING_AUTHORITY",
          purchaseAttemptId: `recovery_pack_purchase_${runId}`,
          offerId: `recovery_pack_offer_${runId}`,
          locationId: dublin.id,
          renewalAmountMinor: 1_200,
          currency: "eur",
        },
      },
    },
  })
  const [recoveryOldMembershipAgreement, recoveryOldPackAgreement] =
    await Promise.all([
      createVerifiedProviderBillingAgreement({
        studioId: studio.id,
        clientId: recoveryClient.id,
        clientBookingPlanId: recoveryMembershipPlan.id,
        providerAccountId: stripeAccount.id,
        providerCustomerRefId: recoveryOldMandate.providerCustomerId,
        providerPaymentMethodRefId:
          recoveryOldMandate.providerPaymentMethodId,
        storedPaymentMandateId: recoveryOldMandate.id,
        billingMode: "CURRENT_SCHEDULED",
        effectiveFrom: recoveryConsent.consentedAt,
        currentPeriodStart: recoveryPeriodStart,
        currentPeriodEnd: recoveryBoundary,
        metadata: { source: "postgres_e2e_recovery_membership" },
      }),
      createVerifiedProviderBillingAgreement({
        studioId: studio.id,
        clientId: recoveryClient.id,
        clientBookingPlanId: recoveryPackPlan.id,
        providerAccountId: stripeAccount.id,
        providerCustomerRefId: recoveryOldMandate.providerCustomerId,
        providerPaymentMethodRefId:
          recoveryOldMandate.providerPaymentMethodId,
        storedPaymentMandateId: recoveryOldMandate.id,
        billingMode: "CURRENT_SCHEDULED",
        effectiveFrom: recoveryConsent.consentedAt,
        currentPeriodStart: recoveryPeriodStart,
        currentPeriodEnd: null,
        metadata: { source: "postgres_e2e_recovery_pack" },
      }),
    ])
  await db.providerBillingAgreement.updateMany({
    where: {
      id: {
        in: [
          recoveryOldMembershipAgreement.id,
          recoveryOldPackAgreement.id,
        ],
      },
    },
    data: { status: "PAUSED" },
  })
  await db.clientBookingPlan.updateMany({
    where: {
      id: { in: [recoveryMembershipPlan.id, recoveryPackPlan.id] },
    },
    data: {
      status: "payment_method_required",
      nextChargeAt: null,
      billingFailureMessage:
        "Enter a replacement payment method before automatic billing resumes.",
    },
  })
  await activateStudioPaymentRoute({
    studioId: studio.id,
    userId: owner.id,
    providerAccountId: mollieAccount.id,
    locationId: dublin.id,
    currency: "eur",
    purpose: "OFF_SESSION",
    environment: "SANDBOX",
    requiredCapabilities: ["OFF_SESSION_PAYMENTS"],
  })
  await activateStudioPaymentRoute({
    studioId: studio.id,
    userId: owner.id,
    providerAccountId: mollieAccount.id,
    locationId: dublin.id,
    currency: "eur",
    purpose: "SAVED_METHOD_SETUP",
    environment: "SANDBOX",
    requiredCapabilities: ["SAVED_PAYMENT_METHODS"],
  })
  const recoveryNow = new Date()
  const paymentsBeforeRecoverySetup = await db.payment.count({
    where: { studioId: studio.id },
  })
  const mollieCheckoutsBeforeRecovery = mollieAdapter.checkoutWrites.length
  const mollieChargesBeforeRecovery = mollieAdapter.savedMethodWrites.length
  const mollieSetupsBeforeRecovery = mollieAdapter.setupWrites.length
  const preparedMembershipRecovery =
    await prepareProviderPlanPaymentMethodRecovery({
      studioId: studio.id,
      clientId: recoveryClient.id,
      planId: recoveryMembershipPlan.id,
      consentRequest: { accepted: true, version: 1 },
      now: recoveryNow,
    })
  if (preparedMembershipRecovery.completed) {
    throw new Error("new membership recovery unexpectedly replayed")
  }
  assert.equal(
    mollieAdapter.setupWrites.length,
    mollieSetupsBeforeRecovery + 1
  )
  assert.equal(mollieAdapter.checkoutWrites.length, mollieCheckoutsBeforeRecovery)
  assert.equal(mollieAdapter.savedMethodWrites.length, mollieChargesBeforeRecovery)
  assert.equal(
    await db.payment.count({ where: { studioId: studio.id } }),
    paymentsBeforeRecoverySetup,
    "opening a replacement payment-method setup must not create a Payment"
  )
  await assert.rejects(
    () =>
      confirmProviderPlanPaymentMethodRecovery({
        studioId: studio.id,
        clientId: recoveryClient.id,
        planId: recoveryMembershipPlan.id,
        operationId: preparedMembershipRecovery.operationId,
        providerSetupId: `${preparedMembershipRecovery.providerSetupId}_fabricated`,
        now: new Date(),
      }),
    /does not match|setup/i
  )
  const recoveryMollieCustomerId =
    mollieAdapter.setupWrites.at(-1)?.providerCustomerId
  assert.ok(recoveryMollieCustomerId)
  const recoveryMembershipMethodId = `pm_recovery_membership_${runId}`
  mollieAdapter.markSetupSucceeded(
    preparedMembershipRecovery.providerSetupId,
    {
      providerPaymentMethodId: recoveryMembershipMethodId,
      providerCustomerId: recoveryStripeCustomer.externalCustomerId,
    }
  )
  await assert.rejects(
    () =>
      confirmProviderPlanPaymentMethodRecovery({
        studioId: studio.id,
        clientId: recoveryClient.id,
        planId: recoveryMembershipPlan.id,
        operationId: preparedMembershipRecovery.operationId,
        providerSetupId: preparedMembershipRecovery.providerSetupId,
        now: new Date(),
      }),
    /not confirmed/i,
    "a setup claiming the old account's customer must not cross provider scope"
  )
  mollieAdapter.markSetupSucceeded(
    preparedMembershipRecovery.providerSetupId,
    {
      providerPaymentMethodId: recoveryMembershipMethodId,
      providerCustomerId: recoveryMollieCustomerId,
    }
  )
  const membershipRecovery =
    await confirmProviderPlanPaymentMethodRecovery({
      studioId: studio.id,
      clientId: recoveryClient.id,
      planId: recoveryMembershipPlan.id,
      operationId: preparedMembershipRecovery.operationId,
      providerSetupId: preparedMembershipRecovery.providerSetupId,
      now: new Date(),
    })
  assert.equal(membershipRecovery.success, true)
  const [
    recoveredMembershipPlan,
    recoveredMembershipAgreements,
    recoveredMembershipMandate,
    recoveredMembershipOperation,
  ] = await Promise.all([
    db.clientBookingPlan.findUniqueOrThrow({
      where: { id: recoveryMembershipPlan.id },
    }),
    db.providerBillingAgreement.findMany({
      where: { clientBookingPlanId: recoveryMembershipPlan.id },
      orderBy: { version: "asc" },
    }),
    db.storedPaymentMandate.findUniqueOrThrow({
      where: {
        setupPaymentOperationId:
          preparedMembershipRecovery.operationId,
      },
    }),
    db.paymentOperation.findUniqueOrThrow({
      where: { id: preparedMembershipRecovery.operationId },
      include: { attempts: true },
    }),
  ])
  assert.equal(recoveredMembershipOperation.type, "SETUP_PAYMENT_METHOD")
  assert.equal(recoveredMembershipOperation.status, "SUCCEEDED")
  assert.equal(recoveredMembershipOperation.paymentId, null)
  assert.equal(recoveredMembershipOperation.attempts.length, 1)
  assert.equal(recoveredMembershipOperation.attempts[0].status, "SUCCEEDED")
  assert.equal(recoveredMembershipMandate.initialPaymentId, null)
  assert.equal(
    recoveredMembershipMandate.setupPaymentOperationId,
    recoveredMembershipOperation.id
  )
  assert.equal(recoveredMembershipAgreements.length, 2)
  assert.equal(recoveredMembershipAgreements[0].status, "SUPERSEDED")
  assert.equal(
    recoveredMembershipAgreements[0].effectiveUntil?.getTime(),
    recoveryBoundary.getTime()
  )
  assert.equal(recoveredMembershipAgreements[1].status, "ACTIVE")
  assert.equal(
    recoveredMembershipAgreements[1].effectiveFrom?.getTime(),
    recoveryBoundary.getTime()
  )
  assert.equal(
    recoveredMembershipAgreements[1].providerAccountId,
    mollieAccount.id
  )
  assert.equal(recoveredMembershipPlan.status, "active")
  assert.equal(recoveredMembershipPlan.autoRenew, true)
  assert.equal(
    recoveredMembershipPlan.nextChargeAt?.getTime(),
    recoveryBoundary.getTime()
  )
  assert.equal(
    await db.payment.count({ where: { studioId: studio.id } }),
    paymentsBeforeRecoverySetup,
    "confirming a replacement setup must not create a Payment or charge"
  )
  const authorityRowsAfterMembershipRecovery = await Promise.all([
    db.storedPaymentMandate.count({
      where: { setupPaymentOperationId: recoveredMembershipOperation.id },
    }),
    db.providerBillingAgreement.count({
      where: {
        clientBookingPlanId: recoveryMembershipPlan.id,
        providerAccountId: mollieAccount.id,
      },
    }),
  ])
  const membershipConfirmReplay =
    await confirmProviderPlanPaymentMethodRecovery({
      studioId: studio.id,
      clientId: recoveryClient.id,
      planId: recoveryMembershipPlan.id,
      operationId: preparedMembershipRecovery.operationId,
      providerSetupId: preparedMembershipRecovery.providerSetupId,
      now: new Date(),
    })
  assert.equal(membershipConfirmReplay.success, true)
  assert.deepEqual(
    await Promise.all([
      db.storedPaymentMandate.count({
        where: { setupPaymentOperationId: recoveredMembershipOperation.id },
      }),
      db.providerBillingAgreement.count({
        where: {
          clientBookingPlanId: recoveryMembershipPlan.id,
          providerAccountId: mollieAccount.id,
        },
      }),
    ]),
    authorityRowsAfterMembershipRecovery
  )
  const operationCountBeforeMembershipPrepareReplay =
    await db.paymentOperation.count({ where: { studioId: studio.id } })
  const membershipPrepareReplay =
    await prepareProviderPlanPaymentMethodRecovery({
      studioId: studio.id,
      clientId: recoveryClient.id,
      planId: recoveryMembershipPlan.id,
      consentRequest: { accepted: true, version: 1 },
      now: new Date(),
    })
  assert.equal(membershipPrepareReplay.completed, true)
  assert.equal(
    mollieAdapter.setupWrites.length,
    mollieSetupsBeforeRecovery + 1,
    "an exact completed recovery replay must not open another provider setup"
  )
  assert.equal(
    await db.paymentOperation.count({ where: { studioId: studio.id } }),
    operationCountBeforeMembershipPrepareReplay,
    "an exact completed recovery replay must not reserve another operation"
  )
  assert.equal(
    await db.payment.count({ where: { studioId: studio.id } }),
    paymentsBeforeRecoverySetup
  )

  const preparedPackRecovery = await prepareProviderPlanPaymentMethodRecovery({
    studioId: studio.id,
    clientId: recoveryClient.id,
    planId: recoveryPackPlan.id,
    consentRequest: { accepted: true, version: 1 },
    now: new Date(),
  })
  if (preparedPackRecovery.completed) {
    throw new Error("new pack recovery unexpectedly replayed")
  }
  const recoveryPackMethodId = `pm_recovery_pack_${runId}`
  mollieAdapter.markSetupSucceeded(preparedPackRecovery.providerSetupId, {
    providerPaymentMethodId: recoveryPackMethodId,
    providerCustomerId: recoveryMollieCustomerId,
  })
  const packRecovery = await confirmProviderPlanPaymentMethodRecovery({
    studioId: studio.id,
    clientId: recoveryClient.id,
    planId: recoveryPackPlan.id,
    operationId: preparedPackRecovery.operationId,
    providerSetupId: preparedPackRecovery.providerSetupId,
    now: new Date(),
  })
  assert.equal(packRecovery.success, true)
  const [recoveredPackPlan, recoveredPackAgreements] = await Promise.all([
    db.clientBookingPlan.findUniqueOrThrow({
      where: { id: recoveryPackPlan.id },
    }),
    db.providerBillingAgreement.findMany({
      where: { clientBookingPlanId: recoveryPackPlan.id },
      orderBy: { version: "asc" },
    }),
  ])
  assert.equal(recoveredPackPlan.status, "active")
  assert.equal(recoveredPackPlan.nextChargeAt, null)
  assert.equal(recoveredPackAgreements.length, 2)
  assert.equal(recoveredPackAgreements[0].status, "SUPERSEDED")
  assert.equal(recoveredPackAgreements[0].effectiveUntil, null)
  assert.equal(recoveredPackAgreements[1].status, "ACTIVE")
  assert.equal(recoveredPackAgreements[1].effectiveFrom, null)
  assert.equal(recoveredPackAgreements[1].currentPeriodEnd, null)
  const recoveredPackMetadata = recoveredPackAgreements[1]
    .metadata as Record<string, unknown>
  assert.equal(
    recoveredPackMetadata.switchBoundary,
    "NEXT_ZERO_CREDIT_REFILL"
  )
  assert.equal(recoveredPackMetadata.switchBoundaryVersion, 1)
  const recoveryPackCredit = await db.clientCreditGrant.create({
    data: {
      studioId: studio.id,
      clientId: recoveryClient.id,
      locationId: dublin.id,
      clientBookingPlanId: recoveryPackPlan.id,
      kind: "PACK",
      status: "ACTIVE",
      title: "Existing recovery pack credits",
      totalCredits: 1,
      remainingCredits: 1,
      amountPaid: 0,
      currency: "eur",
      source: "postgres_e2e_recovery_boundary",
    },
  })
  const writesBeforePositivePackBalance =
    mollieAdapter.savedMethodWrites.length
  const positivePackBalance = await triggerProviderNeutralPackAutoRenew(
    recoveryPackPlan.id
  )
  assert.equal(positivePackBalance.renewed, false)
  assert.equal(positivePackBalance.reason, "credits_remaining")
  assert.equal(
    mollieAdapter.savedMethodWrites.length,
    writesBeforePositivePackBalance,
    "the no-expiry switch marker must not charge while locked credits remain"
  )
  await db.clientCreditGrant.update({
    where: { id: recoveryPackCredit.id },
    data: { status: "USED", remainingCredits: 0 },
  })
  const concurrentZeroBalancePackRenewals = await Promise.all(
    Array.from({ length: 8 }, () =>
      triggerProviderNeutralPackAutoRenew(recoveryPackPlan.id)
    )
  )
  const zeroBalancePackRenewal = concurrentZeroBalancePackRenewals.find(
    (candidate) => candidate.renewed
  )
  const zeroBalancePackDiagnostic = zeroBalancePackRenewal
    ? null
    : await db.clientBookingPlan.findUnique({
        where: { id: recoveryPackPlan.id },
        select: {
          status: true,
          autoRenew: true,
          billingFailureMessage: true,
          providerBillingAgreements: {
            select: {
              status: true,
              providerAccount: {
                select: { status: true, acceptsNewPayments: true },
              },
              providerPaymentMethod: {
                select: { status: true, reusable: true },
              },
              storedPaymentMandate: {
                select: {
                  status: true,
                  usage: true,
                  initialPaymentId: true,
                  setupPaymentOperationId: true,
                },
              },
            },
          },
        },
      })
  assert.ok(
    zeroBalancePackRenewal,
    `one simultaneous zero-credit pack renewal must settle: ${JSON.stringify({ results: concurrentZeroBalancePackRenewals, diagnostic: zeroBalancePackDiagnostic })}`
  )
  assert.equal(zeroBalancePackRenewal.renewed, true)
  assert.equal(zeroBalancePackRenewal.reason, "succeeded")
  assert.equal(
    mollieAdapter.savedMethodWrites.length,
    writesBeforePositivePackBalance + 1
  )
  const zeroBoundaryRenewalOperation =
    await db.paymentOperation.findFirstOrThrow({
      where: {
        providerBillingAgreementId: recoveredPackAgreements[1].id,
        type: "CHARGE_SAVED_METHOD",
      },
      include: { payment: true },
    })
  assert.equal(zeroBoundaryRenewalOperation.status, "SUCCEEDED")
  assert.equal(zeroBoundaryRenewalOperation.providerAccountId, mollieAccount.id)
  assert.equal(zeroBoundaryRenewalOperation.payment?.status, "SUCCEEDED")
  assert.equal(
    await db.clientCreditGrant.count({
      where: { paymentId: zeroBoundaryRenewalOperation.paymentId || undefined },
    }),
    1
  )
  const zeroBalancePackReplay = await triggerProviderNeutralPackAutoRenew(
    recoveryPackPlan.id
  )
  assert.equal(zeroBalancePackReplay.renewed, false)
  assert.equal(zeroBalancePackReplay.reason, "credits_remaining")
  assert.equal(
    mollieAdapter.savedMethodWrites.length,
    writesBeforePositivePackBalance + 1,
    "the first zero-balance refill must remain exactly-once on replay"
  )

  // Leave two customer-initiated payments in flight on the old account. Their
  // provider success will arrive only after the studio disables Stripe. The
  // paid booking and credits must still settle, while future auto-renew cannot
  // reuse authority from the lost account.
  await activateStudioPaymentRoute({
    studioId: studio.id,
    userId: owner.id,
    providerAccountId: stripeAccount.id,
    locationId: dublin.id,
    currency: "eur",
    purpose: "OFF_SESSION",
    environment: "SANDBOX",
    requiredCapabilities: ["OFF_SESSION_PAYMENTS"],
  })
  await activateStudioPaymentRoute({
    studioId: studio.id,
    userId: owner.id,
    providerAccountId: stripeAccount.id,
    locationId: dublin.id,
    currency: "eur",
    purpose: "SAVED_METHOD_SETUP",
    environment: "SANDBOX",
    requiredCapabilities: ["SAVED_PAYMENT_METHODS"],
  })
  const delayedPackClient = await db.client.create({
    data: {
      studioId: studio.id,
      email: `delayed-pack-${runId}@current.test`,
      firstName: "Delayed",
      lastName: "Pack",
    },
  })
  const delayedPackCustomer =
    await prepareProviderRecurringCheckoutCustomer({
      studioId: studio.id,
      client: {
        id: delayedPackClient.id,
        email: delayedPackClient.email,
        firstName: delayedPackClient.firstName,
        lastName: delayedPackClient.lastName,
        phone: delayedPackClient.phone,
      },
      locationId: dublin.id,
      currency: "eur",
    })
  const delayedPackConsent = createProviderRecurringConsentEvidence({
    request: { accepted: true, version: 1 },
    checkoutBaseUrl: "https://current.test",
    source: "web_booking",
    evidence: {
      userAgentClass: "e2e-delayed-pack",
      ipEvidenceRef: `ip_delayed_pack_${runId}`,
    },
  })
  const delayedPackPlan = buildProviderCreditPurchasePlan({
    purchaseKind: "credits_only",
    purchaseAttemptId: `delayed_pack_${runId}`,
    purchaseStartedAt: new Date().toISOString(),
    studioId: studio.id,
    clientId: delayedPackClient.id,
    locationId: dublin.id,
    locationName: dublin.name,
    classTypeId: classType.id,
    classTypeName: classType.name,
    currency: "eur",
    paymentAmountMinor: 2_400,
    renewalAmountMinor: 3_000,
    subtotalAmountMinor: 2_400,
    discountAmountMinor: 0,
    bookingType: "pack",
    offerId: `delayed_pack_offer_${runId}`,
    offerLabel: "Delayed Renewable Pack",
    creditsPurchased: 6,
    packExpiresAfterDays: 90,
    autoRenew: true,
    promotionRedemptionId: null,
    giftRecipient: null,
  })
  const delayedPackPlanHash = hashProviderCreditPurchasePlan(delayedPackPlan)
  const delayedPackCheckout = await checkoutService.start({
    studioId: studio.id,
    clientId: delayedPackClient.id,
    locationId: dublin.id,
    amountMinor: 2_400,
    currency: "eur",
    description: delayedPackPlan.offerLabel,
    purpose: "CREDIT_PURCHASE",
    origin: "CREDIT_PURCHASE",
    collectionMethod: "ONLINE",
    operationKey: `e2e-delayed-renewable-pack:${runId}`,
    metadata: {
      offerId: delayedPackPlan.offerId,
      providerCreditSettlementPlanHash: delayedPackPlanHash,
      recurringConsentVersion: String(delayedPackConsent.version),
      recurringConsentTermsHash: delayedPackConsent.termsTextHash,
    },
    requestFingerprintPayload: {
      offerId: delayedPackPlan.offerId,
      settlementPlanHash: delayedPackPlanHash,
      autoRenew: true,
    },
    clientReturnUrl: `https://${studio.subdomain}.current.test/account`,
    clientCancelUrl: `https://${studio.subdomain}.current.test/book`,
    environment: "SANDBOX",
    savePaymentMethod: true,
    storedCredentialUsage: "RECURRING",
    providerCustomerId: delayedPackCustomer.externalCustomerId,
    expectedProviderAccountId: stripeAccount.id,
    localMetadata: asJson({
      version: 1,
      providerCreditSettlementPlanHash: delayedPackPlanHash,
      recurringConsent: {
        version: delayedPackConsent.version,
        source: delayedPackConsent.source,
        termsTextHash: delayedPackConsent.termsTextHash,
        termsUrl: delayedPackConsent.termsUrl,
        consentedAt: delayedPackConsent.consentedAt.toISOString(),
        evidence: delayedPackConsent.evidence,
      },
    }),
    paymentData: {
      subtotalAmountMinor: 2_400,
      discountAmountMinor: 0,
      bookingSettlementPlan: asJson(delayedPackPlan),
      bookingSettlementPlanHash: delayedPackPlanHash,
      initialProviderCustomerRefId:
        delayedPackCustomer.providerCustomerRefId,
    },
  })
  assert.equal(delayedPackCheckout.checkout.provider, "STRIPE")

  const delayedBookingClient = await db.client.create({
    data: {
      studioId: studio.id,
      email: `delayed-booking-${runId}@current.test`,
      firstName: "Delayed",
      lastName: "Membership",
    },
  })
  const delayedBookingCustomer =
    await prepareProviderRecurringCheckoutCustomer({
      studioId: studio.id,
      client: {
        id: delayedBookingClient.id,
        email: delayedBookingClient.email,
        firstName: delayedBookingClient.firstName,
        lastName: delayedBookingClient.lastName,
        phone: delayedBookingClient.phone,
      },
      locationId: dublin.id,
      currency: "eur",
    })
  const delayedBookingConsent = createProviderRecurringConsentEvidence({
    request: { accepted: true, version: 1 },
    checkoutBaseUrl: "https://current.test",
    source: "web_booking",
    evidence: {
      userAgentClass: "e2e-delayed-booking",
      ipEvidenceRef: `ip_delayed_booking_${runId}`,
    },
  })
  const delayedClassStart = new Date(classStart.getTime() + 24 * 60 * 60_000)
  const delayedClassSession = await db.classSession.create({
    data: {
      studioId: studio.id,
      classTypeId: classType.id,
      teacherId: teacher.id,
      locationId: dublin.id,
      startTime: delayedClassStart,
      endTime: new Date(delayedClassStart.getTime() + 60 * 60_000),
      timezone: "Europe/Dublin",
      capacity: 10,
    },
  })
  const delayedBookingPeriodStart = new Date()
  const delayedBookingPeriodEnd = resolveMembershipBillingPeriodEnd({
    billingPeriodStart: delayedBookingPeriodStart,
    billingInterval: "month",
    billingIntervalCount: 1,
  })
  assert.ok(delayedBookingPeriodEnd)
  const delayedBookingPlan = buildBookingSettlementPlan({
    studioId: studio.id,
    clientId: delayedBookingClient.id,
    locationId: dublin.id,
    currency: "eur",
    paymentAmountMinor: 3_000,
    bookingType: "recurring",
    seats: [
      {
        classSessionId: delayedClassSession.id,
        seatNumber: 1,
        cashAmountMinor: 0,
        creditFunding: "PURCHASED",
        existingCreditGrantId: null,
      },
    ],
    waitlistClaimId: null,
    introEligibilityRequired: false,
    benefit: {
      kind: "MEMBERSHIP",
      title: "Delayed Membership",
      creditsPurchased: 1,
      startsAt: delayedBookingPeriodStart.toISOString(),
      expiresAt: delayedBookingPeriodEnd!.toISOString(),
      amountPaidMajor: 30,
    },
    renewal: {
      kind: "MEMBERSHIP",
      title: "Delayed Membership",
      description: "One class credit every month.",
      pricePerCycleMajor: 30,
      billingInterval: "month",
      billingIntervalCount: 1,
      creditsPerInterval: 1,
      currentIntervalStart: delayedBookingPeriodStart.toISOString(),
      currentIntervalEnd: delayedBookingPeriodEnd!.toISOString(),
      nextChargeAt: delayedBookingPeriodEnd!.toISOString(),
    },
  })
  const delayedBookingPlanHash = hashBookingSettlementPlan(delayedBookingPlan)
  const delayedBookingCheckout = await checkoutService.start({
    studioId: studio.id,
    clientId: delayedBookingClient.id,
    locationId: dublin.id,
    amountMinor: 3_000,
    currency: "eur",
    description: "Delayed membership booking",
    purpose: "BOOKING",
    origin: "BOOKING",
    collectionMethod: "ONLINE",
    operationKey: `e2e-delayed-membership-booking:${runId}`,
    metadata: {
      classSessionId: delayedClassSession.id,
      bookingSettlementPlanHash: delayedBookingPlanHash,
      recurringConsentVersion: String(delayedBookingConsent.version),
      recurringConsentTermsHash: delayedBookingConsent.termsTextHash,
    },
    requestFingerprintPayload: {
      classSessionId: delayedClassSession.id,
      settlementPlanHash: delayedBookingPlanHash,
      autoRenew: true,
    },
    clientReturnUrl: `https://${studio.subdomain}.current.test/account`,
    clientCancelUrl: `https://${studio.subdomain}.current.test/book`,
    environment: "SANDBOX",
    savePaymentMethod: true,
    storedCredentialUsage: "RECURRING",
    providerCustomerId: delayedBookingCustomer.externalCustomerId,
    expectedProviderAccountId: stripeAccount.id,
    localMetadata: asJson({
      version: 1,
      bookingSettlementPlanHash: delayedBookingPlanHash,
      recurringConsent: {
        version: delayedBookingConsent.version,
        source: delayedBookingConsent.source,
        termsTextHash: delayedBookingConsent.termsTextHash,
        termsUrl: delayedBookingConsent.termsUrl,
        consentedAt: delayedBookingConsent.consentedAt.toISOString(),
        evidence: delayedBookingConsent.evidence,
      },
    }),
    paymentData: {
      subtotalAmountMinor: 3_000,
      discountAmountMinor: 0,
      bookingCashAllocations: asJson([
        {
          classSessionId: delayedClassSession.id,
          seatNumber: 1,
          cashAmountMinor: 0,
        },
      ]),
      bookingSettlementPlan: asJson(delayedBookingPlan),
      bookingSettlementPlanHash: delayedBookingPlanHash,
      initialProviderCustomerRefId:
        delayedBookingCustomer.providerCustomerRefId,
    },
  })
  assert.equal(delayedBookingCheckout.checkout.provider, "STRIPE")

  // Replace Dublin's route on the server. A replay of the old business attempt
  // must fail before Mollie receives a second write, while the original payment
  // and its refund remain pinned to Stripe.
  await activateStudioPaymentRoute({
    studioId: studio.id,
    userId: owner.id,
    providerAccountId: mollieAccount.id,
    locationId: dublin.id,
    currency: "eur",
    purpose: "ON_SESSION",
    environment: "SANDBOX",
    requiredCapabilities: ["HOSTED_CHECKOUT"],
  })
  await activateStudioPaymentRoute({
    studioId: studio.id,
    userId: owner.id,
    providerAccountId: mollieAccount.id,
    locationId: dublin.id,
    currency: "eur",
    purpose: "OFF_SESSION",
    environment: "SANDBOX",
    requiredCapabilities: ["OFF_SESSION_PAYMENTS"],
  })
  const mollieWritesBeforeReplay = mollieAdapter.checkoutWrites.length
  const stripeWritesBeforeRouteReplay = stripeAdapter.checkoutWrites.length
  const pinnedCreditReplay = await checkoutService.start(creditInput)
  assert.equal(pinnedCreditReplay.paymentId, creditCheckout.paymentId)
  assert.equal(
    pinnedCreditReplay.checkout.checkoutId,
    creditCheckout.checkout.checkoutId
  )
  assert.equal(pinnedCreditReplay.checkout.provider, "STRIPE")
  assert.equal(
    mollieAdapter.checkoutWrites.length,
    mollieWritesBeforeReplay,
    "a route switch must not replay an old attempt against the replacement merchant"
  )
  assert.equal(
    stripeAdapter.checkoutWrites.length,
    stripeWritesBeforeRouteReplay,
    "a terminal pinned checkout replay must not make another old-account provider write"
  )
  assert.equal(
    (await db.payment.findUniqueOrThrow({ where: { id: creditCheckout.paymentId } }))
      .providerAccountId,
    stripeAccount.id
  )
  assert.equal(
    (
      await resolvePaymentRouteFromDatabase({
        studioId: studio.id,
        locationId: dublin.id,
        currency: "eur",
        purpose: "ON_SESSION",
        environment: "SANDBOX",
      })
    ).providerAccountId,
    mollieAccount.id
  )
  assert.equal(
    (await db.paymentRoute.findUniqueOrThrow({ where: { id: stripeRoute.id } })).status,
    "RETIRED"
  )

  const transitionPreview = await previewProviderAccountTransition({
    studioId: studio.id,
    accountId: stripeAccount.id,
    mode: "ACCOUNT_LOST",
  })
  assert.ok(transitionPreview.snapshot.activeSavedMethods >= 1)
  assert.ok(transitionPreview.snapshot.activeMandates >= 1)
  assert.ok(transitionPreview.snapshot.currentScheduledAgreements >= 1)
  assert.equal(transitionPreview.actions.keepCredits, true)
  assert.equal(transitionPreview.actions.copySavedPaymentMethods, false)
  await executeProviderAccountTransition({
    studioId: studio.id,
    userId: owner.id,
    accountId: stripeAccount.id,
    mode: "ACCOUNT_LOST",
    confirmation: "MARK ACCOUNT LOST",
  })
  const [lostAccount, lostMandate, lostMethod, lostAgreement, stoppedPlan] =
    await Promise.all([
      db.paymentProviderAccount.findUniqueOrThrow({ where: { id: stripeAccount.id } }),
      db.storedPaymentMandate.findUniqueOrThrow({ where: { id: mandate.id } }),
      db.providerPaymentMethod.findUniqueOrThrow({
        where: { id: mandate.providerPaymentMethodId },
      }),
      db.providerBillingAgreement.findUniqueOrThrow({ where: { id: agreement.id } }),
      db.clientBookingPlan.findUniqueOrThrow({ where: { id: membershipPlan.id } }),
    ])
  assert.equal(lostAccount.status, "DISABLED")
  assert.equal(lostAccount.acceptsNewPayments, false)
  assert.equal(lostMandate.status, "REVOKED")
  assert.equal(lostMethod.status, "INACTIVE")
  assert.equal(lostAgreement.status, "BROKEN")
  assert.equal(stoppedPlan.status, "payment_method_required")
  await assert.rejects(
    () => recordVerifiedStoredPaymentAuthority(authorityInput),
    /Active studio-owned provider authority context was not found/
  )
  const [postReplayLostMethod, postReplayLostMandate] = await Promise.all([
    db.providerPaymentMethod.findUniqueOrThrow({
      where: { id: mandate.providerPaymentMethodId },
    }),
    db.storedPaymentMandate.findUniqueOrThrow({ where: { id: mandate.id } }),
  ])
  assert.equal(postReplayLostMethod.status, "INACTIVE")
  assert.equal(postReplayLostMandate.status, "REVOKED")

  const stripeCheckoutWritesBeforeDelayedSuccess =
    stripeAdapter.checkoutWrites.length
  const stripeSavedWritesBeforeDelayedSuccess =
    stripeAdapter.savedMethodWrites.length
  const delayedPackProviderResult = stripeAdapter.markSucceeded(
    delayedPackCheckout.paymentId,
    {
      customerId: delayedPackCustomer.externalCustomerId,
      paymentMethodId: `pm_delayed_pack_${runId}`,
      mandateId: `mandate_delayed_pack_${runId}`,
    }
  )
  const delayedBookingProviderResult = stripeAdapter.markSucceeded(
    delayedBookingCheckout.paymentId,
    {
      customerId: delayedBookingCustomer.externalCustomerId,
      paymentMethodId: `pm_delayed_booking_${runId}`,
      mandateId: `mandate_delayed_booking_${runId}`,
    }
  )
  const [
    delayedPackWebhook,
    delayedBookingWebhook,
    duplicateDelayedPackWebhook,
  ] = await Promise.all([
    db.providerWebhookEvent.create({
      data: {
        endpointId: stripeWebhookEndpoint.id,
        providerAccountId: stripeAccount.id,
        studioId: studio.id,
        providerEventId: `event_delayed_pack_after_loss_${runId}`,
        eventType: "payment.succeeded",
        providerCreatedAt: new Date(),
        payload: {
          paymentId: delayedPackCheckout.paymentId,
          _current: {
            version: 1,
            resourceType: "PAYMENT",
            resourceId: delayedPackProviderResult.providerPaymentId,
            normalizedStatus: "SUCCEEDED",
          },
        },
      },
    }),
    db.providerWebhookEvent.create({
      data: {
        endpointId: stripeWebhookEndpoint.id,
        providerAccountId: stripeAccount.id,
        studioId: studio.id,
        providerEventId: `event_delayed_booking_after_loss_${runId}`,
        eventType: "payment.succeeded",
        providerCreatedAt: new Date(),
        payload: {
          paymentId: delayedBookingCheckout.paymentId,
          _current: {
            version: 1,
            resourceType: "PAYMENT",
            resourceId: delayedBookingProviderResult.providerPaymentId,
            normalizedStatus: "SUCCEEDED",
          },
        },
      },
    }),
    db.providerWebhookEvent.create({
      data: {
        endpointId: stripeWebhookEndpoint.id,
        providerAccountId: stripeAccount.id,
        studioId: studio.id,
        providerEventId: `event_delayed_pack_duplicate_${runId}`,
        eventType: "payment.succeeded",
        providerCreatedAt:
          delayedPackProviderResult.providerCreatedAt || new Date(),
        payload: {
          paymentId: delayedPackCheckout.paymentId,
          _current: {
            version: 1,
            resourceType: "PAYMENT",
            resourceId: delayedPackProviderResult.providerPaymentId,
            normalizedStatus: "SUCCEEDED",
          },
        },
      },
    }),
  ])
  const delayedSuccessWebhookSummaries = await Promise.all(
    Array.from({ length: 4 }, (_, index) =>
      processProviderWebhookInbox({
        workerId: `e2e-delayed-success-after-loss-${runId}-${index}`,
      })
    )
  )
  assert.equal(
    delayedSuccessWebhookSummaries.reduce(
      (total, summary) => total + summary.processed,
      0
    ),
    3,
    "competing webhook workers must process each event exactly once"
  )
  assert.equal(
    delayedSuccessWebhookSummaries.reduce(
      (total, summary) => total + summary.retrying,
      0
    ),
    0
  )
  assert.equal(
    delayedSuccessWebhookSummaries.reduce(
      (total, summary) => total + summary.deadLetter,
      0
    ),
    0
  )
  assert.deepEqual(
    await Promise.all([
      db.providerWebhookEvent.findUniqueOrThrow({
        where: { id: delayedPackWebhook.id },
        select: { status: true },
      }),
      db.providerWebhookEvent.findUniqueOrThrow({
        where: { id: delayedBookingWebhook.id },
        select: { status: true },
      }),
      db.providerWebhookEvent.findUniqueOrThrow({
        where: { id: duplicateDelayedPackWebhook.id },
        select: { status: true },
      }),
    ]),
    [
      { status: "PROCESSED" },
      { status: "PROCESSED" },
      { status: "PROCESSED" },
    ]
  )
  assert.equal(
    stripeAdapter.checkoutWrites.length,
    stripeCheckoutWritesBeforeDelayedSuccess,
    "late success settlement must not open another old-account checkout"
  )
  assert.equal(
    stripeAdapter.savedMethodWrites.length,
    stripeSavedWritesBeforeDelayedSuccess,
    "late success settlement must not charge the old account again"
  )

  const [delayedPaidPackGrant, delayedPaidPackPlan] = await Promise.all([
    db.clientCreditGrant.findFirstOrThrow({
      where: { paymentId: delayedPackCheckout.paymentId },
    }),
    db.clientBookingPlan.findFirstOrThrow({
      where: {
        clientId: delayedPackClient.id,
        kind: "PACK",
        metadata: {
          path: ["initialPaymentId"],
          equals: delayedPackCheckout.paymentId,
        },
      },
    }),
  ])
  assert.equal(delayedPaidPackGrant.totalCredits, 6)
  assert.equal(delayedPaidPackGrant.remainingCredits, 6)
  assert.equal(delayedPaidPackPlan.status, "manual_review")
  assert.equal(delayedPaidPackPlan.autoRenew, false)
  assert.equal(delayedPaidPackPlan.nextChargeAt, null)
  const delayedPackAgreements = await db.providerBillingAgreement.findMany({
    where: { clientBookingPlanId: delayedPaidPackPlan.id },
  })
  assert.equal(delayedPackAgreements.length, 1)
  assert.equal(
    providerInitialRecurringSetupPlaceholderMatches({
      agreement: delayedPackAgreements[0],
      providerAccountId: stripeAccount.id,
      providerCustomerId: delayedPackCustomer.providerCustomerRefId,
      initialPaymentId: delayedPackCheckout.paymentId,
      planKind: "PACK",
      settlementPlanHash: delayedPackPlanHash,
    }),
    true,
    "a late paid pack may retain a setup bridge, but it must be paused and contain no charge authority"
  )
  assert.equal(
    await db.clientCreditLedger.count({
      where: {
        paymentId: delayedPackCheckout.paymentId,
        clientCreditGrantId: delayedPaidPackGrant.id,
        delta: 6,
      },
    }),
    1
  )
  const delayedPackSucceededAt =
    delayedPackProviderResult.providerCreatedAt || new Date()
  const staleDelayedPackFailure = await db.providerWebhookEvent.create({
    data: {
      endpointId: stripeWebhookEndpoint.id,
      providerAccountId: stripeAccount.id,
      studioId: studio.id,
      providerEventId: `event_delayed_pack_stale_failure_${runId}`,
      eventType: "payment.failed",
      providerCreatedAt: new Date(delayedPackSucceededAt.getTime() - 1_000),
      payload: {
        paymentId: delayedPackCheckout.paymentId,
        _current: {
          version: 1,
          resourceType: "PAYMENT",
          resourceId: delayedPackProviderResult.providerPaymentId,
          normalizedStatus: "FAILED",
        },
      },
    },
  })
  const staleFailureSummary = await processProviderWebhookInbox({
    workerId: `e2e-stale-failure-after-success-${runId}`,
  })
  assert.equal(staleFailureSummary.processed, 1)
  assert.equal(
    (
      await db.providerWebhookEvent.findUniqueOrThrow({
        where: { id: staleDelayedPackFailure.id },
      })
    ).status,
    "PROCESSED"
  )
  assert.equal(
    (
      await db.payment.findUniqueOrThrow({
        where: { id: delayedPackCheckout.paymentId },
      })
    ).status,
    "SUCCEEDED",
    "an older failure event must not downgrade a newer confirmed success"
  )
  assert.equal(
    await db.clientCreditGrant.count({
      where: { paymentId: delayedPackCheckout.paymentId },
    }),
    1,
    "duplicate and out-of-order webhooks must not grant paid credits twice"
  )

  const [delayedPaidBooking, delayedMembershipGrant, delayedPaidMembershipPlan] =
    await Promise.all([
      db.booking.findFirstOrThrow({
        where: {
          paymentId: delayedBookingCheckout.paymentId,
          clientId: delayedBookingClient.id,
          status: "CONFIRMED",
        },
      }),
      db.clientCreditGrant.findFirstOrThrow({
        where: { paymentId: delayedBookingCheckout.paymentId },
      }),
      db.clientBookingPlan.findFirstOrThrow({
        where: {
          clientId: delayedBookingClient.id,
          kind: "MEMBERSHIP",
          metadata: {
            path: ["initialPaymentId"],
            equals: delayedBookingCheckout.paymentId,
          },
        },
      }),
    ])
  assert.equal(delayedPaidBooking.classSessionId, delayedClassSession.id)
  assert.equal(delayedMembershipGrant.totalCredits, 1)
  assert.equal(delayedMembershipGrant.remainingCredits, 0)
  assert.equal(delayedPaidMembershipPlan.status, "manual_review")
  assert.equal(delayedPaidMembershipPlan.autoRenew, false)
  assert.equal(delayedPaidMembershipPlan.nextChargeAt, null)
  const delayedMembershipAgreements =
    await db.providerBillingAgreement.findMany({
      where: { clientBookingPlanId: delayedPaidMembershipPlan.id },
    })
  assert.equal(delayedMembershipAgreements.length, 1)
  assert.equal(
    providerInitialRecurringSetupPlaceholderMatches({
      agreement: delayedMembershipAgreements[0],
      providerAccountId: stripeAccount.id,
      providerCustomerId: delayedBookingCustomer.providerCustomerRefId,
      initialPaymentId: delayedBookingCheckout.paymentId,
      planKind: "MEMBERSHIP",
      settlementPlanHash: delayedBookingPlanHash,
    }),
    true,
    "a late paid booking may retain a setup bridge, but it must be paused and contain no charge authority"
  )

  const delayedPackGrantCountBeforeReplay = await db.clientCreditGrant.count({
    where: { paymentId: delayedPackCheckout.paymentId },
  })
  const delayedBookingCountBeforeReplay = await db.booking.count({
    where: { paymentId: delayedBookingCheckout.paymentId },
  })
  const delayedPackSettlementReplay = await finalizeGenericCreditCheckout(
    delayedPackCheckout.checkout.checkoutId
  )
  assert.equal(delayedPackSettlementReplay.replay, true)
  const delayedBookingSettlementReplay = await finalizeGenericBookingCheckout(
    delayedBookingCheckout.checkout.checkoutId
  )
  assert.equal(delayedBookingSettlementReplay.kind, "ALREADY_SETTLED")
  assert.equal(
    await db.clientCreditGrant.count({
      where: { paymentId: delayedPackCheckout.paymentId },
    }),
    delayedPackGrantCountBeforeReplay
  )
  assert.equal(
    await db.booking.count({
      where: { paymentId: delayedBookingCheckout.paymentId },
    }),
    delayedBookingCountBeforeReplay
  )
  assert.equal(stripeAdapter.checkoutWrites.length, stripeCheckoutWritesBeforeDelayedSuccess)
  assert.equal(stripeAdapter.savedMethodWrites.length, stripeSavedWritesBeforeDelayedSuccess)

  const membershipGrantBeforeRefund = await db.clientCreditGrant.findFirstOrThrow({
    where: { paymentId: renewal.paymentId },
  })
  assert.equal(membershipGrantBeforeRefund.remainingCredits, 4)

  const refundReservation = await db.$transaction((tx) =>
    reservePaymentRefundAttempt(tx, {
      paymentId: creditCheckout.paymentId,
      amountMinor: 4_500,
      operationKey: `e2e-full-refund:${runId}`,
      source: "POSTGRES_E2E",
      reason: "End-to-end account switch refund",
    })
  )
  assert.equal(refundReservation.disposition, "CREATE")
  const refundWritesBefore = stripeAdapter.refundWrites.length
  const concurrentRefundExecutions = await Promise.allSettled(
    Array.from({ length: 8 }, () =>
      executeReservedPaymentRefund(refundReservation.attempt.id)
    )
  )
  const refund = concurrentRefundExecutions.find(
    (result): result is PromiseFulfilledResult<
      Awaited<ReturnType<typeof executeReservedPaymentRefund>>
    > => result.status === "fulfilled" && result.value.attempt.status === "SUCCEEDED"
  )?.value
  assert.ok(refund, "one simultaneous refund execution must settle")
  assert.equal(refund.attempt.status, "SUCCEEDED")
  assert.equal(stripeAdapter.refundWrites.length, refundWritesBefore + 1)
  const refundReplay = await executeReservedPaymentRefund(refundReservation.attempt.id)
  assert.equal(refundReplay.attempt.id, refund.attempt.id)
  assert.equal(
    stripeAdapter.refundWrites.length,
    refundWritesBefore + 1,
    "a succeeded refund replay must not call the old provider again"
  )
  const [refundedPayment, refundedGrant, retainedMembershipGrant] = await Promise.all([
    db.payment.findUniqueOrThrow({ where: { id: creditCheckout.paymentId } }),
    db.clientCreditGrant.findUniqueOrThrow({ where: { id: purchasedGrant.id } }),
    db.clientCreditGrant.findUniqueOrThrow({
      where: { id: membershipGrantBeforeRefund.id },
    }),
  ])
  assert.equal(refundedPayment.status, "REFUNDED")
  assert.equal(refundedGrant.status, "REFUNDED")
  assert.equal(refundedGrant.remainingCredits, 0)
  assert.equal(
    retainedMembershipGrant.remainingCredits,
    4,
    "switching/loss and an unrelated refund must preserve already-earned membership credits"
  )

  const [reportPayments, reportRefunds, operationGroups, webhookGroups] = await Promise.all([
    db.payment.findMany({
      where: { studioId: studio.id },
      select: {
        id: true,
        amount: true,
        amountMinor: true,
        currency: true,
        status: true,
        refundedAmount: true,
        provider: true,
        providerAccountId: true,
        locationId: true,
        providerAccount: {
          select: { label: true, externalMerchantAccountId: true },
        },
        providerLocation: { select: { name: true } },
        refunds: { select: { amountMinor: true, status: true } },
      },
    }),
    db.paymentRefund.findMany({
      where: { studioId: studio.id, status: "SUCCEEDED" },
      select: {
        id: true,
        amountMinor: true,
        status: true,
        completedAt: true,
        providerRefundId: true,
        reason: true,
        payment: {
          select: {
            id: true,
            amount: true,
            amountMinor: true,
            currency: true,
            provider: true,
            providerAccountId: true,
            locationId: true,
            providerAccount: {
              select: { label: true, externalMerchantAccountId: true },
            },
            providerLocation: { select: { name: true } },
          },
        },
      },
    }),
    db.paymentOperation.groupBy({
      by: ["status"],
      where: { studioId: studio.id },
      _count: { _all: true },
    }),
    db.providerWebhookEvent.groupBy({
      by: ["status"],
      where: { studioId: studio.id },
      _count: { _all: true },
    }),
  ])
  const report = buildProviderPaymentReport({
    payments: reportPayments,
    refunds: reportRefunds,
    operationCounts: operationGroups.map((row) => ({
      status: row.status,
      count: row._count._all,
    })),
    webhookCounts: webhookGroups.map((row) => ({
      status: row.status,
      count: row._count._all,
    })),
  })
  assert.deepEqual(report.currencies, [
    {
      currency: "eur",
      grossMinor: 32_900,
      refundedMinor: 10_000,
      netMinor: 22_900,
      payments: 14,
    },
  ])
  assert.equal(report.breakdown.length, 4)
  assert.equal(report.webhooks.PROCESSED, 5)
  assert.deepEqual(report.anomalies, [])

  console.log(
    JSON.stringify({
      ok: true,
      studioId: studio.id,
      bookingId:
        "booking" in bookingSettlement && bookingSettlement.booking
          ? bookingSettlement.booking.id
          : null,
      creditPaymentId: creditCheckout.paymentId,
      renewalPaymentId: renewal.paymentId,
      vaultRenewalPaymentId: successfulVaultPayment!.id,
      vaultRefundId: vaultRefund.attempt.id,
      refundId: refund.attempt.id,
      report: report.currencies[0],
    })
  )
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    resetPaymentProviderPlatformRuntimeForTests()
    resetPaymentProviderAccountRuntimeForTests()
    await db.$disconnect()
  })
