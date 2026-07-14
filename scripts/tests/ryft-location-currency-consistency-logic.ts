import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { resolveProviderDefaultCurrency } from "../../src/lib/provider-default-currency"
import { selectRyftPaymentAccount } from "../../src/lib/ryft-payment-routing"

const globalGbp = {
  id: "global-gbp",
  provider: "RYFT" as const,
  providerAccountId: "ac_global_gbp",
  locationId: null,
  currency: "gbp",
  isDefault: true,
  status: "ACTIVE" as const,
  chargesEnabled: true,
  payoutsEnabled: true,
  detailsSubmitted: true,
  onboardingComplete: true,
  disabledAt: null,
}
const dublinEur = {
  ...globalGbp,
  id: "dublin-eur",
  providerAccountId: "ac_dublin_eur",
  locationId: "dublin",
  currency: "eur",
  isDefault: false,
}

assert.equal(
  selectRyftPaymentAccount([globalGbp, dublinEur], {
    locationId: "unassigned-dublin",
  })?.currency,
  "gbp",
  "a location name or geography cannot invent EUR when the exact route is the global GBP default"
)
assert.equal(
  selectRyftPaymentAccount([globalGbp, dublinEur], { locationId: "dublin" })?.currency,
  "eur",
  "an explicitly assigned ready location must use its exact Ryft currency"
)
assert.equal(
  selectRyftPaymentAccount(
    [globalGbp, { ...dublinEur, payoutsEnabled: false }],
    { locationId: "dublin" }
  ),
  null,
  "an assigned but unready location must fail closed instead of falling back to another currency"
)
assert.equal(
  selectRyftPaymentAccount(
    [{ ...globalGbp, detailsSubmitted: false }, dublinEur],
    { locationId: "unassigned-dublin" }
  ),
  null,
  "runtime routing must enforce the same submitted-details gate as Ryft activation"
)
assert.equal(
  resolveProviderDefaultCurrency({
    paymentProvider: "RYFT",
    country: "GB",
    stripeCurrency: "usd",
    paymentAccounts: [
      {
        currency: "gbp",
        locationId: null,
        isDefault: true,
        status: "ACTIVE",
        chargesEnabled: true,
        payoutsEnabled: true,
        onboardingComplete: true,
        disabledAt: null,
      },
      {
        currency: "eur",
        locationId: null,
        isDefault: true,
        status: "ACTIVE",
        chargesEnabled: true,
        payoutsEnabled: true,
        onboardingComplete: true,
        disabledAt: null,
      },
    ],
  }),
  "gbp",
  "ambiguous defaults must not make a non-default or legacy currency authoritative"
)

const root = process.cwd()
const read = (relativePath: string) => readFileSync(join(root, relativePath), "utf8")
const publicData = read("src/app/api/booking/[subdomain]/data/route.ts")
assert.match(publicData, /selectRyftPaymentAccount\(studio\.paymentAccounts, \{\s*locationId: location\.id/)
assert.match(publicData, /currency: account\?\.currency\.toLowerCase\(\) \|\| null/)
assert.match(publicData, /paymentsEnabled: Boolean\(account\)/)

for (const surface of [
  "src/app/(booking)/[subdomain]/book/page.tsx",
  "src/app/(booking)/[subdomain]/embed/page.tsx",
]) {
  const source = read(surface)
  assert.match(source, /selectedPaymentsEnabled/)
  assert.match(source, /currency: selectedDisplayCurrency/)
  assert.doesNotMatch(
    source,
    /!isCreditCheckout && \(!paymentsEnabled/,
    `${surface} must not turn an unavailable paid route into a free-booking path`
  )
}

for (const route of [
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts",
  "src/app/api/booking/[subdomain]/create-subscription-intent/route.ts",
  "src/app/api/booking/[subdomain]/store/checkout/route.ts",
]) {
  const source = read(route)
  assert.match(source, /rawExpectedCurrency/)
  assert.match(source, /expectedCurrency \? \{ currency: expectedCurrency \} : \{\}/)
}

for (const surface of [
  "src/app/(dashboard)/studio/booking-flow/page.tsx",
  "src/app/(dashboard)/studio/classes/new/page.tsx",
  "src/app/(dashboard)/studio/classes/[classTypeId]/page.tsx",
]) {
  const source = read(surface)
  assert.match(source, /locationRoutes/)
  assert.match(source, /usesRyftRoutes/)
}

console.log("Ryft location/currency consistency checks passed")
