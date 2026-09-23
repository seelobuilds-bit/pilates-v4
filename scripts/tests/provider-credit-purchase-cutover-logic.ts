import assert from "node:assert/strict"
import fs from "node:fs"
import {
  buildProviderCreditPurchasePlan,
  hashProviderCreditPurchasePlan,
  parseProviderCreditPurchasePlan,
  providerCreditPurchaseAutoRenews,
} from "../../src/lib/payments/provider-credit-purchase"

const base = {
  purchaseKind: "credits_only",
  purchaseAttemptId: "attempt_1234567890123456",
  purchaseStartedAt: "2026-08-04T12:00:00.000Z",
  studioId: "studio_1",
  clientId: "client_1",
  locationId: "location_1",
  locationName: "Main Studio",
  classTypeId: "class_type_1",
  classTypeName: "Reformer",
  currency: "eur",
  paymentAmountMinor: 4500,
  subtotalAmountMinor: 5000,
  discountAmountMinor: 500,
  bookingType: "pack",
  offerId: "offer_1",
  offerLabel: "Five Class Pack",
  creditsPurchased: 5,
  packExpiresAfterDays: 90,
  promotionRedemptionId: "promotion_redemption_1",
  giftRecipient: null,
} as const

const plan = buildProviderCreditPurchasePlan(base)
assert.equal(plan.kind, "provider_credit_purchase")
assert.equal(plan.version, 1)
assert.equal(providerCreditPurchaseAutoRenews(plan), false)
assert.equal(plan.currency, "eur")
assert.equal(hashProviderCreditPurchasePlan(plan).length, 64)
assert.equal(
  hashProviderCreditPurchasePlan(parseProviderCreditPurchasePlan(JSON.parse(JSON.stringify(plan)))),
  hashProviderCreditPurchasePlan(plan)
)

assert.throws(
  () => parseProviderCreditPurchasePlan({ ...plan, unknown: true }),
  /missing or unknown fields/
)

const renewingPack = buildProviderCreditPurchasePlan({
  ...base,
  autoRenew: true,
  renewalAmountMinor: 5000,
})
assert.equal(renewingPack.version, 2)
assert.equal(providerCreditPurchaseAutoRenews(renewingPack), true)
assert.equal(renewingPack.renewalAmountMinor, 5000)
assert.equal(
  parseProviderCreditPurchasePlan(JSON.parse(JSON.stringify(renewingPack)))
    .autoRenew,
  true
)
assert.throws(
  () =>
    buildProviderCreditPurchasePlan({
      ...base,
      autoRenew: true,
      renewalAmountMinor: 4000,
    }),
  /renewal price cannot be less/
)
assert.throws(
  () =>
    parseProviderCreditPurchasePlan({
      ...renewingPack,
      purchaseKind: "gift_credits",
      promotionRedemptionId: null,
      giftRecipient: {
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.com",
        personalMessage: null,
        claimExpiresAfterDays: null,
      },
    }),
  /Only a customer-owned class pack/
)
assert.throws(
  () => parseProviderCreditPurchasePlan({ ...plan, paymentAmountMinor: 4400 }),
  /totals do not reconcile/
)
assert.throws(
  () =>
    parseProviderCreditPurchasePlan({
      ...renewingPack,
      version: 3,
      bookingType: "recurring",
    }),
  /missing or unknown fields/
)
assert.throws(
  () => parseProviderCreditPurchasePlan({ ...plan, purchaseKind: "gift_credits" }),
  /Gift recipient does not match/
)

const gift = buildProviderCreditPurchasePlan({
  ...base,
  purchaseKind: "gift_credits",
  promotionRedemptionId: null,
  giftRecipient: {
    firstName: "Ada",
    lastName: "Lovelace",
    email: "ada@example.com",
    personalMessage: "Enjoy!",
    claimExpiresAfterDays: null,
  },
})
assert.equal(gift.giftRecipient?.email, "ada@example.com")
assert.throws(
  () =>
    parseProviderCreditPurchasePlan({
      ...gift,
      giftRecipient: { ...gift.giftRecipient, email: "not-an-email" },
    }),
  /email is invalid/
)

const recurringMembership = buildProviderCreditPurchasePlan({
  ...base,
  bookingType: "recurring",
  offerId: "membership-four",
  offerLabel: "Four classes monthly",
  creditsPurchased: 4,
  packExpiresAfterDays: null,
  autoRenew: true,
  renewalAmountMinor: 5000,
  recurringInterval: "month",
  recurringIntervalCount: 1,
  currentIntervalEnd: "2026-09-04T12:00:00.000Z",
})
assert.equal(recurringMembership.version, 3)
assert.equal(recurringMembership.bookingType, "recurring")
assert.equal(providerCreditPurchaseAutoRenews(recurringMembership), true)
assert.equal(recurringMembership.recurringInterval, "month")
assert.throws(
  () =>
    parseProviderCreditPurchasePlan({
      ...recurringMembership,
      currentIntervalEnd: "2026-08-01T12:00:00.000Z",
    }),
  /must end after it starts/
)

const createRoute = fs.readFileSync(
  "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts",
  "utf8"
)
assert.match(createRoute, /genericRouteConfigured/)
assert.match(createRoute, /getProviderCheckoutService\(\)\.start/)
assert.match(createRoute, /bookingSettlementPlan: plan/)
assert.match(createRoute, /bookingSettlementPlanHash: planHash/)
assert.match(createRoute, /checkoutCanSavePaymentMethod === true/)
assert.match(createRoute, /requiresPostPaymentSetup/)
assert.match(createRoute, /recurring_setup", "required"/)
assert.match(createRoute, /createProviderRecurringConsentEvidence/)
assert.match(createRoute, /prepareProviderRecurringCheckoutCustomer/)
assert.match(
  createRoute,
  /renewalAmountMinor: subtotalMinor/,
  "pack renewals must use the normal offer price instead of repeating an initial promotion"
)
assert.doesNotMatch(createRoute, /bookingType === "recurring"[\s\S]{0,500}PROVIDER_RECURRING_AGREEMENT_REQUIRED/)
assert.match(createRoute, /recurringInterval: bookingOffer\.billingInterval/)
assert.match(createRoute, /existingStoredPlan[\s\S]*stablePurchaseStartedAt/)
assert.match(createRoute, /existingStoredPlan\.purchaseStartedAt/)
assert.match(createRoute, /currentIntervalEnd: stableIntervalEnd\.toISOString\(\)/)
assert.ok(
  createRoute.indexOf("const existingAttempts = await db.payment.findMany") <
    createRoute.indexOf("const plan = buildProviderCreditPurchasePlan"),
  "a replay must recover its original timestamp before hashing the expected plan"
)
assert.match(createRoute, /Compatibility tail only/)
assert.match(
  createRoute,
  /locationAccountCurrency[\s\S]*inferLocationCurrency\(location,[\s\S]*presentedCurrency !== currency/,
  "credit checkout must use the location's authoritative displayed currency"
)
assert.doesNotMatch(
  createRoute,
  /providerRouteCandidates\[0\]\?\.currency/,
  "retired or higher-version route ordering must not select the price currency"
)
assert.match(
  createRoute,
  /providerRouteCandidates\.length > 0 &&[\s\S]*!configuredRouteMatchesCurrency &&[\s\S]*!emergencyBackupRequested[\s\S]*PAYMENT_ROUTE_CURRENCY_MISMATCH/,
  "configured provider routing must fail closed when no route matches the product currency"
)
assert.match(
  createRoute,
  /providerRouteMatchesCurrency && !emergencyBackupRequested/,
  "the HQ emergency rail must override provider credit-purchase routes"
)
assert.ok(
  createRoute.indexOf("if (genericRouteConfigured)") <
    createRoute.indexOf("Compatibility tail only"),
  "a configured provider-neutral route must be handled before legacy Stripe fallback"
)

const confirmRoute = fs.readFileSync(
  "src/app/api/booking/[subdomain]/confirm-credit-purchase/route.ts",
  "utf8"
)
assert.match(confirmRoute, /payment:\s*\{\s*studioId: studio\.id,\s*clientId: decoded\.clientId/)
assert.match(confirmRoute, /finalizeGenericCreditCheckout\(operation\.id\)/)
assert.match(
  confirmRoute,
  /payment\.provider[\s\S]*payment\.providerAccountId[\s\S]*payment\.providerTransactionId[\s\S]*PROVIDER_CHECKOUT_CONFIRMATION_REQUIRED/,
  "provider-neutral Stripe compatibility ids must not enter legacy credit confirmation"
)

const completeRoute = fs.readFileSync(
  "src/app/api/payments/checkouts/[checkoutId]/complete/route.ts",
  "utf8"
)
assert.match(completeRoute, /claims\.purpose === "CREDIT_PURCHASE"/)
assert.match(completeRoute, /finalizeGenericCreditCheckout\(checkoutId\)/)

const finalizer = fs.readFileSync(
  "src/lib/payments/provider-credit-purchase.ts",
  "utf8"
)
const creditLedger = fs.readFileSync(
  "src/lib/location-scoped-credits.ts",
  "utf8"
)
assert.match(finalizer, /operationStatus !== "SUCCEEDED"/)
assert.match(finalizer, /payment\.providerTransactionId !== input\.operationProviderResourceId/)
assert.match(finalizer, /refunds\.length > 0/)
assert.match(finalizer, /FOR UPDATE/)
assert.match(finalizer, /ENTITLEMENT_REPLAY_MISMATCH/)
assert.match(finalizer, /verifyAndPersistRecurringAuthority/)
assert.match(finalizer, /createVerifiedProviderBillingAgreement/)
assert.match(finalizer, /source: "provider_neutral_setup"/)
const paidSettlementIndex = finalizer.indexOf(
  "const result = await db.$transaction"
)
const authorityActivationIndex = finalizer.indexOf(
  "recurringAuthority = await verifyAndPersistRecurringAuthority",
  paidSettlementIndex
)
assert.ok(
  paidSettlementIndex >= 0 && authorityActivationIndex > paidSettlementIndex,
  "paid pack credits must settle before optional reusable payment authority"
)
assert.match(
  finalizer,
  /markProviderCreditPlanActivationReview[\s\S]*status: "manual_review"[\s\S]*nextChargeAt: null/,
  "authority loss must stop future refill without rolling back paid credits"
)
assert.match(
  finalizer,
  /lockClientCreditGrantTransition[\s\S]*providerCreditRenewalIdentity[\s\S]*BLOCKED_DUPLICATE_SCOPE/,
  "two concurrent renewable pack purchases must have only one refill owner"
)
assert.match(
  finalizer,
  /metadata\.providerAccountId !== input\.providerAccountId[\s\S]*identity\.renewalAmountMinor/,
  "replay must reject a plan linked to the wrong account or renewal price"
)
assert.match(
  finalizer,
  /path: \["initialPaymentId"\][\s\S]*equals: input\.paymentId/,
  "renewable pack replay identity must use the immutable initial payment"
)
assert.match(
  creditLedger,
  /findAutoRenewPackPlanForCreditBalance[\s\S]*findMany[\s\S]*take: 2[\s\S]*candidates\.length === 1/,
  "zero-credit refill must fail closed when multiple active packs share a credit scope"
)
assert.match(
  creditLedger,
  /usesLocationScopedCredits\(input\.studio\)[\s\S]*locationId: input\.locationId \|\| null/,
  "location-scoped studios must select the unique pack at the booked location"
)
assert.match(
  finalizer,
  /providerCreditRenewalAmountMinor\(plan\)/,
  "the renewable plan must persist its separately signed renewal price"
)

for (const pagePath of [
  "src/app/(booking)/[subdomain]/book/page.tsx",
  "src/app/(booking)/[subdomain]/embed/page.tsx",
]) {
  const page = fs.readFileSync(pagePath, "utf8")
  assert.match(page, /provider_checkout_id/)
  assert.match(page, /body: JSON\.stringify\(\{ checkoutId: providerCheckoutId \}\)/)
  assert.match(page, /\["CREDIT_PURCHASE", "GIFT_CREDIT_PURCHASE"\]/)
  assert.match(page, /if \(data\.checkout\)/)
  assert.match(
    page,
    /Purchase a single credit, class pack, or membership to use later\./,
    "credits-only checkout must advertise supported schedule-free memberships"
  )
  assert.doesNotMatch(page, /enabledModes\.filter\([\s\S]{0,80}mode !== "recurring"/)
}

console.log("provider credit purchase cutover logic passed")
