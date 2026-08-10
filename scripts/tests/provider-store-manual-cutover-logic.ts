import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildProviderStoreOrderPlan,
  hashProviderStoreOrderPlan,
  parseProviderStoreOrderPlan,
} from "../../src/lib/payments/provider-store-order"
import {
  providerRouteCutoverDecision,
  ProviderRouteCutoverError,
} from "../../src/lib/payments/provider-route-cutover"
import {
  storeOrderFullRefundInventoryAction,
  storeOrderRefundUpdate,
} from "../../src/lib/payments/provider-store-refund"

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

const plan = buildProviderStoreOrderPlan({
  orderId: "order_1",
  orderNumber: "ORD-20260804-ABC123",
  storeId: "store_1",
  studioId: "studio_1",
  clientId: "client_1",
  locationId: "location_1",
  currency: "EUR",
  subtotalMinor: 5000,
  shippingMinor: 500,
  taxMinor: 0,
  discountMinor: 250,
  totalMinor: 5250,
  fulfillmentMethod: "SHIPPING",
  items: [
    {
      studioProductId: "product_1",
      variantId: "variant_1",
      quantity: 2,
      unitPriceMinor: 2500,
      totalPriceMinor: 5000,
    },
  ],
})
assert.equal(plan.currency, "eur")
assert.match(hashProviderStoreOrderPlan(plan), /^[a-f0-9]{64}$/)
assert.deepEqual(
  parseProviderStoreOrderPlan(JSON.parse(JSON.stringify(plan))),
  plan
)
assert.throws(
  () => parseProviderStoreOrderPlan({ ...plan, totalMinor: 5249 }),
  /totals do not reconcile/
)

assert.deepEqual(storeOrderRefundUpdate("REFUNDED"), {
  paymentStatus: "refunded",
  status: "REFUNDED",
})
assert.equal(
  storeOrderRefundUpdate("PARTIALLY_REFUNDED"),
  null,
  "partial refunds keep an order paid so reporting can subtract the exact refunded amount"
)
assert.equal(
  storeOrderFullRefundInventoryAction({
    paymentStatus: "REFUNDED",
    orderPaymentStatus: "pending",
    orderStatus: "PENDING",
  }),
  "RESTORE_RESERVED_STOCK"
)
assert.equal(
  storeOrderFullRefundInventoryAction({
    paymentStatus: "REFUNDED",
    orderPaymentStatus: "paid",
    orderStatus: "PROCESSING",
  }),
  "DO_NOT_RESTORE",
  "paid or potentially fulfilled merchandise must not be restocked automatically"
)
assert.equal(
  storeOrderFullRefundInventoryAction({
    paymentStatus: "PARTIALLY_REFUNDED",
    orderPaymentStatus: "pending",
    orderStatus: "PENDING",
  }),
  null
)
assert.throws(
  () => parseProviderStoreOrderPlan({ ...plan, extra: true }),
  /unknown or invalid fields/
)

assert.deepEqual(
  providerRouteCutoverDecision({
    configuredRoutes: [],
    requiredPurpose: "ON_SESSION",
    preferredCurrency: "usd",
  }),
  { useProviderLayer: false, currency: "usd" }
)
assert.throws(
  () =>
    providerRouteCutoverDecision({
      configuredRoutes: [{ purpose: "OFF_SESSION", currency: "eur" }],
      requiredPurpose: "OFF_SESSION",
      preferredCurrency: "usd",
    }),
  (error) =>
    error instanceof ProviderRouteCutoverError &&
    error.code === "PROVIDER_ROUTE_CURRENCY_MISMATCH",
  "a numeric price must never be reinterpreted in the sole route's currency"
)
assert.throws(
  () =>
    providerRouteCutoverDecision({
      configuredRoutes: [{ purpose: "OFF_SESSION", currency: "eur" }],
      requiredPurpose: "OFF_SESSION",
      preferredCurrency: "jpy",
    }),
  /authoritative JPY price currency/,
  "zero-decimal currencies must fail closed instead of changing minor-unit meaning"
)
assert.deepEqual(
  providerRouteCutoverDecision({
    configuredRoutes: [
      { purpose: "OFF_SESSION", currency: "eur" },
      { purpose: "OFF_SESSION", currency: "gbp" },
    ],
    requiredPurpose: "OFF_SESSION",
    preferredCurrency: "gbp",
  }),
  { useProviderLayer: true, currency: "gbp" },
  "an exact authoritative currency deterministically selects its matching route"
)
assert.deepEqual(
  providerRouteCutoverDecision({
    configuredRoutes: [
      { purpose: "ON_SESSION", currency: "eur" },
      { purpose: "OFF_SESSION", currency: "eur" },
    ],
    requiredPurpose: "ON_SESSION",
    preferredCurrency: "eur",
    emergencyBackupRequested: true,
  }),
  { useProviderLayer: false, currency: "eur" },
  "the HQ emergency rail must override configured routes for new attempts"
)
assert.throws(
  () =>
    providerRouteCutoverDecision({
      configuredRoutes: [
        { purpose: "OFF_SESSION", currency: "eur" },
        { purpose: "OFF_SESSION", currency: "gbp" },
      ],
      requiredPurpose: "OFF_SESSION",
      preferredCurrency: "usd",
    }),
  (error) =>
    error instanceof ProviderRouteCutoverError &&
    error.code === "PROVIDER_ROUTE_CURRENCY_AMBIGUOUS"
)
assert.throws(
  () =>
    providerRouteCutoverDecision({
      configuredRoutes: [{ purpose: "ON_SESSION", currency: "eur" }],
      requiredPurpose: "OFF_SESSION",
      preferredCurrency: "eur",
    }),
  (error) =>
    error instanceof ProviderRouteCutoverError &&
    error.code === "PROVIDER_ROUTE_PURPOSE_MISSING"
)

const publicStoreRoute = read("src/app/api/booking/[subdomain]/store/checkout/route.ts")
assert.match(publicStoreRoute, /paymentLocationScopeKey\(locationId\)/)
assert.match(publicStoreRoute, /STORE_LOCATION_CONTEXT_NOT_ALLOWED/)
assert.match(publicStoreRoute, /const locationId = null/)
assert.doesNotMatch(
  publicStoreRoute,
  /where: \{ id: locationId, studioId: studio\.id/,
  "a public caller must not select a merchant account by submitting any active studio location ID"
)
assert.match(publicStoreRoute, /requiredPurpose: "ON_SESSION"/)
assert.match(
  publicStoreRoute,
  /emergencyBackupRequested: isBackupStripeRequestedForStudio\(studio\)/
)
assert.match(publicStoreRoute, /getProviderCheckoutService\(\)\.start/)
assert.match(publicStoreRoute, /purpose: "STORE_ORDER"/)
assert.match(publicStoreRoute, /providerStoreOrderPlanHash: planHash/)
assert.match(publicStoreRoute, /merchOrder: \{[\s\S]*orderId: providerOrder\.id/)
assert.match(publicStoreRoute, /cancelUnlinkedProviderStoreOrder/)
assert.ok(
  publicStoreRoute.indexOf("if (providerDecision.useProviderLayer)") <
    publicStoreRoute.indexOf("const paymentRoute = resolveStripePaymentRoute"),
  "configured provider routes must be handled before the Stripe compatibility tail"
)

const staffStoreRoute = read("src/app/api/studio/clients/[clientId]/store-purchases/route.ts")
assert.match(staffStoreRoute, /requiredPurpose:[\s\S]*"OFF_SESSION"[\s\S]*"CARD_PRESENT"/)
assert.match(staffStoreRoute, /PROVIDER_CARD_PRESENT_HANDOFF_REQUIRED/)
assert.match(staffStoreRoute, /chargeProviderSavedPaymentMethod/)
assert.match(staffStoreRoute, /purpose: "STORE_ORDER"/)
assert.match(staffStoreRoute, /settleGenericStoreCheckout/)
assert.match(staffStoreRoute, /locations,/)
assert.match(staffStoreRoute, /emergencyBackupRequested:/)

const manualRoute = read("src/app/api/studio/stripe/charge/route.ts")
assert.match(manualRoute, /requiredPurpose: mode === "CARD_ON_FILE" \? "OFF_SESSION" : "CARD_PRESENT"/)
assert.match(manualRoute, /purpose: "MANUAL_CUSTOMER_ACTION"/)
assert.match(manualRoute, /chargeProviderSavedPaymentMethod/)
assert.match(manualRoute, /PROVIDER_CARD_PRESENT_HANDOFF_REQUIRED/)
assert.match(manualRoute, /emergencyBackupRequested:/)

const savedMethodService = read("src/lib/payments/provider-saved-method-charge-service.ts")
assert.match(savedMethodService, /usage: "UNSCHEDULED"/)
assert.match(savedMethodService, /assertStoredPaymentAuthority/)
assert.match(savedMethodService, /storedPaymentAuthority:/)
assert.match(savedMethodService, /chargeSavedPaymentMethod/)
assert.match(savedMethodService, /retrievePayment!/)
assert.match(savedMethodService, /expectedProviderPaymentId: written\.providerPaymentId/)
assert.match(savedMethodService, /PROVIDER_WRITE_OUTCOME_UNKNOWN/)

const reservationService = read("src/lib/payments/payment-operation-service.ts")
assert.match(reservationService, /store: \{ studioId: input\.studioId \}/)
assert.match(reservationService, /clientId: input\.clientId/)
assert.match(reservationService, /merchOrderLink\.locationId !== route\.locationId/)
assert.match(reservationService, /toMinorCurrencyAmount\(merchOrder\.total, currency\) !== amountMinor/)
assert.match(reservationService, /paymentId: null/)
assert.match(reservationService, /Store order was already linked to another payment/)

const storeFinalizer = read("src/lib/payments/provider-store-order.ts")
assert.match(storeFinalizer, /SELECT id FROM "Payment" WHERE id = \$\{payment\.id\} FOR UPDATE/)
assert.match(storeFinalizer, /SELECT id FROM "MerchOrder" WHERE id = \$\{order\.id\} FOR UPDATE/)
assert.match(storeFinalizer, /currentOrder\.paymentStatus === "paid"/)
assert.match(storeFinalizer, /payment\.amountMinor !== operation\.amountMinor/)
assert.match(storeFinalizer, /restoreVariantStock\(tx, stockReservations\(currentOrder\)\)/)
assert.match(storeFinalizer, /currentOrder\.paymentStatus === "failed" && currentOrder\.status === "CANCELLED"/)

const completeRoute = read("src/app/api/payments/checkouts/[checkoutId]/complete/route.ts")
assert.match(completeRoute, /claims\.purpose === "STORE_ORDER"/)
assert.match(completeRoute, /settleGenericStoreCheckout\(checkoutId\)/)

const webhookWorker = read("src/lib/payments/provider-webhook-worker.ts")
assert.match(webhookWorker, /"CHARGE_SAVED_METHOD"/)
assert.match(webhookWorker, /settleTerminalProviderCheckoutDurably/)

const refundService = read("src/lib/payment-refund-service.ts")
assert.match(refundService, /storeOrderRefundUpdate\(aggregate\.paymentStatus\)/)
assert.match(refundService, /finalizeStoreOrderFullRefund\(tx,/)
const refundHook = read("src/lib/payments/provider-store-refund.ts")
assert.doesNotMatch(refundHook, /restoreVariantStock|stockQuantity|increment|decrement/)
assert.match(storeFinalizer, /storeOrderFullRefundInventoryAction/)
assert.match(storeFinalizer, /WHERE "paymentId" = \$\{input\.paymentId\} FOR UPDATE/)
assert.match(storeFinalizer, /action === "RESTORE_RESERVED_STOCK"/)
assert.match(storeFinalizer, /restoreVariantStock\(tx, stockReservations\(order\)\)/)

const cartPage = read("src/app/(booking)/[subdomain]/store/cart/page.tsx")
assert.match(cartPage, /checkoutAttemptId/)
assert.match(cartPage, /data\.checkout\?\.presentation\?\.kind === "HOSTED_REDIRECT"/)
assert.doesNotMatch(cartPage, /storeLocationKey|locationId: selectedLocationId/)
assert.match(cartPage, /data\.code === "STORE_CHECKOUT_NOT_STARTED"/)

const staffStorePanel = read("src/components/clients/client-store-purchase-panel.tsx")
assert.match(staffStorePanel, /locationId: selectedLocationId === "__studio__"/)
assert.match(staffStorePanel, /PROVIDER_STORE_TERMINAL_FAILED/)

const manualPaymentsPage = read("src/app/(dashboard)/studio/payments/page.tsx")
assert.match(manualPaymentsPage, /PROVIDER_MANUAL_CHARGE_TERMINAL_FAILED/)
assert.match(manualPaymentsPage, /fetch\("\/api\/studio\/payment-providers\/accounts"/)
assert.match(manualPaymentsPage, /fetch\("\/api\/studio\/payment-providers\/routes"/)
assert.match(manualPaymentsPage, /route\.environment === providerEnvironment/)
assert.match(
  manualPaymentsPage,
  /The old Stripe-only setup is disabled here/
)
assert.match(
  manualPaymentsPage,
  /!hasProviderPaymentAccount &&/
)
assert.doesNotMatch(manualPaymentsPage, /stripeConnectInstance|ConnectPayments|ConnectPayouts/)
assert.match(manualPaymentsPage, /\/api\/studio\/payment-providers\/charge/)
assert.match(manualPaymentsPage, /locationId: selectedCollectionLocation\?\.id \|\| null/)
assert.match(manualPaymentsPage, /Saved cards cannot be moved between processors/)

const providerRoutesApi = read("src/app/api/studio/payment-providers/routes/route.ts")
assert.match(providerRoutesApi, /runtimeEnvironment: paymentProviderRuntimeEnvironment\(\)/)
assert.doesNotMatch(
  manualPaymentsPage,
  /data\.code === "PROVIDER_MANUAL_CHARGE_OUTCOME_UNKNOWN"[\s\S]{0,120}setManualChargeAttemptId\(""\)/
)

console.log("provider store and manual payment cutover logic passed")
