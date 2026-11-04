import assert from "node:assert/strict"
import { buildStudioBusinesses, businessFileSlug, vatCountryForCurrency } from "../../src/lib/accountancy/businesses"
import {
  type AccountantExportPayment,
  accountantReportForBusiness,
  buildAccountantExport,
  buildAccountantExportCsv,
} from "../../src/lib/reporting/accountant-export"

// Dual statements (Reformed, 4 Nov 2026): Tommy trades as two businesses, a sole trader in
// Enniskillen (pounds, UK VAT) and a limited company in Donegal Town (euro, Irish VAT). Each
// needs its own statement with only its own sales, under the name his accountant knows.

const at = (iso: string) => new Date(iso)
const account = (overrides: Partial<Parameters<typeof buildStudioBusinesses>[0]["accounts"][number]>) => ({
  currency: "eur",
  label: "Account",
  businessName: null,
  isDefault: false,
  disabledAt: null,
  status: "ACTIVE",
  createdAt: at("2026-08-13T10:00:00Z"),
  locationId: null,
  ...overrides,
})

// --- Reformed's real shape: launch accounts (now restricted) + studio-owned accounts -------------
const reformed = buildStudioBusinesses({
  studioName: "Reformed Pilates",
  locations: [
    { id: "loc_enn", name: "Enniskillen" },
    { id: "loc_don", name: "Donegal Town" },
  ],
  accounts: [
    account({ currency: "gbp", label: "Reformed - Enniskillen GBP", status: "RESTRICTED", disabledAt: at("2026-07-12T00:00:00Z"), createdAt: at("2026-06-20T00:00:00Z"), locationId: "loc_enn" }),
    account({ currency: "eur", label: "Reformed - Donegal Town EUR", status: "RESTRICTED", disabledAt: at("2026-07-12T00:00:00Z"), createdAt: at("2026-06-20T00:00:00Z"), locationId: "loc_don" }),
    account({ currency: "gbp", label: "Reformed Pilates - Enniskillen", locationId: "loc_enn", isDefault: true }),
    account({ currency: "EUR", label: "Shapecrest - Donegal Town", locationId: "loc_don" }),
  ],
})
assert.deepEqual(
  reformed.map((business) => [business.key, business.name, business.vatCountry, business.locationNames]),
  [
    ["gbp", "Reformed Pilates - Enniskillen", "UK", ["Enniskillen"]],
    ["eur", "Shapecrest - Donegal Town", "IE", ["Donegal Town"]],
  ],
  "one business per currency, named after the live account, sterling first"
)

// The business name Stripe holds wins over the account label.
assert.equal(
  buildStudioBusinesses({ studioName: "S", locations: [], accounts: [account({ label: "Main", businessName: "Shapecrest Ltd" })] })[0].name,
  "Shapecrest Ltd"
)
// No account: named after the studio and the currency, so an old system's sales still get a statement.
assert.deepEqual(
  buildStudioBusinesses({ studioName: "Riverflow", locations: [], accounts: [], extraCurrencies: ["eur"] }).map((b) => b.name),
  ["Riverflow (euro)"]
)
// An account with only whitespace for a label falls back to its locations.
assert.equal(
  buildStudioBusinesses({ studioName: "S", locations: [{ id: "l1", name: "Sligo" }], accounts: [account({ label: "  ", locationId: "l1" })] })[0].name,
  "S - Sligo"
)
assert.equal(vatCountryForCurrency("GBP"), "UK")
assert.equal(vatCountryForCurrency("usd"), null)
assert.equal(businessFileSlug("Shapecrest - Donegal Town"), "shapecrest-donegal-town")

// --- Each statement holds only its own business's money ---------------------------------------------
let seq = 0
function payment(overrides: Partial<AccountantExportPayment>): AccountantExportPayment {
  seq += 1
  return {
    id: `pay_${seq}`,
    amount: 1700,
    amountMinor: 1700,
    currency: "eur",
    status: "SUCCEEDED",
    collectionMethod: "ONLINE",
    stripeProcessor: "PRIMARY",
    stripeConnectedAccountId: null,
    description: "Single Class",
    settledAt: at("2026-10-10T10:00:00Z"),
    createdAt: at("2026-10-10T09:59:00Z"),
    refundedAmount: null,
    refundedAt: null,
    reference: `pi_${seq}`,
    providerAccount: null,
    refunds: [],
    ...overrides,
  }
}
const both = buildAccountantExport({
  month: "2026-10",
  timeZone: "Europe/London",
  vatRates: { gbp: 20, eur: 13.5 },
  payments: [
    payment({ currency: "gbp", amountMinor: 1600, amount: 1600 }),
    payment({ currency: "gbp", amountMinor: 1200, amount: 1200 }),
    payment({ currency: "eur", amountMinor: 1700, amount: 1700 }),
  ],
})
const enniskillen = accountantReportForBusiness(both, reformed[0])
const donegal = accountantReportForBusiness(both, reformed[1])
assert.deepEqual(enniskillen.currencies.map((c) => [c.currency, c.netMinor, c.vat?.ratePercent]), [["gbp", 2800, 20]])
assert.deepEqual(donegal.currencies.map((c) => [c.currency, c.netMinor, c.vat?.ratePercent]), [["eur", 1700, 13.5]])
assert.equal(enniskillen.events.length + donegal.events.length, both.events.length, "nothing lost or doubled between the two")
assert.ok(enniskillen.events.every((event) => event.currency === "gbp"))
const csv = buildAccountantExportCsv(donegal, "Shapecrest - Donegal Town (Reformed Pilates)")
assert.ok(!csv.includes("GBP"), "the euro business's CSV never shows sterling")
assert.ok(csv.includes("Shapecrest - Donegal Town (Reformed Pilates)"))

console.log("accountancy businesses: ok")
