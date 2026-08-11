import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { db } from "../../src/lib/db"
import {
  executeReservedPaymentRefund,
  PaymentRefundRequestError,
  reconcileProviderNeutralRefundEvent,
  reservePaymentRefundAttempt,
} from "../../src/lib/payment-refund-service"
import type { PaymentProviderAdapter } from "../../src/lib/payments/provider-adapter"
import {
  configurePaymentProviderRuntimeForTests,
  resetPaymentProviderAccountRuntimeForTests,
} from "../../src/lib/payments/provider-account-runtime"
import type { ProviderCredentialVaultPort } from "../../src/lib/payments/provider-account-service"
import {
  resetPaymentProviderPlatformRuntimeForTests,
} from "../../src/lib/payments/provider-platform-runtime"
import { PaymentProviderRegistry } from "../../src/lib/payments/provider-registry"
import { processProviderRefundReconciliation } from "../../src/lib/payments/provider-refund-reconciliation-worker"
import type {
  PaymentProviderCapability,
  ProviderRefundRequest,
  ProviderRefundResult,
} from "../../src/lib/payments/provider-types"
import { processProviderWebhookInbox } from "../../src/lib/payments/provider-webhook-worker"

const CAPABILITIES = [
  "ACCOUNT_CONNECTION",
  "ACCOUNT_HEALTH",
  "PAYMENTS",
  "FULL_REFUNDS",
  "PARTIAL_REFUNDS",
  "WEBHOOKS",
  "PAYMENT_RECONCILIATION",
] as const satisfies readonly PaymentProviderCapability[]

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 24)
}

class AmbiguousRefundAdapter implements PaymentProviderAdapter {
  readonly provider = "STRIPE" as const
  readonly capabilities = new Set<PaymentProviderCapability>(CAPABILITIES)
  readonly refundSettlementObservation = "RECONCILIATION" as const
  readonly writes: ProviderRefundRequest[] = []
  readonly reconciliationResults: ProviderRefundResult[] = []
  mode: "EXACT_LIST" | "NO_EXACT_REFERENCE" | "WEBHOOK" = "EXACT_LIST"
  latestResult: ProviderRefundResult | null = null

  constructor(private readonly accountScopeId: string) {}

  async inspectAccount() {
    return {
      valid: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      merchantId: this.accountScopeId,
      businessName: "Refund reconciliation E2E",
      country: "IE",
      defaultCurrency: "eur",
      problems: [],
      capabilities: [...this.capabilities],
    }
  }

  async createRefund(
    _context: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[0],
    request: ProviderRefundRequest
  ): Promise<ProviderRefundResult> {
    this.writes.push(request)
    const result: ProviderRefundResult = {
      provider: "STRIPE",
      accountScopeId: this.accountScopeId,
      providerRefundId: `provider_refund_${digest(request.idempotencyKey)}`,
      providerPaymentId: request.providerPaymentId,
      status: "SUCCEEDED",
      amountMinor: request.amountMinor,
      currency: request.currency,
      providerCreatedAt: new Date(),
      rawReference:
        this.mode === "NO_EXACT_REFERENCE"
          ? {}
          : {
              refundAttemptId: request.metadata.refundAttemptId,
              refundIdempotencyKey: request.idempotencyKey,
            },
    }
    this.latestResult = result
    if (this.mode !== "WEBHOOK") this.reconciliationResults.push(result)

    // Simulate the provider committing the irreversible write and the network
    // dropping before CURRENT receives the response.
    throw new Error("simulated transport loss after provider refund commit")
  }

  async reconcile() {
    return {
      payments: [],
      refunds: [...this.reconciliationResults],
      nextCursor: null,
    }
  }
}

function requireDisposableLocalDatabase() {
  assert.equal(process.env.PAYMENT_PROVIDER_E2E_ALLOW_LOCAL_DB, "true")
  assert.equal(process.env.PAYMENT_PROVIDER_TEST_RUNTIME, "true")
  const raw = process.env.DATABASE_URL
  assert.ok(raw, "DATABASE_URL is required")
  const url = new URL(raw)
  assert.ok(url.hostname === "127.0.0.1" || url.hostname === "localhost")
  assert.match(decodeURIComponent(url.pathname), /current_payments_e2e/)
}

async function expectAmbiguous(attemptId: string) {
  await assert.rejects(
    executeReservedPaymentRefund(attemptId),
    (error: unknown) =>
      error instanceof PaymentRefundRequestError &&
      error.kind === "AMBIGUOUS_RESULT"
  )
}

async function main() {
  requireDisposableLocalDatabase()
  const runId = randomUUID().replaceAll("-", "")
  const merchantId = `refund_e2e_merchant_${runId}`
  const adapter = new AmbiguousRefundAdapter(merchantId)
  const registry = new PaymentProviderRegistry().register(adapter)
  const vault = {
    async read() {
      return {
        schemaVersion: 1 as const,
        provider: "STRIPE" as const,
        environment: "SANDBOX" as const,
        authScheme: "API_KEY" as const,
        secrets: { secretKey: "local-e2e-only" },
      }
    },
  } as unknown as ProviderCredentialVaultPort
  configurePaymentProviderRuntimeForTests({ vault, registry })
  resetPaymentProviderPlatformRuntimeForTests()

  const owner = await db.user.create({
    data: {
      email: `refund-owner-${runId}@current.test`,
      password: "not-used",
      firstName: "Refund",
      lastName: "Owner",
      role: "OWNER",
    },
  })
  const studio = await db.studio.create({
    data: {
      ownerId: owner.id,
      name: `Refund E2E ${runId}`,
      subdomain: `refund-e2e-${runId}`,
      country: "IE",
      timezone: "Europe/Dublin",
    },
  })
  const location = await db.location.create({
    data: {
      studioId: studio.id,
      name: "Dublin",
      address: "1 Refund Street",
      city: "Dublin",
      state: "Dublin",
      zipCode: "D01",
      timezone: "Europe/Dublin",
    },
  })
  const client = await db.client.create({
    data: {
      studioId: studio.id,
      email: `refund-client-${runId}@current.test`,
      firstName: "Refund",
      lastName: "Client",
    },
  })
  const account = await db.paymentProviderAccount.create({
    data: {
      studioId: studio.id,
      provider: "STRIPE",
      environment: "SANDBOX",
      externalMerchantAccountId: merchantId,
      label: "Refund E2E Stripe",
      ownership: "STUDIO_OWNED",
      connectionType: "API_CREDENTIALS",
      status: "ACTIVE",
      acceptsNewPayments: true,
      defaultCurrency: "eur",
      supportedCurrencies: ["eur"],
      credentialVersions: {
        create: {
          version: 1,
          authScheme: "API_KEY",
          credentialRef: `pcv1:memory:${runId}`,
          status: "ACTIVE",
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

  async function createPayment(sequence: number) {
    return db.payment.create({
      data: {
        studioId: studio.id,
        clientId: client.id,
        locationId: location.id,
        amount: 2500,
        amountMinor: 2500,
        currency: "eur",
        status: "SUCCEEDED",
        origin: "MANUAL",
        collectionMethod: "ONLINE",
        description: `Refund reconciliation case ${sequence}`,
        provider: "STRIPE",
        providerAccountId: account.id,
        providerTransactionId: `provider_payment_${runId}_${sequence}`,
        providerChargeId: `provider_charge_${runId}_${sequence}`,
        stripeProcessor: "PROVIDER_NEUTRAL",
      },
    })
  }

  // 1. Exact reconciliation feed recovery after an ambiguous provider write.
  adapter.mode = "EXACT_LIST"
  const exactPayment = await createPayment(1)
  const exactReservation = await reservePaymentRefundAttempt(db, {
    paymentId: exactPayment.id,
    amountMinor: 2500,
    operationKey: `refund-exact-${runId}`,
    source: "E2E_EXACT_RECONCILIATION",
  })
  await expectAmbiguous(exactReservation.attempt.id)
  assert.equal(adapter.writes.length, 1)
  await expectAmbiguous(exactReservation.attempt.id)
  assert.equal(
    adapter.writes.length,
    1,
    "OUTCOME_UNKNOWN replay must not issue a second refund"
  )
  const exactSummary = await processProviderRefundReconciliation({
    workerId: `refund-e2e-exact-${runId}`,
  })
  assert.equal(exactSummary.succeeded, 1)
  assert.equal(
    (await db.paymentRefund.findUniqueOrThrow({
      where: { id: exactReservation.attempt.id },
    })).status,
    "SUCCEEDED"
  )
  assert.equal(
    (await db.payment.findUniqueOrThrow({ where: { id: exactPayment.id } })).status,
    "REFUNDED"
  )
  await executeReservedPaymentRefund(exactReservation.attempt.id)
  assert.equal(adapter.writes.length, 1)

  // 2. Same amount/account/payment without an immutable attempt/idempotency
  // reference is not enough: leave it manual and never write again.
  adapter.mode = "NO_EXACT_REFERENCE"
  const manualPayment = await createPayment(2)
  const manualReservation = await reservePaymentRefundAttempt(db, {
    paymentId: manualPayment.id,
    amountMinor: 2500,
    operationKey: `refund-manual-${runId}`,
    source: "E2E_MANUAL_REVIEW",
  })
  await expectAmbiguous(manualReservation.attempt.id)
  const writesBeforeManualReplay = adapter.writes.length
  const manualSummary = await processProviderRefundReconciliation({
    workerId: `refund-e2e-manual-${runId}`,
  })
  assert.equal(manualSummary.manual, 1)
  const manualOperation = await db.paymentOperation.findFirstOrThrow({
    where: { refundId: manualReservation.attempt.id, type: "CREATE_REFUND" },
  })
  assert.equal(manualOperation.status, "OUTCOME_UNKNOWN")
  assert.equal(
    manualOperation.lastErrorCode,
    "PROVIDER_REFUND_RECONCILIATION_NO_EXACT_MATCH"
  )
  await expectAmbiguous(manualReservation.attempt.id)
  assert.equal(adapter.writes.length, writesBeforeManualReplay)

  // 3. A signed webhook carrying the immutable local attempt/idempotency
  // metadata can safely pin and finish an otherwise ambiguous refund.
  adapter.mode = "WEBHOOK"
  const webhookPayment = await createPayment(3)
  const webhookReservation = await reservePaymentRefundAttempt(db, {
    paymentId: webhookPayment.id,
    amountMinor: 2500,
    operationKey: `refund-webhook-${runId}`,
    source: "E2E_WEBHOOK_RECONCILIATION",
  })
  await expectAmbiguous(webhookReservation.attempt.id)
  const webhookResult = adapter.latestResult
  assert.ok(webhookResult)
  const webhookEndpoint = await db.providerWebhookEndpoint.create({
    data: {
      providerAccountId: account.id,
      externalEndpointId: `refund-endpoint-${runId}`,
      signingSecretRef: `pcv1:memory:webhook:${runId}`,
      status: "ACTIVE",
      subscribedEvents: ["refund.succeeded"],
      lastVerifiedAt: new Date(),
    },
  })
  const eventTime = new Date()
  const providerEventId = `refund-event-${runId}`
  await db.providerWebhookEvent.create({
    data: {
      endpointId: webhookEndpoint.id,
      providerAccountId: account.id,
      studioId: studio.id,
      providerEventId,
      eventType: "refund.succeeded",
      providerCreatedAt: eventTime,
      payload: {
        amount: 2500,
        currency: "eur",
        paymentIntentId: webhookPayment.providerTransactionId,
        metadata: {
          refundAttemptId: webhookReservation.attempt.id,
          refundIdempotencyKey:
            webhookReservation.attempt.providerIdempotencyKey,
        },
        _current: {
          version: 1,
          resourceType: "REFUND",
          resourceId: webhookResult.providerRefundId,
          normalizedStatus: "SUCCEEDED",
        },
      },
    },
  })
  const webhookSummary = await processProviderWebhookInbox({
    workerId: `refund-e2e-webhook-${runId}`,
  })
  assert.equal(webhookSummary.processed, 1)
  assert.equal(
    (await db.paymentRefund.findUniqueOrThrow({
      where: { id: webhookReservation.attempt.id },
    })).providerRefundId,
    webhookResult.providerRefundId
  )
  await reconcileProviderNeutralRefundEvent({
    provider: "STRIPE",
    providerAccountId: account.id,
    providerRefundId: webhookResult.providerRefundId,
    eventId: providerEventId,
    eventCreatedAt: eventTime,
    normalizedStatus: "SUCCEEDED",
    payload: {
      amount: 2500,
      currency: "eur",
      paymentIntentId: webhookPayment.providerTransactionId,
      metadata: { refundAttemptId: webhookReservation.attempt.id },
    },
  })
  assert.equal(
    adapter.writes.length,
    3,
    "webhook replay must not call the irreversible provider write"
  )

  console.log(
    JSON.stringify({
      ok: true,
      studioId: studio.id,
      exactRefundAttemptId: exactReservation.attempt.id,
      manualRefundAttemptId: manualReservation.attempt.id,
      webhookRefundAttemptId: webhookReservation.attempt.id,
      providerRefundWrites: adapter.writes.length,
    })
  )
}

main()
  .finally(async () => {
    resetPaymentProviderPlatformRuntimeForTests()
    resetPaymentProviderAccountRuntimeForTests()
    await db.$disconnect()
  })
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
