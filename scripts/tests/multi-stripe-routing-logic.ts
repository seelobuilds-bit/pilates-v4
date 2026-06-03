import assert from "node:assert/strict"
import fs from "node:fs"
import { resolveStripeAccountFromStudio } from "../../src/lib/studio-stripe-accounts"
import { resolveAccountScopedStripeCustomerId } from "../../src/lib/stripe-customer-logic"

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
    multiStripeAccountsAllowed: true,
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
    multiStripeAccountsAllowed: true,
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
    multiStripeAccountsAllowed: true,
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
    multiStripeAccountsAllowed: true,
    multiStripeAccountsEnabled: true,
    stripeAccounts: [
      activeAccount({
        id: "draft",
        stripeAccountId: "pending_draft",
        locationId: "loc_draft",
        currency: "eur",
        chargesEnabled: false,
        payoutsEnabled: false,
        onboardingComplete: false,
        status: "PENDING",
      }),
    ],
  }, { locationId: "loc_draft", currency: "eur" })

  assert.equal(resolved.accountId, "acct_legacy")
  assert.equal(resolved.source, "legacy")
}

{
  const resolved = resolveStripeAccountFromStudio({
    ...baseStudio,
    multiStripeAccountsAllowed: false,
    multiStripeAccountsEnabled: true,
    stripeAccounts: [activeAccount({ stripeAccountId: "acct_multi", locationId: "loc_enabled" })],
  }, { locationId: "loc_enabled" })

  assert.equal(resolved.accountId, "acct_legacy")
  assert.equal(resolved.source, "legacy")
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

assert.equal(
  resolveAccountScopedStripeCustomerId({
    mappedCustomerId: "cus_connected_a",
    legacyCustomerId: "cus_legacy",
    connectedAccountId: "acct_a",
    legacyStudioStripeAccountId: "acct_legacy",
  }),
  "cus_connected_a",
  "connected-account customer mappings take precedence over the legacy client customer field"
)

assert.equal(
  resolveAccountScopedStripeCustomerId({
    mappedCustomerId: null,
    legacyCustomerId: "cus_legacy",
    connectedAccountId: "acct_legacy",
    legacyStudioStripeAccountId: "acct_legacy",
  }),
  "cus_legacy",
  "legacy customer IDs remain valid for the legacy studio Stripe account"
)

assert.equal(
  resolveAccountScopedStripeCustomerId({
    mappedCustomerId: null,
    legacyCustomerId: "cus_wrong_account",
    connectedAccountId: "acct_location_b",
    legacyStudioStripeAccountId: "acct_legacy",
  }),
  null,
  "legacy client customer IDs must not be reused for a different connected account"
)

assert.equal(
  resolveAccountScopedStripeCustomerId({
    mappedCustomerId: null,
    legacyCustomerId: "cus_legacy",
    connectedAccountId: "acct_location_b",
    legacyStudioStripeAccountId: null,
  }),
  null,
  "callers must pass the legacy studio Stripe account before a legacy customer can be reused"
)

const studioStripeAccountsRouteSource = fs.readFileSync("src/app/api/studio/stripe/accounts/route.ts", "utf8")
assert.match(
  studioStripeAccountsRouteSource,
  /accounts: accounts\.map\(serializeAccount\)/,
  "studio Stripe accounts GET should return saved draft rows after refresh"
)
assert.match(
  studioStripeAccountsRouteSource,
  /multiStripeAccountsAllowed: \(studio\?\.multiStripeAccountsAllowed \?\? false\) \|\| accounts\.length > 0/,
  "saved draft rows should make the location Stripe accounts section visible"
)
assert.match(
  studioStripeAccountsRouteSource,
  /"Cache-Control": "no-store"/,
  "studio Stripe account list should bypass stale cached responses"
)

console.log("Multi-Stripe routing logic passed")
