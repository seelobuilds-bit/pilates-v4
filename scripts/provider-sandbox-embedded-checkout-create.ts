import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { chmodSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { StripePaymentProviderAdapter } from "../src/lib/payments/adapters/stripe"
import { RevolutPaymentProviderAdapter } from "../src/lib/payments/adapters/revolut"
import { MolliePaymentProviderAdapter } from "../src/lib/payments/adapters/mollie"
import { SquarePaymentProviderAdapter } from "../src/lib/payments/adapters/square"
import { PayPalPaymentProviderAdapter } from "../src/lib/payments/adapters/paypal"
import { SumUpPaymentProviderAdapter } from "../src/lib/payments/adapters/sumup"
import type { PaymentProviderAdapter } from "../src/lib/payments/provider-adapter"
import type {
  PaymentProviderName,
  ProviderExecutionContext,
  ProviderPaymentRequest,
} from "../src/lib/payments/provider-types"

const ALLOWED_BRANCHES = new Set([
  "codex/provider-agnostic-payments",
  "codex/native-attendance-parity",
])
const STAGING_ORIGIN = "https://staging.thecurrent.app"

function required(name: string) {
  const value = process.env[name]?.trim()
  assert.ok(value, `${name} is required`)
  assert.equal(/[\r\n\0]/.test(value), false, `${name} is invalid`)
  return value
}

function context(provider: PaymentProviderName): ProviderExecutionContext {
  const externalMerchantAccountId = provider === "STRIPE"
    ? required("PAYMENT_TEST_STRIPE_ACCOUNT_ID")
    : provider === "REVOLUT"
      ? required("PAYMENT_TEST_REVOLUT_MERCHANT_REFERENCE")
      : provider === "MOLLIE"
        ? required("PAYMENT_TEST_MOLLIE_PROFILE_ID")
        : provider === "SQUARE"
          ? required("PAYMENT_TEST_SQUARE_LOCATION_ID")
          : provider === "PAYPAL"
            ? required("PAYMENT_TEST_PAYPAL_CLIENT_ID")
            : required("PAYMENT_TEST_SUMUP_MERCHANT_CODE")
  const publicConfig = provider === "STRIPE"
    ? { publishableKey: required("PAYMENT_TEST_STRIPE_PUBLISHABLE_KEY") }
    : provider === "SQUARE"
      ? {
          applicationId: required("PAYMENT_TEST_SQUARE_APPLICATION_ID"),
          webhookNotificationUrl: required("PAYMENT_TEST_SQUARE_WEBHOOK_URL"),
        }
      : undefined
  const credentials: Record<string, string> = provider === "STRIPE"
    ? { secretKey: required("PAYMENT_TEST_STRIPE_SECRET_KEY") }
    : provider === "REVOLUT"
      ? { apiKey: required("PAYMENT_TEST_REVOLUT_API_KEY") }
      : provider === "MOLLIE"
        ? { apiKey: required("PAYMENT_TEST_MOLLIE_API_KEY") }
        : provider === "SQUARE"
          ? { accessToken: required("PAYMENT_TEST_SQUARE_ACCESS_TOKEN") }
          : provider === "PAYPAL"
            ? {
                clientId: required("PAYMENT_TEST_PAYPAL_CLIENT_ID"),
                clientSecret: required("PAYMENT_TEST_PAYPAL_CLIENT_SECRET"),
              }
            : { apiKey: required("PAYMENT_TEST_SUMUP_API_KEY") }
  const providerAccountId = required(`PAYMENT_TEST_${provider}_PROVIDER_ACCOUNT_ID`)
  return {
    account: {
      // Webhook URLs must point at the exact persisted staging account. A
      // synthetic id would create an apparently successful provider checkout
      // whose lifecycle callback can never be verified or reconciled.
      providerAccountId,
      provider,
      accountScopeId: externalMerchantAccountId,
      externalMerchantAccountId,
      ownership: "STUDIO_OWNED",
      connectionType: "API_CREDENTIALS",
      credentialRef: `pcv1:test:${provider.toLowerCase()}`,
      credentialVersion: 1,
      publicConfig,
      environment: "SANDBOX",
      studioId: "current-demo-admin",
      locationId: null,
    },
    credentials,
  }
}

async function exercise(
  provider: PaymentProviderName,
  adapter: PaymentProviderAdapter,
  runId: string,
  deferCleanup: boolean
) {
  const executionContext = context(provider)
  const health = await adapter.inspectAccount(executionContext)
  assert.equal(health.valid, true, `${provider} is not a valid sandbox account`)
  assert.ok(adapter.createCheckoutSession, `${provider} checkout is unavailable`)
  assert.ok(
    adapter.capabilities.has("EMBEDDED_CHECKOUT"),
    `${provider} does not advertise embedded checkout`
  )
  const localPaymentId = `embedded_${provider.toLowerCase()}_${runId}`
  const request: ProviderPaymentRequest = {
    localPaymentId,
    amountMinor: 100,
    currency: "EUR",
    idempotencyKey: `embedded:${provider.toLowerCase()}:${runId}`,
    description: `CURRENT ${provider} embedded checkout certification`,
    returnUrl: `${STAGING_ORIGIN}/current-demo-admin/payment-return?embedded=${provider}`,
    cancelUrl: `${STAGING_ORIGIN}/current-demo-admin/payment-return?embedded=${provider}&cancelled=true`,
    presentationPreference: "EMBEDDED_WEB",
    metadata: { localPaymentId, certification: runId },
  }
  const checkout = await adapter.createCheckoutSession(executionContext, request)
  assert.equal(checkout.provider, provider)
  assert.equal(checkout.presentation.kind, "EMBEDDED_WEB")
  assert.equal(
    checkout.presentation.kind === "EMBEDDED_WEB"
      ? checkout.presentation.sdk
      : null,
    provider
  )
  assert.ok(
    checkout.presentation.kind === "EMBEDDED_WEB" &&
      checkout.presentation.clientSecret,
    `${provider} did not return a browser session token`
  )

  let cleanup = "unpaid sandbox checkout left to expire"
  if (provider === "MOLLIE") {
    cleanup = "no provider payment created before browser tokenisation"
  } else if (
    !deferCleanup &&
    (provider === "STRIPE" || provider === "REVOLUT" || provider === "SUMUP") &&
    adapter.cancelPayment
  ) {
    await adapter.cancelPayment(
      executionContext,
      checkout.providerPaymentId,
      `embedded:cancel:${provider.toLowerCase()}:${runId}`
    )
    cleanup = "sandbox checkout canceled"
  }
  if (deferCleanup && provider !== "MOLLIE") {
    cleanup = "cleanup deferred until browser-field inspection finishes"
  }
  return {
    report: { provider, created: true, embeddedSdkMatched: true, cleanup },
    artifact: {
      provider,
      providerPaymentId: checkout.providerPaymentId,
      providerSessionId: checkout.providerSessionId || null,
      status: checkout.status,
      presentation: checkout.presentation,
    },
  }
}

async function main() {
  assert.ok(
    ALLOWED_BRANCHES.has(
      execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim()
    ),
    "Run sandbox embedded-checkout certification from an approved payment branch"
  )
  assert.equal(
    process.env.PAYMENT_PROVIDER_SANDBOX_EMBEDDED_CHECKOUT_CREATE,
    "true",
    "Set PAYMENT_PROVIDER_SANDBOX_EMBEDDED_CHECKOUT_CREATE=true explicitly"
  )
  const runId = randomUUID().replace(/-/g, "").slice(0, 16)
  const configuredArtifactPath =
    process.env.PAYMENT_TEST_EMBEDDED_PRESENTATION_ARTIFACT?.trim() || null
  const artifactPath = configuredArtifactPath
    ? resolve(configuredArtifactPath)
    : null
  if (artifactPath) {
    assert.ok(
      artifactPath.startsWith("/tmp/"),
      "The embedded presentation artifact must be inside /tmp"
    )
  }
  const adapters: ReadonlyArray<readonly [PaymentProviderName, PaymentProviderAdapter]> = [
    ["STRIPE", new StripePaymentProviderAdapter()],
    ["REVOLUT", new RevolutPaymentProviderAdapter()],
    ["MOLLIE", new MolliePaymentProviderAdapter(undefined, () => STAGING_ORIGIN)],
    ["SQUARE", new SquarePaymentProviderAdapter()],
    ["PAYPAL", new PayPalPaymentProviderAdapter()],
    ["SUMUP", new SumUpPaymentProviderAdapter(undefined, () => STAGING_ORIGIN)],
  ]
  const reports = []
  const artifacts = []
  for (const [provider, adapter] of adapters) {
    try {
      const result = await exercise(
        provider,
        adapter,
        runId,
        Boolean(artifactPath)
      )
      reports.push({ ok: true, ...result.report })
      artifacts.push(result.artifact)
    } catch (error) {
      reports.push({
        ok: false,
        provider,
        error: error instanceof Error ? error.message : `${provider} embedded checkout failed`,
      })
    }
  }
  if (artifactPath && reports.every((report) => report.ok)) {
    writeFileSync(
      artifactPath,
      `${JSON.stringify({ version: 1, runId, checkouts: artifacts }, null, 2)}\n`,
      { mode: 0o600 }
    )
    chmodSync(artifactPath, 0o600)
  }
  console.log(JSON.stringify({
    ok: reports.every((report) => report.ok),
    environment: "sandbox",
    externalIdentifiersPrinted: false,
    localOwnerOnlyArtifactWritten: Boolean(
      artifactPath && reports.every((report) => report.ok)
    ),
    reports,
  }, null, 2))
  if (reports.some((report) => !report.ok)) process.exitCode = 1
}

void main()
