import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  createPaymentOperationReservation,
  fingerprintPaymentOperation,
  resolvePaymentProviderForStudio,
} from "../../src/lib/payments"
import {
  PAYMENT_PLATFORM_ACCOUNT_SCOPE,
  parsePaymentProvider,
  paymentProviderScopeKey,
} from "../../src/lib/payments/provider"
import { getRyftWebhookSecrets } from "../../src/lib/ryft/config"
import { resolveProviderDefaultCurrency } from "../../src/lib/provider-default-currency"

assert.equal(parsePaymentProvider("STRIPE"), "STRIPE")
assert.equal(parsePaymentProvider("RYFT"), "RYFT")
assert.throws(() => parsePaymentProvider("stripe"), /Unsupported payment provider/)
assert.throws(() => parsePaymentProvider("UNKNOWN"), /Unsupported payment provider/)
assert.equal(
  paymentProviderScopeKey({ provider: "RYFT", accountScopeId: PAYMENT_PLATFORM_ACCOUNT_SCOPE }),
  "RYFT:platform"
)

assert.equal(
  resolvePaymentProviderForStudio(
    { id: "studio_a", subdomain: "alpha", paymentProvider: "STRIPE" },
    {
      defaultProvider: "STRIPE",
      ryftEnabled: false,
      ryftStudioIds: new Set(),
      ryftStudioSubdomains: new Set(),
    }
  ),
  "STRIPE"
)
assert.throws(
  () =>
    resolvePaymentProviderForStudio(
      { id: "studio_a", subdomain: "alpha", paymentProvider: "RYFT" },
      {
        defaultProvider: "STRIPE",
        ryftEnabled: false,
        ryftStudioIds: new Set(),
        ryftStudioSubdomains: new Set(),
      }
    ),
  /RYFT_ENABLED is false/
)

const readyRyftAccount = {
  currency: "eur",
  locationId: null,
  isDefault: true,
  status: "ACTIVE",
  chargesEnabled: true,
  payoutsEnabled: true,
  onboardingComplete: true,
  disabledAt: null,
}
assert.equal(
  resolveProviderDefaultCurrency({
    stripeCurrency: "usd",
    paymentProvider: "RYFT",
    paymentAccounts: [readyRyftAccount],
    country: "IE",
  }),
  "eur",
  "mobile summaries must use the ready Ryft default instead of legacy stripeCurrency"
)
assert.equal(
  resolveProviderDefaultCurrency({
    country: "UK",
    stripeCurrency: "usd",
    paymentProvider: "RYFT",
    paymentAccounts: [{ ...readyRyftAccount, currency: "eur", locationId: "dublin" }],
  }),
  "gbp",
  "a location-specific Ryft account must not become the studio-wide default"
)
assert.throws(
  () =>
    resolvePaymentProviderForStudio(
      { id: "studio_a", subdomain: "alpha", paymentProvider: "RYFT" },
      {
        defaultProvider: "STRIPE",
        ryftEnabled: true,
        ryftStudioIds: new Set(["studio_b"]),
        ryftStudioSubdomains: new Set(),
      }
    ),
  /outside the Ryft rollout allow-list/
)

assert.equal(
  fingerprintPaymentOperation({ a: 1, b: { c: true } }),
  fingerprintPaymentOperation({ b: { c: true }, a: 1 }),
  "request fingerprints must be stable across object key order"
)
const reservation = createPaymentOperationReservation({
  provider: "RYFT",
  accountScopeId: "ac_test",
  operationKey: "membership:plan_1:2026-07-14",
  request: { amount: 2500, currency: "GBP" },
})
assert.equal(reservation.provider, "RYFT")
assert.equal(reservation.accountScopeId, "ac_test")
assert.match(reservation.requestFingerprint, /^[a-f0-9]{64}$/)

assert.deepEqual(
  getRyftWebhookSecrets({
    required: true,
    env: {
      RYFT_WEBHOOK_SECRET: "current",
      RYFT_WEBHOOK_SECRET_PREVIOUS: "previous",
    },
  }),
  ["current", "previous"]
)
assert.throws(
  () => getRyftWebhookSecrets({ required: true, env: {} }),
  /RYFT_WEBHOOK_SECRET is required/
)

const root = process.cwd()
const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8")
const migration = readFileSync(
  join(root, "prisma/sql/add_provider_neutral_payment_foundation.sql"),
  "utf8"
)
for (const model of [
  "PaymentAccount",
  "PaymentCustomer",
  "PaymentMethodReference",
  "PaymentOperation",
  "PaymentWebhookEvent",
  "StoredPaymentConsent",
]) {
  assert.match(schema, new RegExp(`model ${model} \\{`))
  assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS "${model}"`))
}
assert.match(schema, /paymentProvider\s+PaymentProvider\s+@default\(STRIPE\)/)
const studioModel = schema.match(/model Studio \{[\s\S]*?\n\}/)?.[0] || ""
assert.match(studioModel, /paymentProvider\s+PaymentProvider\s+@default\(RYFT\)/)
assert.match(schema, /@@unique\(\[provider, accountScopeId, operationKey\]\)/)
assert.match(schema, /@@unique\(\[provider, accountScopeId, providerEventId\]\)/)

console.log("Ryft provider foundation checks passed")
