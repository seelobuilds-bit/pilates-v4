import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { chmodSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseEnv } from "node:util"
import { StripePaymentProviderAdapter } from "../src/lib/payments/adapters/stripe"
import { RevolutPaymentProviderAdapter } from "../src/lib/payments/adapters/revolut"
import { MolliePaymentProviderAdapter } from "../src/lib/payments/adapters/mollie"
import { SquarePaymentProviderAdapter } from "../src/lib/payments/adapters/square"
import { PayPalPaymentProviderAdapter } from "../src/lib/payments/adapters/paypal"
import { SumUpPaymentProviderAdapter } from "../src/lib/payments/adapters/sumup"
import type { PaymentProviderAdapter } from "../src/lib/payments/provider-adapter"
import type { PaymentProviderName, ProviderExecutionContext, ProviderRefundResult } from "../src/lib/payments/provider-types"

const ALLOWED_BRANCHES = new Set([
  "codex/provider-agnostic-payments",
  "codex/native-attendance-parity",
])
const TEST_ENV_PATH = resolve(process.cwd(), ".env.payment-tests.local")
const STAGING_ORIGIN = "https://staging.thecurrent.app"

function required(environment: Readonly<Record<string, string | undefined>>, name: string) {
  const value = environment[name]?.trim()
  assert.ok(value, `${name} is required`)
  assert.equal(/[\r\n\0]/.test(value), false, `${name} is invalid`)
  return value
}

function updateTestEnvironment(updates: Readonly<Record<string, string>>) {
  const before = readFileSync(TEST_ENV_PATH, "utf8")
  assert.equal(statSync(TEST_ENV_PATH).mode & 0o077, 0, "The test environment must remain owner-only")
  const pending = new Map(Object.entries(updates))
  const lines = before.split(/\r?\n/).map((line) => {
    const match = line.match(/^([A-Z0-9_]+)=/)
    if (!match || !pending.has(match[1])) return line
    const value = pending.get(match[1])!
    pending.delete(match[1])
    return `${match[1]}=${JSON.stringify(value)}`
  })
  if (pending.size) {
    lines.push("", "# Current sandbox transaction certification results.")
    for (const [name, value] of pending) lines.push(`${name}=${JSON.stringify(value)}`)
  }
  const temporaryPath = `${TEST_ENV_PATH}.tmp-${process.pid}`
  writeFileSync(temporaryPath, `${lines.join("\n").replace(/\n+$/, "")}\n`, { mode: 0o600 })
  chmodSync(temporaryPath, 0o600)
  renameSync(temporaryPath, TEST_ENV_PATH)
  chmodSync(TEST_ENV_PATH, 0o600)
}

function context(
  provider: PaymentProviderName,
  environment: Readonly<Record<string, string | undefined>>
): ProviderExecutionContext {
  const accountId = required(environment, `PAYMENT_TEST_${provider}_PROVIDER_ACCOUNT_ID`)
  const externalMerchantAccountId = provider === "STRIPE"
    ? required(environment, "PAYMENT_TEST_STRIPE_ACCOUNT_ID")
    : provider === "REVOLUT"
      ? required(environment, "PAYMENT_TEST_REVOLUT_MERCHANT_REFERENCE")
      : provider === "MOLLIE"
      ? required(environment, "PAYMENT_TEST_MOLLIE_PROFILE_ID")
      : provider === "SQUARE"
        ? required(environment, "PAYMENT_TEST_SQUARE_LOCATION_ID")
        : provider === "PAYPAL"
          ? required(environment, "PAYMENT_TEST_PAYPAL_CLIENT_ID")
          : required(environment, "PAYMENT_TEST_SUMUP_MERCHANT_CODE")
  const publicConfig = provider === "STRIPE"
    ? { publishableKey: required(environment, "PAYMENT_TEST_STRIPE_PUBLISHABLE_KEY") }
    : provider === "REVOLUT"
      ? { publicToken: required(environment, "PAYMENT_TEST_REVOLUT_PUBLIC_TOKEN") }
    : provider === "SQUARE"
      ? {
          applicationId: required(environment, "PAYMENT_TEST_SQUARE_APPLICATION_ID"),
          merchantCountry: "IE",
          webhookNotificationUrl: required(environment, "PAYMENT_TEST_SQUARE_WEBHOOK_URL"),
        }
      : undefined
  const credentials: Record<string, string> = provider === "STRIPE"
    ? {
        secretKey: required(environment, "PAYMENT_TEST_STRIPE_SECRET_KEY"),
        webhookSecret: required(environment, "PAYMENT_TEST_STRIPE_WEBHOOK_SECRET"),
      }
    : provider === "REVOLUT"
      ? {
          apiKey: required(environment, "PAYMENT_TEST_REVOLUT_API_KEY"),
          webhookSecret: required(environment, "PAYMENT_TEST_REVOLUT_WEBHOOK_SECRET"),
        }
      : provider === "MOLLIE"
        ? { apiKey: required(environment, "PAYMENT_TEST_MOLLIE_API_KEY") }
        : provider === "SQUARE"
          ? {
              accessToken: required(environment, "PAYMENT_TEST_SQUARE_ACCESS_TOKEN"),
              webhookSecret: required(environment, "PAYMENT_TEST_SQUARE_WEBHOOK_SIGNATURE_KEY"),
            }
          : provider === "PAYPAL"
            ? {
              clientId: required(environment, "PAYMENT_TEST_PAYPAL_CLIENT_ID"),
              clientSecret: required(environment, "PAYMENT_TEST_PAYPAL_CLIENT_SECRET"),
              webhookId: required(environment, "PAYMENT_TEST_PAYPAL_WEBHOOK_ID"),
            }
            : { apiKey: required(environment, "PAYMENT_TEST_SUMUP_API_KEY") }
  return {
    account: {
      providerAccountId: accountId,
      provider,
      accountScopeId: externalMerchantAccountId,
      externalMerchantAccountId,
      ownership: "STUDIO_OWNED",
      connectionType: "API_CREDENTIALS",
      credentialRef: `pcv1:test:${provider.toLowerCase()}`,
      credentialVersion: 2,
      publicConfig,
      environment: "SANDBOX",
      studioId: "current-demo-admin",
      locationId: null,
    },
    credentials,
  }
}

async function certifyProvider(
  provider: PaymentProviderName,
  adapter: PaymentProviderAdapter,
  environment: Readonly<Record<string, string | undefined>>,
  runId: string
) {
  assert.ok(adapter.retrievePayment, `${provider} payment retrieval is unavailable`)
  assert.ok(adapter.createRefund, `${provider} refunds are unavailable`)
  const paymentReference =
    environment[`PAYMENT_TEST_${provider}_CHECKOUT_PAYMENT_ID`]?.trim() ||
    required(environment, `PAYMENT_TEST_${provider}_CANONICAL_PAYMENT_ID`)
  let payment = await adapter.retrievePayment(
    context(provider, environment),
    paymentReference
  )
  if (
    provider === "PAYPAL" &&
    payment.status === "REQUIRES_ACTION" &&
    payment.rawReference?.completionReady === true
  ) {
    assert.ok(adapter.completeCheckoutPayment, "PayPal checkout completion is unavailable")
    payment = await adapter.completeCheckoutPayment(
      context(provider, environment),
      payment.providerPaymentId,
      `cert:capture:${provider.toLowerCase()}:${runId}`
    )
  }
  assert.equal(payment.status, "SUCCEEDED", `${provider} checkout is not succeeded`)
  const expectedAmountMinor = Number(
    environment[`PAYMENT_TEST_${provider}_EXPECTED_AMOUNT_MINOR`] || "100"
  )
  assert.ok(
    Number.isSafeInteger(expectedAmountMinor) && expectedAmountMinor > 0,
    `${provider} expected amount is invalid`
  )
  assert.equal(payment.amountMinor, expectedAmountMinor, `${provider} checkout amount changed`)
  assert.equal(payment.currency, "eur", `${provider} checkout currency changed`)
  updateTestEnvironment({
    [`PAYMENT_TEST_${provider}_CANONICAL_PAYMENT_ID`]: payment.providerPaymentId,
    [`PAYMENT_TEST_${provider}_CANONICAL_PAYMENT_STATUS`]: payment.status,
  })

  const refundAmountMinor = Number(
    environment[`PAYMENT_TEST_${provider}_REFUND_AMOUNT_MINOR`] || "40"
  )
  assert.ok(
    Number.isSafeInteger(refundAmountMinor) &&
      refundAmountMinor > 0 &&
      refundAmountMinor <= expectedAmountMinor,
    `${provider} refund amount is invalid`
  )
  const refundAttemptId = `cert_ref_${provider.toLowerCase()}_${runId}`
  let refund: ProviderRefundResult
  const recordedRefundId = environment[
    `PAYMENT_TEST_${provider}_REFUND_ID`
  ]?.trim()
  if (recordedRefundId && adapter.retrieveRefund) {
    refund = await adapter.retrieveRefund(context(provider, environment), {
      providerPaymentId: payment.providerPaymentId,
      providerRefundId: recordedRefundId,
    })
  } else try {
    refund = await adapter.createRefund(context(provider, environment), {
      localPaymentId: `cert_${provider.toLowerCase()}_${runId}`,
      providerPaymentId: payment.providerPaymentId,
      amountMinor: refundAmountMinor,
      currency: payment.currency,
      idempotencyKey: `cert:refund:${provider.toLowerCase()}:${runId}`,
      reason: "requested_by_customer",
      metadata: { refundAttemptId, certification: runId },
    })
  } catch (error) {
    assert.ok(adapter.listPaymentRefunds, `${provider} has no payment-scoped refund recovery`)
    let matches: ProviderRefundResult[] = []
    for (const delayMs of [500, 1_500, 3_500, 5_000]) {
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      const listed = await adapter.listPaymentRefunds(
        context(provider, environment),
        payment.providerPaymentId,
        { refundAttemptId, idempotencyKey: `cert:refund:${provider.toLowerCase()}:${runId}` }
      )
      const exactMatches = listed.filter((item) =>
        item.rawReference?.refundAttemptId === refundAttemptId ||
        item.rawReference?.refundIdempotencyKey ===
          `cert:refund:${provider.toLowerCase()}:${runId}`
      )
      const amountMatches = listed.filter(
        (item) => item.amountMinor === refundAmountMinor && item.currency === payment.currency
      )
      matches = exactMatches.length > 0 ? exactMatches : amountMatches
      if (matches.length === 1) break
      assert.ok(matches.length <= 1, `${provider} refund recovery is ambiguous`)
    }
    assert.equal(
      matches.length,
      1,
      `${provider} refund was not recoverable from its parent payment after ${error instanceof Error ? error.message : "the create request failed"}`
    )
    refund = matches[0]
  }
  assert.equal(refund.provider, provider)
  assert.equal(refund.providerPaymentId, payment.providerPaymentId)
  assert.equal(refund.amountMinor, refundAmountMinor)
  assert.equal(refund.currency, "eur")
  assert.ok(["PENDING", "PROCESSING", "SUCCEEDED"].includes(refund.status), `${provider} refund was rejected`)
  updateTestEnvironment({
    [`PAYMENT_TEST_${provider}_REFUND_ID`]: refund.providerRefundId,
    [`PAYMENT_TEST_${provider}_REFUND_STATUS`]: refund.status,
  })
  return { provider, paymentSucceeded: true, partialRefundAccepted: true, refundStatus: refund.status }
}

async function main() {
  assert.ok(
    ALLOWED_BRANCHES.has(
      execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim()
    ),
    "Run sandbox transaction certification from an approved payment branch"
  )
  assert.equal(
    process.env.PAYMENT_PROVIDER_SANDBOX_TRANSACTION_CERTIFICATION,
    "true",
    "Set PAYMENT_PROVIDER_SANDBOX_TRANSACTION_CERTIFICATION=true explicitly"
  )
  const environment = {
    ...parseEnv(readFileSync(TEST_ENV_PATH, "utf8")),
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([name, value]) => name.startsWith("PAYMENT_TEST_") && typeof value === "string"
      )
    ),
  }
  assert.equal(required(environment, "PAYMENT_TEST_STUDIO_SUBDOMAIN"), "current-demo-admin")
  const runId = required(environment, "PAYMENT_TEST_CHECKOUT_CERTIFICATION_RUN_ID")
  const adapters: ReadonlyArray<readonly [PaymentProviderName, PaymentProviderAdapter]> = [
    ["STRIPE", new StripePaymentProviderAdapter()],
    ["REVOLUT", new RevolutPaymentProviderAdapter()],
    ["MOLLIE", new MolliePaymentProviderAdapter(undefined, () => STAGING_ORIGIN)],
    ["SQUARE", new SquarePaymentProviderAdapter()],
    ["PAYPAL", new PayPalPaymentProviderAdapter()],
    ["SUMUP", new SumUpPaymentProviderAdapter()],
  ]
  const requestedProviders = new Set(
    (environment.PAYMENT_TEST_CERTIFICATION_PROVIDERS || adapters.map(([provider]) => provider).join(","))
      .split(",")
      .map((value) => value.trim().toUpperCase())
      .filter(Boolean)
  )
  const knownProviders = new Set(adapters.map(([provider]) => provider))
  for (const provider of requestedProviders) {
    assert.ok(knownProviders.has(provider as PaymentProviderName), `Unknown certification provider: ${provider}`)
  }
  assert.ok(requestedProviders.size > 0, "At least one certification provider is required")
  updateTestEnvironment({ PAYMENT_TEST_REFUND_CERTIFICATION_RUN_ID: runId })
  const results = []
  for (const [provider, adapter] of adapters) {
    if (!requestedProviders.has(provider)) continue
    results.push(await certifyProvider(provider, adapter, environment, runId))
  }
  console.log(JSON.stringify({
    ok: true,
    environment: "sandbox",
    providers: results,
    externalIdentifiersPrinted: false,
    localEnvironmentUpdated: true,
  }, null, 2))
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Sandbox transaction certification failed")
  process.exitCode = 1
})
