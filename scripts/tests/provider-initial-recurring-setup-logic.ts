import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { providerInitialRecurringSetupPlaceholderMatches } from "../../src/lib/payments/provider-initial-recurring-setup"

const baseAgreement = {
  version: 1,
  billingMode: "CURRENT_SCHEDULED",
  status: "PAUSED",
  providerAccountId: "account_1",
  providerCustomerId: "customer_1",
  providerPaymentMethodId: null,
  storedPaymentMandateId: null,
  externalSubscriptionId: null,
  metadata: {
    version: 1,
    source: "provider_initial_recurring_setup_pending",
    initialPaymentId: "payment_1",
    planKind: "MEMBERSHIP",
    settlementPlanHash: "hash_1",
    noChargeAuthority: true,
  },
}

const matches = (agreement: typeof baseAgreement) =>
  providerInitialRecurringSetupPlaceholderMatches({
    agreement,
    providerAccountId: "account_1",
    providerCustomerId: "customer_1",
    initialPaymentId: "payment_1",
    planKind: "MEMBERSHIP",
    settlementPlanHash: "hash_1",
  })

assert.equal(matches(baseAgreement), true)
for (const unsafe of [
  { status: "ACTIVE" },
  { providerAccountId: "account_2" },
  { providerCustomerId: "customer_2" },
  { providerPaymentMethodId: "method_1" },
  { storedPaymentMandateId: "mandate_1" },
  { externalSubscriptionId: "subscription_1" },
  { metadata: { ...baseAgreement.metadata, noChargeAuthority: false } },
  { metadata: { ...baseAgreement.metadata, initialPaymentId: "payment_2" } },
]) {
  assert.equal(
    matches({ ...baseAgreement, ...unsafe } as typeof baseAgreement),
    false,
    `a chargeable or mismatched bridge must fail closed: ${JSON.stringify(unsafe)}`
  )
}

const root = process.cwd()
const bookingRoute = readFileSync(
  join(root, "src/app/api/booking/[subdomain]/create-payment-intent/route.ts"),
  "utf8"
)
const creditRoute = readFileSync(
  join(
    root,
    "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts"
  ),
  "utf8"
)
const bookingFinalizer = readFileSync(
  join(root, "src/lib/payments/provider-booking-finalization.ts"),
  "utf8"
)
const creditFinalizer = readFileSync(
  join(root, "src/lib/payments/provider-credit-purchase.ts"),
  "utf8"
)
const accountPage = readFileSync(
  join(root, "src/app/(booking)/[subdomain]/account/page.tsx"),
  "utf8"
)
const bookingPage = readFileSync(
  join(root, "src/app/(booking)/[subdomain]/book/page.tsx"),
  "utf8"
)
const embedPage = readFileSync(
  join(root, "src/app/(booking)/[subdomain]/embed/page.tsx"),
  "utf8"
)
const checkoutPanel = readFileSync(
  join(root, "src/components/booking/booking-checkout-panel.tsx"),
  "utf8"
)

for (const route of [bookingRoute, creditRoute]) {
  assert.match(route, /requiresPostPaymentSetup/)
  assert.match(route, /checkoutCanSavePaymentMethod/)
  assert.match(route, /recurringAcquisition/)
}
assert.match(creditRoute, /recurring_setup", "required"/)
assert.match(bookingFinalizer, /markProviderInitialRecurringSetupRequired/)
assert.match(creditFinalizer, /markProviderInitialRecurringSetupRequired/)
assert.match(accountPage, /recurring_setup/)
assert.match(accountPage, /automatic renewal remains off/)
for (const page of [bookingPage, embedPage]) {
  assert.match(
    page,
    /purchaseAttemptId:[\s\S]{0,1800}checkoutPresentation: "EMBEDDED_WEB",[\s\S]{0,500}recurringConsent:[\s\S]{0,300}accepted: true/,
    "the recurring checkout action must send the authorisation displayed by the client"
  )
  assert.doesNotMatch(
    page,
    /checkoutIntent === "booking" &&\s*\(bookingType === "recurring"/,
    "credit-only renewable products must not bypass the consent gate"
  )
}
assert.doesNotMatch(
  checkoutPanel,
  /const recurringConsentRequired\s*=\s*!creditsOnly/,
  "the shared checkout panel must display recurring consent for credit-only renewable products"
)
assert.match(checkoutPanel, /Future payments are included/)
assert.match(checkoutPanel, /By continuing, you confirm:/)
assert.doesNotMatch(checkoutPanel, /recurringConsentAccepted/)

console.log(
  "two-stage initial recurring setup remains non-chargeable until exact authority is verified"
)
