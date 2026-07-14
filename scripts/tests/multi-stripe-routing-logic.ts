import assert from "node:assert/strict"
import fs from "node:fs"
import {
  resolveStripeAccountFromStudio,
  resolveStripeCurrencyFromStudio,
} from "../../src/lib/studio-stripe-accounts"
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
  const currency = resolveStripeCurrencyFromStudio(
    {
      ...baseStudio,
      multiStripeAccountsAllowed: true,
      multiStripeAccountsEnabled: true,
      stripeAccounts: [
        activeAccount({
          id: "restricted-eur",
          stripeAccountId: "acct_restricted_eur",
          currency: "eur",
          locationId: "loc_restricted",
          chargesEnabled: false,
          status: "RESTRICTED",
        }),
      ],
    },
    { locationId: "loc_restricted", currency: "usd" }
  )

  assert.equal(
    currency,
    "eur",
    "staff previews should preserve a restricted location account's currency while backup routing is active"
  )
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
const studioStripeAccountRecordRouteSource = fs.readFileSync("src/app/api/studio/stripe/accounts/[accountRecordId]/route.ts", "utf8")
const studioPaymentsPageSource = fs.readFileSync("src/app/(dashboard)/studio/payments/page.tsx", "utf8")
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
assert.match(
  studioStripeAccountRecordRouteSource,
  /studio\?\.stripeAccountId === account\.stripeAccountId/,
  "disabling a location Stripe account should detect when it is also the studio fallback account"
)
assert.match(
  studioStripeAccountRecordRouteSource,
  /stripeAccountId: null/,
  "disabling the fallback location Stripe account should clear the legacy fallback pointer"
)
assert.match(
  studioPaymentsPageSource,
  /fetch\("\/api\/studio\/stripe\/accounts", \{ cache: "no-store" \}\)/,
  "studio payments page should load saved Stripe account records for single and multi-account displays"
)
assert.match(
  studioPaymentsPageSource,
  /body: JSON\.stringify\(accountRecordId \? \{ accountRecordId \} : \{\}\)/,
  "studio payments page account sessions should target the selected location Stripe account when needed"
)
assert.match(
  studioPaymentsPageSource,
  /View Stripe account/,
  "studio payments page should expose account context when multiple Stripe accounts exist"
)

const embedPaymentIntentRouteSource = fs.readFileSync("src/app/api/booking/[subdomain]/create-payment-intent/route.ts", "utf8")
assert.match(
  embedPaymentIntentRouteSource,
  /resolveStripePaymentRoute\(studio, \{\s+locationId: classSession\.location\.id,\s+currency: studio\.stripeCurrency,\s+\}\)/,
  "booking embed payment intents should resolve a processor route by the selected class location"
)
assert.match(
  embedPaymentIntentRouteSource,
  /getStripeRequestOptions\(runtime\)/,
  "booking embed payment intents should derive Connect headers from the selected processor runtime"
)
assert.match(
  embedPaymentIntentRouteSource,
  /stripeConnectedAccountId: (?:stripePaymentRoute|paymentRoute)\.accountScopeId,\s+stripeProcessor: (?:stripePaymentRoute|paymentRoute)\.processor/,
  "booking embed payments should persist both the owning account scope and processor"
)
assert.match(
  embedPaymentIntentRouteSource,
  /connectedAccountId: runtime\.connectedAccountId,\s+publishableKey: runtime\.publishableKey/,
  "booking embed payment setup should return direct-or-Connect client configuration"
)

const legacyCheckoutRouteSource = fs.readFileSync("src/app/api/booking/[subdomain]/checkout/route.ts", "utf8")
assert.match(
  legacyCheckoutRouteSource,
  /resolveStripePaymentRoute\(studio, \{\s+locationId: classSession\.location\.id,\s+currency: studio\.stripeCurrency,\s+\}\)/,
  "legacy booking checkout should resolve its processor route by class location"
)
assert.match(
  legacyCheckoutRouteSource,
  /stripeConnectedAccountId: paymentRoute\.accountScopeId,\s+stripeProcessor: paymentRoute\.processor/,
  "legacy booking checkout should persist the processor that owns the Checkout Session"
)

const embedConfirmPaymentRouteSource = fs.readFileSync("src/app/api/booking/[subdomain]/confirm-payment/route.ts", "utf8")
assert.match(
  embedConfirmPaymentRouteSource,
  /const accountScopeId = payment\.stripeConnectedAccountId \|\| studio\.stripeAccountId/,
  "booking embed payment confirmation should use the account scope stored on the payment"
)
assert.match(
  embedConfirmPaymentRouteSource,
  /getStripeRuntime\(payment\.stripeProcessor, accountScopeId\)/,
  "booking embed payment confirmation should select Stripe from the persisted processor"
)
assert.match(
  embedConfirmPaymentRouteSource,
  /getStripeRequestOptions\(runtime\)/,
  "booking embed payment confirmation should omit or include Connect headers through the pinned runtime"
)
assert.match(
  embedConfirmPaymentRouteSource,
  /where: \{ stripePaymentIntentId: paymentIntentId \}/,
  "booking embed payment confirmation should recover from stale payment IDs by looking up the PaymentIntent payment row"
)
assert.match(
  embedConfirmPaymentRouteSource,
  /await (?:db|tx)\.payment\.update\(\{\s+where: \{ id: payment\.id \}/,
  "booking embed payment confirmation should update the recovered payment row, not a stale submitted paymentId"
)

const mobileScheduleBookRouteSource = fs.readFileSync("src/app/api/mobile/schedule/book/route.ts", "utf8")
assert.match(
  mobileScheduleBookRouteSource,
  /resolveStripePaymentRoute\(studio, \{\s+locationId: classSession\.locationId,\s+currency: studio\.stripeCurrency,\s+\}\)/,
  "mobile class bookings should resolve a processor route by selected class location"
)
assert.match(
  mobileScheduleBookRouteSource,
  /connectedAccountId: runtime\.connectedAccountId/,
  "mobile payment sheet responses should return the runtime's optional connected account"
)
assert.match(
  mobileScheduleBookRouteSource,
  /stripeConnectedAccountId: selection\.paymentAccountId,\s+stripeProcessor: selection\.stripeProcessor/,
  "mobile class booking payments should persist both account scope and processor"
)

const mobileConfirmPaymentRouteSource = fs.readFileSync("src/app/api/mobile/schedule/confirm-payment/route.ts", "utf8")
assert.match(
  mobileConfirmPaymentRouteSource,
  /const (?:stripeAccountScopeId|accountScopeId) =\s*payment\.stripeConnectedAccountId \|\| studio\.stripeAccountId/,
  "mobile payment confirmation should use the account scope stored on the payment"
)
assert.match(
  mobileConfirmPaymentRouteSource,
  /getStripeRuntime\(stripeProcessor, accountScopeId\)/,
  "mobile payment confirmation should select Stripe from the persisted processor"
)
assert.match(
  mobileConfirmPaymentRouteSource,
  /getStripeRequestOptions\(runtime\)/,
  "mobile payment confirmation should derive request headers from the pinned runtime"
)
assert.match(
  mobileConfirmPaymentRouteSource,
  /stripePaymentIntentId: paymentIntentId,/,
  "mobile payment confirmation should recover from stale payment IDs by looking up the PaymentIntent payment row"
)

for (const scheduleRoutePath of [
  "src/app/api/studio/schedule/[classId]/route.ts",
  "src/app/api/teacher/schedule/[classId]/route.ts",
]) {
  const scheduleRouteSource = fs.readFileSync(scheduleRoutePath, "utf8")
  assert.match(
    scheduleRouteSource,
    /resolveStaffClassPaymentRoute\(studio, \{[\s\S]*locationId: classSession\.location(?:Id|\.id)/,
    `${scheduleRoutePath} should use provider-aware staff payment routing for its preview currency`
  )
}

const staffClassPaymentRoutingSource = fs.readFileSync(
  "src/lib/staff-class-payment-routing.ts",
  "utf8"
)
assert.match(
  staffClassPaymentRoutingSource,
  /resolveStripeCurrencyFromStudio\(studio, \{[\s\S]*locationId: input\.locationId,[\s\S]*currency: studio\.stripeCurrency/,
  "provider-aware staff previews should retain Stripe's restricted-location currency behavior"
)
assert.doesNotMatch(
  staffClassPaymentRoutingSource,
  /resolveStripeAccountFromStudio\(/,
  "staff previews should not discard restricted Stripe location currencies"
)

console.log("Multi-Stripe routing logic passed")
