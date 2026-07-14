import assert from "node:assert/strict"
import { selectRyftPaymentAccount } from "../../src/lib/ryft-payment-routing"

const base = {
  provider: "RYFT" as const,
  country: "GB",
  businessName: null,
  detailsSubmitted: true,
  payoutsEnabled: true,
  onboardingComplete: true,
  capabilities: null,
  metadata: null,
  disabledAt: null,
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
  studioId: "studio",
}

const accounts = [
  {
    ...base,
    id: "default-gbp",
    providerAccountId: "ac_11111111-1111-1111-1111-111111111111",
    label: "GBP",
    currency: "gbp",
    locationId: null,
    isDefault: true,
    status: "ACTIVE" as const,
    chargesEnabled: true,
  },
  {
    ...base,
    id: "irish-eur",
    providerAccountId: "ac_22222222-2222-2222-2222-222222222222",
    label: "EUR",
    currency: "eur",
    country: "IE",
    locationId: "irish-location",
    isDefault: false,
    status: "ACTIVE" as const,
    chargesEnabled: true,
  },
  {
    ...base,
    id: "disabled",
    providerAccountId: "ac_33333333-3333-3333-3333-333333333333",
    label: "Disabled",
    currency: "eur",
    locationId: "disabled-location",
    isDefault: false,
    status: "RESTRICTED" as const,
    chargesEnabled: false,
  },
]

assert.equal(
  selectRyftPaymentAccount(accounts, { locationId: "irish-location", currency: "EUR" })?.id,
  "irish-eur"
)
assert.equal(selectRyftPaymentAccount(accounts, { currency: "GBP" })?.id, "default-gbp")
assert.equal(
  selectRyftPaymentAccount(accounts, { locationId: "disabled-location", currency: "EUR" })?.id,
  undefined,
  "a restricted location assignment must fail closed rather than use another legal account"
)
assert.equal(
  selectRyftPaymentAccount(accounts.map((account) => ({ ...account, chargesEnabled: false })), {
    currency: "GBP",
  }),
  null
)
assert.equal(
  selectRyftPaymentAccount(
    accounts.map((account) => ({ ...account, payoutsEnabled: false })),
    { currency: "GBP" }
  ),
  null,
  "new charges must not route to an account with no valid payout method"
)

console.log("Ryft payment routing logic passed")
