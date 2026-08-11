import assert from "node:assert/strict"
import { readFileSync, statSync, unlinkSync } from "node:fs"
import { resolve } from "node:path"
import { StripePaymentProviderAdapter } from "../src/lib/payments/adapters/stripe"
import { RevolutPaymentProviderAdapter } from "../src/lib/payments/adapters/revolut"
import { SumUpPaymentProviderAdapter } from "../src/lib/payments/adapters/sumup"
import type { PaymentProviderAdapter } from "../src/lib/payments/provider-adapter"
import type {
  PaymentProviderName,
  ProviderExecutionContext,
} from "../src/lib/payments/provider-types"

function required(name: string) {
  const value = process.env[name]?.trim()
  assert.ok(value, `${name} is required`)
  return value
}

function context(provider: "STRIPE" | "REVOLUT" | "SUMUP"): ProviderExecutionContext {
  const externalMerchantAccountId = provider === "STRIPE"
    ? required("PAYMENT_TEST_STRIPE_ACCOUNT_ID")
    : provider === "REVOLUT"
      ? required("PAYMENT_TEST_REVOLUT_MERCHANT_REFERENCE")
      : required("PAYMENT_TEST_SUMUP_MERCHANT_CODE")
  const credentials: Record<string, string> = provider === "STRIPE"
    ? { secretKey: required("PAYMENT_TEST_STRIPE_SECRET_KEY") }
    : provider === "REVOLUT"
      ? { apiKey: required("PAYMENT_TEST_REVOLUT_API_KEY") }
      : { apiKey: required("PAYMENT_TEST_SUMUP_API_KEY") }
  return {
    account: {
      providerAccountId: `sandbox-embedded-${provider.toLowerCase()}`,
      provider,
      accountScopeId: externalMerchantAccountId,
      externalMerchantAccountId,
      ownership: "STUDIO_OWNED",
      connectionType: "API_CREDENTIALS",
      credentialRef: `pcv1:test:${provider.toLowerCase()}`,
      credentialVersion: 1,
      environment: "SANDBOX",
      studioId: "current-demo-admin",
      locationId: null,
    },
    credentials,
  }
}

async function main() {
  assert.equal(
    process.env.PAYMENT_PROVIDER_SANDBOX_EMBEDDED_CHECKOUT_CLEANUP,
    "true",
    "Set PAYMENT_PROVIDER_SANDBOX_EMBEDDED_CHECKOUT_CLEANUP=true explicitly"
  )
  const artifactPath = resolve(required("PAYMENT_TEST_EMBEDDED_PRESENTATION_ARTIFACT"))
  assert.ok(artifactPath.startsWith("/tmp/"), "The cleanup artifact must be inside /tmp")
  assert.equal(statSync(artifactPath).mode & 0o077, 0, "The cleanup artifact must be owner-only")
  const parsed = JSON.parse(readFileSync(artifactPath, "utf8")) as {
    version?: unknown
    runId?: unknown
    checkouts?: unknown
  }
  assert.equal(parsed.version, 1)
  assert.equal(typeof parsed.runId, "string")
  assert.ok(Array.isArray(parsed.checkouts))
  const adapters = new Map<PaymentProviderName, PaymentProviderAdapter>([
    ["STRIPE", new StripePaymentProviderAdapter()],
    ["REVOLUT", new RevolutPaymentProviderAdapter()],
    ["SUMUP", new SumUpPaymentProviderAdapter()],
  ])
  const cleaned = []
  for (const value of parsed.checkouts) {
    assert.ok(value && typeof value === "object" && !Array.isArray(value))
    const checkout = value as Record<string, unknown>
    const provider = checkout.provider
    if (provider !== "STRIPE" && provider !== "REVOLUT" && provider !== "SUMUP") continue
    assert.equal(typeof checkout.providerPaymentId, "string")
    const adapter = adapters.get(provider)!
    assert.ok(adapter.cancelPayment)
    await adapter.cancelPayment(
      context(provider),
      checkout.providerPaymentId as string,
      `embedded:cleanup:${provider.toLowerCase()}:${parsed.runId}`
    )
    cleaned.push({ provider, canceled: true })
  }
  unlinkSync(artifactPath)
  console.log(JSON.stringify({
    ok: true,
    sandboxOnly: true,
    artifactRemoved: true,
    unpaidSquareAndPayPalCheckoutsLeftToExpire: true,
    cleaned,
  }, null, 2))
}

void main()
