import assert from "node:assert/strict"
import { resolveStripeAccountFromStudio } from "../../src/lib/studio-stripe-accounts"

const baseStudio = {
  id: "studio_1",
  stripeAccountId: "acct_legacy",
  stripeChargesEnabled: true,
  stripePayoutsEnabled: true,
  stripeOnboardingComplete: true,
  stripeCurrency: "usd",
}

const activeAccount = (overrides: Partial<NonNullable<Parameters<typeof resolveStripeAccountFromStudio>[0]["stripeAccounts"]>[number]>) => ({
  id: overrides.id || "record_1",
  label: overrides.label || "Primary",
  stripeAccountId: overrides.stripeAccountId || "acct_primary",
  currency: overrides.currency || "usd",
  locationId: overrides.locationId ?? null,
  isDefault: overrides.isDefault ?? false,
  chargesEnabled: overrides.chargesEnabled ?? true,
  payoutsEnabled: overrides.payoutsEnabled ?? true,
  onboardingComplete: overrides.onboardingComplete ?? true,
  disabledAt: overrides.disabledAt ?? null,
  status: overrides.status || "ACTIVE",
})

{
  const resolved = resolveStripeAccountFromStudio({
    ...baseStudio,
    multiStripeAccountsEnabled: true,
    stripeAccounts: [
      activeAccount({ id: "default", stripeAccountId: "acct_default", isDefault: true }),
      activeAccount({ id: "nyc", stripeAccountId: "acct_nyc", locationId: "loc_nyc", currency: "usd" }),
    ],
  }, { locationId: "loc_nyc" })

  assert.equal(resolved.accountId, "acct_nyc")
  assert.equal(resolved.source, "location")
}

{
  const resolved = resolveStripeAccountFromStudio({
    ...baseStudio,
    multiStripeAccountsEnabled: true,
    stripeAccounts: [
      activeAccount({ id: "gbp", stripeAccountId: "acct_gbp", currency: "gbp" }),
      activeAccount({ id: "eur", stripeAccountId: "acct_eur", currency: "eur", isDefault: true }),
    ],
  }, { currency: "gbp" })

  assert.equal(resolved.accountId, "acct_gbp")
  assert.equal(resolved.source, "currency")
}

{
  const resolved = resolveStripeAccountFromStudio({
    ...baseStudio,
    multiStripeAccountsEnabled: true,
    stripeAccounts: [
      activeAccount({ id: "disabled", stripeAccountId: "acct_disabled", isDefault: true, status: "DISABLED" }),
      activeAccount({ id: "fallback", stripeAccountId: "acct_fallback" }),
    ],
  }, { locationId: "missing", currency: "gbp" })

  assert.equal(resolved.accountId, "acct_fallback")
  assert.equal(resolved.source, "default")
}

{
  const resolved = resolveStripeAccountFromStudio({
    ...baseStudio,
    multiStripeAccountsEnabled: false,
    stripeAccounts: [activeAccount({ stripeAccountId: "acct_multi" })],
  })

  assert.equal(resolved.accountId, "acct_legacy")
  assert.equal(resolved.source, "legacy")
}

{
  const resolved = resolveStripeAccountFromStudio({
    id: "studio_no_payments",
    stripeAccountId: null,
    stripeChargesEnabled: false,
    stripePayoutsEnabled: false,
    stripeOnboardingComplete: false,
    stripeCurrency: "eur",
    multiStripeAccountsEnabled: false,
    stripeAccounts: [],
  })

  assert.equal(resolved.accountId, null)
  assert.equal(resolved.currency, "eur")
  assert.equal(resolved.source, "none")
}

console.log("Multi-Stripe routing logic passed")
