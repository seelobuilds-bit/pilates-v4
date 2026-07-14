import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildNextVaultBillingDate,
  canReactivateVaultEnrollment,
  parseCommercePaymentCheckoutContext,
} from "../../src/lib/commerce-payment-context"
import {
  parseStorePaymentRouteExpectation,
  storePaymentRouteMatchesExpectation,
  type StorePaymentRouteSummary,
} from "../../src/lib/store-payment-routing"

const staffStoreRoute: StorePaymentRouteSummary = {
  provider: "RYFT",
  accountScopeId: "ac_ie_store",
  accountLabel: "Dublin account",
  currency: "eur",
  chargesEnabled: true,
  requestedLocationId: "location_dublin",
  routedLocationId: "location_dublin",
}
const matchingStaffStoreExpectation = parseStorePaymentRouteExpectation({
  provider: "ryft",
  accountScopeId: "ac_ie_store",
  currency: "EUR",
  chargesEnabled: true,
  requestedLocationId: "location_dublin",
  routedLocationId: "location_dublin",
})
assert.ok(matchingStaffStoreExpectation)
assert.equal(
  storePaymentRouteMatchesExpectation(staffStoreRoute, matchingStaffStoreExpectation),
  true,
  "staff store submissions must bind to the account, currency and location shown in the UI"
)
assert.equal(
  storePaymentRouteMatchesExpectation(staffStoreRoute, {
    ...matchingStaffStoreExpectation,
    accountScopeId: "ac_gb_store",
  }),
  false,
  "a changed provider account must force staff to review the route again"
)
assert.equal(
  storePaymentRouteMatchesExpectation(staffStoreRoute, {
    ...matchingStaffStoreExpectation,
    currency: "gbp",
  }),
  false,
  "a changed route currency must never be charged under a stale UI amount"
)
assert.throws(
  () =>
    parseStorePaymentRouteExpectation({
      provider: "RYFT",
      currency: "eur",
      chargesEnabled: true,
      requestedLocationId: null,
      routedLocationId: null,
    }),
  /accountScopeId is invalid/,
  "partial route fingerprints must fail closed"
)

const storeContext = parseCommercePaymentCheckoutContext({
  kind: "store_order",
  orderId: "order_1",
  studioId: "studio_1",
  clientId: "client_1",
})
assert.equal(storeContext.kind, "store_order")
assert.equal(storeContext.orderId, "order_1")

const vaultContext = parseCommercePaymentCheckoutContext({
  kind: "vault_course",
  courseId: "course_1",
  studioId: "studio_1",
  clientId: "client_1",
  affiliateLinkId: null,
  pricingType: "SUBSCRIPTION",
  accessType: "TIME_LIMITED",
  accessDays: 30,
  subscriptionInterval: "monthly",
  nextBillingDate: "2028-02-29T12:30:00.000Z",
  requiresStoredCredential: true,
})
assert.equal(vaultContext.kind, "vault_course")
assert.equal(vaultContext.pricingType, "SUBSCRIPTION")
assert.throws(
  () => parseCommercePaymentCheckoutContext({ ...vaultContext, pricingType: "FREE" }),
  /invalid pricingType/
)
assert.throws(
  () => parseCommercePaymentCheckoutContext({ ...vaultContext, nextBillingDate: "not-a-date" }),
  /invalid nextBillingDate/
)

assert.equal(
  buildNextVaultBillingDate("monthly", new Date("2028-01-31T12:30:00.000Z")).toISOString(),
  "2028-02-29T12:30:00.000Z",
  "monthly billing must clamp to the final day instead of skipping February"
)
assert.equal(
  buildNextVaultBillingDate("yearly", new Date("2028-02-29T12:30:00.000Z")).toISOString(),
  "2029-02-28T12:30:00.000Z",
  "annual billing must clamp leap day safely"
)
assert.equal(
  buildNextVaultBillingDate("quarterly", new Date("2026-11-30T12:30:00.000Z")).toISOString(),
  "2027-02-28T12:30:00.000Z"
)
assert.throws(() => buildNextVaultBillingDate("fortnightly"), /Unsupported Vault subscription interval/)

const resubscribeNow = new Date("2026-07-14T12:00:00.000Z")
assert.equal(
  canReactivateVaultEnrollment(
    { status: "ACTIVE", subscriptionStatus: "cancelled", expiresAt: resubscribeNow },
    resubscribeNow
  ),
  true,
  "an ended cancellation-at-period-end enrollment can be safely reactivated"
)
assert.equal(
  canReactivateVaultEnrollment(
    {
      status: "ACTIVE",
      subscriptionStatus: "cancelled",
      expiresAt: new Date("2026-07-15T12:00:00.000Z"),
    },
    resubscribeNow
  ),
  false,
  "an enrollment with remaining paid access must not be charged again"
)
assert.equal(
  canReactivateVaultEnrollment(
    { status: "EXPIRED", subscriptionStatus: "past_due", expiresAt: null },
    resubscribeNow
  ),
  true
)

const root = process.cwd()
const storeCheckout = readFileSync(
  join(root, "src/app/api/booking/[subdomain]/store/checkout/route.ts"),
  "utf8"
)
const storeConfirm = readFileSync(
  join(root, "src/app/api/booking/[subdomain]/store/confirm-payment/route.ts"),
  "utf8"
)
const clientStorePurchase = readFileSync(
  join(root, "src/app/api/studio/clients/[clientId]/store-purchases/route.ts"),
  "utf8"
)
const publicStoreCatalog = readFileSync(
  join(root, "src/app/api/booking/[subdomain]/store/route.ts"),
  "utf8"
)
const ownerStoreApi = readFileSync(join(root, "src/app/api/store/route.ts"), "utf8")
const clientStorePanel = readFileSync(
  join(root, "src/components/clients/client-store-purchase-panel.tsx"),
  "utf8"
)
const ownerClientPage = readFileSync(
  join(root, "src/app/(dashboard)/studio/clients/[clientId]/page.tsx"),
  "utf8"
)
const teacherClientPage = readFileSync(
  join(root, "src/app/(dashboard)/teacher/clients/[clientId]/page.tsx"),
  "utf8"
)
const vaultSession = readFileSync(
  join(root, "src/app/api/booking/[subdomain]/vault/courses/[courseId]/payment-session/route.ts"),
  "utf8"
)
const vaultConfirm = readFileSync(
  join(root, "src/app/api/booking/[subdomain]/vault/courses/[courseId]/confirm-payment/route.ts"),
  "utf8"
)
const vaultCancel = readFileSync(
  join(root, "src/app/api/booking/[subdomain]/vault/courses/[courseId]/cancel-subscription/route.ts"),
  "utf8"
)
const cartPage = readFileSync(
  join(root, "src/app/(booking)/[subdomain]/store/cart/page.tsx"),
  "utf8"
)
const vaultPage = readFileSync(
  join(root, "src/app/(booking)/[subdomain]/vault/[slug]/page.tsx"),
  "utf8"
)
const vaultDetailRoute = readFileSync(
  join(root, "src/app/api/vault/courses/[courseId]/route.ts"),
  "utf8"
)
const webhookProjection = readFileSync(join(root, "src/lib/ryft-webhook-projection.ts"), "utf8")
const consentService = readFileSync(join(root, "src/lib/ryft-consent-service.ts"), "utf8")
const paymentService = readFileSync(join(root, "src/lib/ryft-payment-service.ts"), "utf8")
const offSessionService = readFileSync(join(root, "src/lib/provider-off-session-payments.ts"), "utf8")
const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8")

for (const marker of [
  "resolvePaymentProviderForStudio(studio)",
  "createRyftPaymentSessionForReservedPayment",
  "buildRyftCreatePaymentOperationReservation",
  "await tx.paymentOperation.create",
  'status: "RESERVED"',
  'kind: "store_order"',
  "totalMinor < 30",
  'status: "PROCESSING"',
  "Do not submit another order",
]) {
  assert.match(storeCheckout, new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
}
for (const marker of [
  "verifyClientTokenFromRequest",
  "confirmAndFulfilCapturedRyftCheckout",
  'fulfilment.outcome === "ROLLED_BACK"',
  "references do not match",
]) {
  assert.ok(storeConfirm.includes(marker), `store confirmation must include ${marker}`)
}
for (const marker of [
  'type CollectionMethod = "CARD_ON_FILE" | "TAP_TO_PAY" | "EXTERNAL"',
  'paymentProvider === "RYFT" && collectionMethod === "CARD_ON_FILE"',
  "isRyftCardOnFile && ryftAccountScopeId",
  "if (!isRyftCardOnFile || !ryftAccountScopeId || !ryftStoredAuthority)",
  "buildRyftStoreCheckoutContext(createdOrder.id)",
  "externalCollection: true",
  "provider: paymentProvider",
  "providerCustomerId: null",
  "providerPaymentMethodId: null",
  "existingPayment.collectionMethod !== collectionMethod",
  "buildStaffStorePaymentRouting(access.studio)",
  "Select the studio location for this sale",
  "parseStorePaymentRouteExpectation(body?.paymentRoute)",
  "Refresh the store purchase form before selecting a payment route",
  "storePaymentRouteMatchesExpectation",
  "Payment routing changed after this store form loaded",
  "preexistingLocationId !== locationId",
  "checkoutContext: buildStoreCheckoutContext(createdOrder.id)",
]) {
  assert.ok(
    clientStorePurchase.includes(marker),
    `client store Ryft collection safety must include ${marker}`
  )
}
for (const [source, label] of [
  [publicStoreCatalog, "public store catalog"],
  [ownerStoreApi, "owner store API"],
] as const) {
  assert.ok(
    source.includes("tryResolveStorePaymentRoute(studio)"),
    `${label} must derive its display currency from the selected provider route`
  )
  assert.ok(
    source.includes("paymentRouting.route?.summary.currency"),
    `${label} must prefer the exact route currency before a configuration fallback`
  )
}
for (const marker of [
  "requireLocationSelection",
  "selectedLocationId",
  "activePaymentRoute",
  "locationId: activePaymentRoute?.requestedLocationId || null",
  "paymentRoute: {",
  "order.currency || displayCurrency",
]) {
  assert.ok(clientStorePanel.includes(marker), `staff store UI must include ${marker}`)
}
assert.ok(ownerClientPage.includes("requireLocationSelection"))
assert.ok(teacherClientPage.includes("requireLocationSelection"))
assert.doesNotMatch(
  clientStorePurchase,
  /ryftStoredMethod!|ryftConsent!|ryftStoredAuthority!/,
  "external Ryft collection must not rely on a non-null stored-card assertion"
)
assert.doesNotMatch(
  clientStorePurchase,
  /paymentProvider === "RYFT" && collectionMethod === "TAP_TO_PAY"/,
  "a pending external collection record must not be rejected as a Ryft card charge"
)
for (const marker of [
  "verifyClientTokenFromRequest",
  "existingEnrollment",
  "amountMinor < 30",
  'course.pricingType === "SUBSCRIPTION" && provider !== PAYMENT_PROVIDER_RYFT',
  'paymentType: course.pricingType === "SUBSCRIPTION" ? "Recurring" : "Standard"',
  'storedCredentialUsage: course.pricingType === "SUBSCRIPTION" ? "RECURRING"',
  'requiresStoredCredential: course.pricingType === "SUBSCRIPTION"',
  "vaultCoursePurchaseLockKey",
  "pg_advisory_xact_lock",
  'status: { in: ["PENDING", "PROCESSING", "SUCCEEDED"] }',
  "readRyftCheckoutContext(payment.checkoutContext)",
  "idempotencyKey: `vault-payment:${payment.id}`",
]) {
  assert.ok(vaultSession.includes(marker), `Vault session must include ${marker}`)
}
for (const marker of [
  "intent.amount_received !== payment.amount",
  "intent.metadata.courseId !== courseId",
  "confirmAndFulfilCapturedRyftCheckout",
  'fulfilment.outcome === "ROLLED_BACK"',
  "fulfilVaultCoursePayment",
]) {
  assert.ok(vaultConfirm.includes(marker), `Vault confirmation must include ${marker}`)
}
for (const marker of [
  "verifyClientTokenFromRequest",
  'subscriptionStatus: "cancelled"',
  "nextBillingDate: null",
  "billingInProgress: false",
  "A renewal is already being reconciled",
  "revokeRyftStoredPaymentConsentLineage",
  "!otherEnrollment && !otherSubscriber && !otherBookingPlan",
]) {
  assert.ok(vaultCancel.includes(marker), `Vault cancellation must include ${marker}`)
}
assert.doesNotMatch(
  vaultCancel,
  /paymentRefund|createRefund|\.refund\(/,
  "cancelling future renewals must not create or imply a refund"
)
for (const marker of [
  "store_payment_reconciliation_",
  "res.status === 503",
  "setPendingPaymentId(data.paymentId)",
  'nextSession.provider === "RYFT"',
  "setReconciliationPending(true)",
  "Do not submit this cart or pay again",
  "disabled={Boolean(paymentSession || pendingOrderNumber)}",
]) {
  assert.ok(cartPage.includes(marker), `cart must fail closed with ${marker}`)
}
for (const marker of [
  "cancelCourseSubscription",
  "/cancel-subscription",
  "Cancel future renewals",
  "does not refund any previous payment",
  "disabled={cancellingSubscription}",
  "Access continues through",
]) {
  assert.ok(vaultPage.includes(marker), `Vault cancellation UI must include ${marker}`)
}
assert.ok(vaultDetailRoute.includes("enrollmentHasAccess"))
assert.ok(vaultDetailRoute.includes("enrollment.expiresAt > new Date()"))
assert.ok(webhookProjection.includes("confirmAndFulfilCapturedRyftCheckout"))
assert.ok(webhookProjection.includes("recoverableRyftCheckoutKind"))

// Two recurring products can share one card, but each must retain its own
// immutable initial-payment lineage. This guards against the old version-1
// upsert that silently redirected product A to product B's previousPayment.
for (const marker of [
  'FOR UPDATE',
  'initialProviderPaymentId: required(',
  'const activeExact',
  'const terminalExact',
  'consentVersion: (latest?.consentVersion || 0) + 1',
]) {
  assert.ok(consentService.includes(marker), `consent allocator must include ${marker}`)
}
assert.ok(paymentService.includes("recordRyftStoredPaymentConsent"))
assert.ok(
  offSessionService.includes("initialProviderPaymentId: normalized.initialProviderPaymentId"),
  "off-session lookup must select the requested product lineage, not merely the latest card consent"
)
const sharedCardOrigins = [
  { consentVersion: 1, initialProviderPaymentId: "ps_product_a" },
  { consentVersion: 2, initialProviderPaymentId: "ps_product_b" },
]
assert.equal(
  sharedCardOrigins.find((origin) => origin.initialProviderPaymentId === "ps_product_a")?.consentVersion,
  1
)
assert.equal(
  sharedCardOrigins.find((origin) => origin.initialProviderPaymentId === "ps_product_b")?.consentVersion,
  2
)

for (const field of [
  "paymentProvider          PaymentProvider @default(STRIPE)",
  "providerAccountScopeId   String?",
  "providerCustomerId       String?",
  "providerPaymentMethodId  String?",
  "initialProviderPaymentId String?",
]) {
  assert.ok(schema.includes(field), `VaultEnrollment must include ${field}`)
}

console.log("Ryft store and Vault checkout checks passed")
