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
  selectRyftPaymentAccount(
    accounts.filter((account) => account.locationId !== null),
    { currency: "EUR" }
  ),
  null,
  "a no-location request must never route through a location-specific account"
)
assert.equal(
  selectRyftPaymentAccount(accounts, {})?.id,
  "default-gbp",
  "a no-location request should select only the ready global default"
)
assert.equal(
  selectRyftPaymentAccount(
    [
      accounts[0],
      accounts[1],
      { ...accounts[1], id: "irish-gbp", currency: "gbp", providerAccountId: "ac_44444444-4444-4444-4444-444444444444" },
    ],
    { locationId: "irish-location" }
  ),
  null,
  "legacy duplicate ready routes on one location must fail closed rather than depend on creation order"
)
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

const globalEur = {
  ...accounts[0],
  id: "global-eur",
  providerAccountId: "ac_55555555-5555-5555-5555-555555555555",
  label: "Global EUR",
  currency: "eur",
  country: "IE",
  isDefault: false,
}
assert.equal(
  selectRyftPaymentAccount([accounts[0], globalEur], { currency: "EUR" })?.id,
  "global-eur",
  "a unique explicit currency route may supplement the one ready global default"
)
assert.equal(
  selectRyftPaymentAccount(
    [
      { ...accounts[0], isDefault: false },
      globalEur,
    ],
    {}
  ),
  null,
  "ready global accounts without an explicit default must fail closed"
)
assert.equal(
  selectRyftPaymentAccount(
    [accounts[0], { ...globalEur, isDefault: true }],
    {}
  ),
  null,
  "duplicate global defaults must fail closed"
)
assert.equal(
  selectRyftPaymentAccount(
    [
      { ...accounts[0], chargesEnabled: false },
      globalEur,
    ],
    { currency: "EUR" }
  ),
  null,
  "a configured but unready global default must not fall through to another ready account"
)
assert.equal(
  selectRyftPaymentAccount(
    [
      { ...accounts[0], disabledAt: new Date("2026-07-01") },
      globalEur,
    ],
    { currency: "EUR" }
  ),
  null,
  "a disabled global default must not fall through to another ready account"
)
assert.equal(
  selectRyftPaymentAccount(
    [
      accounts[0],
      globalEur,
      {
        ...globalEur,
        id: "global-eur-duplicate",
        providerAccountId: "ac_66666666-6666-6666-6666-666666666666",
      },
    ],
    { currency: "EUR" }
  ),
  null,
  "duplicate non-default global routes for one currency must fail closed"
)

console.log("Ryft payment routing logic passed")
