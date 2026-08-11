import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { chmodSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseEnv } from "node:util"
import { randomUUID } from "node:crypto"
import { StripePaymentProviderAdapter } from "../src/lib/payments/adapters/stripe"
import { RevolutPaymentProviderAdapter } from "../src/lib/payments/adapters/revolut"
import { MolliePaymentProviderAdapter } from "../src/lib/payments/adapters/mollie"
import { SquarePaymentProviderAdapter } from "../src/lib/payments/adapters/square"
import { PayPalPaymentProviderAdapter } from "../src/lib/payments/adapters/paypal"
import type { PaymentProviderAdapter } from "../src/lib/payments/provider-adapter"
import type { PaymentProviderName, ProviderExecutionContext, ProviderPaymentRequest } from "../src/lib/payments/provider-types"

const EXPECTED_BRANCH = "codex/provider-agnostic-payments"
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
    lines.push("", "# Current sandbox checkout certification run.")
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
          : required(environment, "PAYMENT_TEST_PAYPAL_CLIENT_ID")
  const publicConfig = provider === "STRIPE"
    ? { publishableKey: required(environment, "PAYMENT_TEST_STRIPE_PUBLISHABLE_KEY") }
    : provider === "SQUARE"
      ? {
          applicationId: required(environment, "PAYMENT_TEST_SQUARE_APPLICATION_ID"),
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
          : {
              clientId: required(environment, "PAYMENT_TEST_PAYPAL_CLIENT_ID"),
              clientSecret: required(environment, "PAYMENT_TEST_PAYPAL_CLIENT_SECRET"),
              webhookId: required(environment, "PAYMENT_TEST_PAYPAL_WEBHOOK_ID"),
            }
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

async function createCheckout(
  provider: PaymentProviderName,
  adapter: PaymentProviderAdapter,
  environment: Readonly<Record<string, string | undefined>>,
  runId: string
) {
  assert.ok(adapter.createCheckoutSession, `${provider} hosted checkout is unavailable`)
  const localPaymentId = `cert_${provider.toLowerCase()}_${runId}`
  const studioSubdomain = required(environment, "PAYMENT_TEST_STUDIO_SUBDOMAIN")
  const paymentReturnUrl = `${STAGING_ORIGIN}/${encodeURIComponent(studioSubdomain)}/payment-return`
  const request: ProviderPaymentRequest = {
    localPaymentId,
    amountMinor: 100,
    currency: "EUR",
    idempotencyKey: `cert:${provider.toLowerCase()}:${runId}`,
    description: `CURRENT ${provider} staging certification`,
    returnUrl: `${paymentReturnUrl}?provider=${provider}&certification=${runId}`,
    cancelUrl: `${paymentReturnUrl}?provider=${provider}&certification=${runId}&cancelled=true`,
    presentationPreference: "HOSTED_REDIRECT",
    metadata: { localPaymentId, certification: runId },
  }
  const checkout = await adapter.createCheckoutSession(context(provider, environment), request)
  assert.equal(checkout.presentation.kind, "HOSTED_REDIRECT", `${provider} did not return a hosted checkout`)
  const url = checkout.presentation.url
  const parsed = new URL(url)
  assert.equal(parsed.protocol, "https:")
  return {
    providerPaymentId: checkout.providerPaymentId,
    providerSessionId: checkout.providerSessionId || "",
    url,
  }
}

async function main() {
  assert.equal(execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim(), EXPECTED_BRANCH)
  assert.equal(process.env.PAYMENT_PROVIDER_SANDBOX_CHECKOUT_CREATE, "true", "Set PAYMENT_PROVIDER_SANDBOX_CHECKOUT_CREATE=true explicitly")
  const environment = parseEnv(readFileSync(TEST_ENV_PATH, "utf8"))
  const runId = randomUUID().replace(/-/g, "").slice(0, 16)
  const adapters: ReadonlyArray<readonly [PaymentProviderName, PaymentProviderAdapter]> = [
    ["STRIPE", new StripePaymentProviderAdapter()],
    ["REVOLUT", new RevolutPaymentProviderAdapter()],
    ["MOLLIE", new MolliePaymentProviderAdapter(undefined, () => STAGING_ORIGIN)],
    ["SQUARE", new SquarePaymentProviderAdapter()],
    ["PAYPAL", new PayPalPaymentProviderAdapter()],
  ]
  const reports: Array<Record<string, unknown>> = []
  updateTestEnvironment({ PAYMENT_TEST_CHECKOUT_CERTIFICATION_RUN_ID: runId })
  for (const [provider, adapter] of adapters) {
    const checkout = await createCheckout(provider, adapter, environment, runId)
    updateTestEnvironment({
      [`PAYMENT_TEST_${provider}_CHECKOUT_PAYMENT_ID`]: checkout.providerPaymentId,
      [`PAYMENT_TEST_${provider}_CHECKOUT_SESSION_ID`]: checkout.providerSessionId,
      [`PAYMENT_TEST_${provider}_CHECKOUT_URL`]: checkout.url,
    })
    reports.push({
      provider,
      created: true,
      providerPaymentId: checkout.providerPaymentId,
      hostedCheckoutStoredLocally: true,
    })
  }
  console.log(JSON.stringify({
    ok: true,
    environment: "sandbox",
    runId,
    checkouts: reports,
    checkoutUrlsPrinted: false,
    localEnvironmentUpdated: true,
  }, null, 2))
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Sandbox checkout creation failed")
  process.exitCode = 1
})
