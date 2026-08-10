import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseEnv } from "node:util"
import { SquarePaymentProviderAdapter } from "../src/lib/payments/adapters/square"
import type { ProviderExecutionContext, ProviderPaymentRequest } from "../src/lib/payments/provider-types"

const EXPECTED_BRANCH = "codex/provider-agnostic-payments"

function required(environment: Readonly<Record<string, string | undefined>>, name: string) {
  const value = environment[name]?.trim()
  assert.ok(value, `${name} is required`)
  assert.equal(/[\r\n\0]/.test(value), false, `${name} is invalid`)
  return value
}

async function main() {
  assert.equal(
    execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim(),
    EXPECTED_BRANCH
  )
  assert.equal(
    process.env.PAYMENT_PROVIDER_SQUARE_LIVE_PROBE,
    "true",
    "Set PAYMENT_PROVIDER_SQUARE_LIVE_PROBE=true explicitly"
  )
  const environment = {
    ...parseEnv(
      readFileSync(resolve(process.cwd(), ".env.payment-tests.local"), "utf8")
    ),
    ...process.env,
  }
  const runId = required(environment, "PAYMENT_TEST_SQUARE_LIVE_PROBE_RUN_ID")
  assert.match(runId, /^[A-Za-z0-9_-]{1,64}$/)
  const locationId = required(environment, "PAYMENT_TEST_SQUARE_LOCATION_ID")
  const context: ProviderExecutionContext = {
    account: {
      providerAccountId: required(environment, "PAYMENT_TEST_SQUARE_PROVIDER_ACCOUNT_ID"),
      provider: "SQUARE",
      accountScopeId: locationId,
      externalMerchantAccountId: locationId,
      ownership: "STUDIO_OWNED",
      connectionType: "OAUTH",
      credentialRef: "pcv1:sandbox-probe:square",
      credentialVersion: 3,
      publicConfig: {
        applicationId: required(environment, "PAYMENT_TEST_SQUARE_APPLICATION_ID"),
        merchantCountry: "IE",
        webhookNotificationUrl: required(environment, "PAYMENT_TEST_SQUARE_WEBHOOK_URL"),
      },
      environment: "SANDBOX",
      studioId: "current-staging-test",
      locationId: null,
    },
    credentials: {
      accessToken: required(environment, "PAYMENT_TEST_SQUARE_ACCESS_TOKEN"),
      webhookSecret: required(environment, "PAYMENT_TEST_SQUARE_WEBHOOK_SIGNATURE_KEY"),
    },
  }
  const request: ProviderPaymentRequest = {
    localPaymentId: `square_probe_payment_${runId}`,
    amountMinor: 100,
    currency: "EUR",
    idempotencyKey: `square:live-probe:${runId}`,
    description: "CURRENT Square sandbox webhook and refund probe",
    captureMode: "AUTOMATIC",
    presentationPreference: "EMBEDDED_WEB",
    returnUrl: "https://staging.thecurrent.app/current-staging-test/payment-return",
    cancelUrl: "https://staging.thecurrent.app/current-staging-test/book",
    metadata: { certification: runId },
  }
  const adapter = new SquarePaymentProviderAdapter()
  const checkout = await adapter.createCheckoutSession(context, request)
  assert.equal(checkout.presentation.kind, "EMBEDDED_WEB")
  const paid = await adapter.completeEmbeddedCheckout(
    context,
    checkout.providerPaymentId,
    "cnon:card-nonce-ok",
    request
  )
  assert.equal(paid.status, "SUCCEEDED")
  assert.equal(paid.amountMinor, 100)
  assert.equal(paid.currency, "eur")
  const canonical = await adapter.retrievePayment(context, paid.providerPaymentId)
  assert.equal(canonical.status, "SUCCEEDED")
  assert.equal(canonical.amountMinor, 100)
  const refunded = await adapter.createRefund(context, {
    localPaymentId: request.localPaymentId,
    providerPaymentId: canonical.providerPaymentId,
    amountMinor: 100,
    currency: "eur",
    idempotencyKey: `square:live-probe:refund:${runId}`,
    reason: "Sandbox certification",
    metadata: { refundAttemptId: `square_probe_refund_${runId}` },
  })
  assert.equal(refunded.providerPaymentId, canonical.providerPaymentId)
  assert.equal(refunded.amountMinor, 100)
  assert.equal(refunded.currency, "eur")
  assert.ok(["PROCESSING", "SUCCEEDED"].includes(refunded.status))
  console.log(JSON.stringify({
    ok: true,
    provider: "SQUARE",
    environment: "SANDBOX",
    paymentSucceeded: true,
    exactAmountVerified: true,
    fullRefundAccepted: true,
    externalIdentifiersPrinted: false,
  }, null, 2))
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Square sandbox probe failed")
  process.exitCode = 1
})
