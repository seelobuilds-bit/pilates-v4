import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  providerNeutralFutureMembershipRenewalIsRunnable,
  type FutureMembershipProviderPlan,
} from "../../src/lib/payments/provider-future-membership-reservation"

const checkedAt = new Date("2026-01-15T12:00:00.000Z")
const currentPeriodStart = new Date("2026-01-01T00:00:00.000Z")
const reservationIntervalStart = new Date("2026-02-01T00:00:00.000Z")
const consentHash = "a".repeat(64)
const offSessionCapabilities = [
  "PAYMENTS",
  "CUSTOMERS",
  "SAVED_PAYMENT_METHODS",
  "OFF_SESSION_PAYMENTS",
  "FULL_REFUNDS",
  "PARTIAL_REFUNDS",
  "WEBHOOKS",
  "PAYMENT_RECONCILIATION",
] as const

type DeepMutable<T> =
  T extends Date
    ? T
    : T extends readonly (infer Entry)[]
    ? DeepMutable<Entry>[]
    : T extends object
      ? { -readonly [Key in keyof T]: DeepMutable<T[Key]> }
      : T

function makePlan(): DeepMutable<FutureMembershipProviderPlan> {
  return {
    id: "plan_1",
    studioId: "studio_1",
    clientId: "client_1",
    kind: "MEMBERSHIP",
    stripeProcessor: "PROVIDER_NEUTRAL",
    stripeSubscriptionId: null,
    stripePaymentMethodId: null,
    stripeConnectedAccountId: null,
    stripeCustomerId: null,
    currency: "eur",
    locationId: "location_dublin",
    currentIntervalStart: currentPeriodStart,
    currentIntervalEnd: reservationIntervalStart,
    nextChargeAt: reservationIntervalStart,
    providerBillingAgreements: [
      {
        id: "agreement_1",
        version: 1,
        studioId: "studio_1",
        clientBookingPlanId: "plan_1",
        vaultSubscriberId: null,
        vaultBundleSubscriptionId: null,
        providerAccountId: "account_1",
        providerCustomerId: "customer_1",
        providerPaymentMethodId: "method_1",
        storedPaymentMandateId: "mandate_1",
        billingMode: "CURRENT_SCHEDULED",
        externalSubscriptionId: null,
        status: "ACTIVE",
        effectiveFrom: currentPeriodStart,
        effectiveUntil: null,
        currentPeriodStart,
        currentPeriodEnd: reservationIntervalStart,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        providerAccount: {
          id: "account_1",
          studioId: "studio_1",
          provider: "STRIPE",
          environment: "LIVE",
          externalMerchantAccountId: "acct_studio_1",
          ownership: "STUDIO_OWNED",
          connectionType: "OAUTH",
          status: "ACTIVE",
          acceptsNewPayments: true,
          defaultCurrency: "eur",
          supportedCurrencies: ["eur"],
          metadata: null,
          disabledAt: null,
          credentialVersions: [
            {
              id: "credential_1",
              providerAccountId: "account_1",
              authScheme: "API_KEY",
              status: "ACTIVE",
              validFrom: currentPeriodStart,
              expiresAt: null,
              revokedAt: null,
            },
          ],
          capabilities: offSessionCapabilities.map((capability) => ({
            capability,
            status: "AVAILABLE" as const,
          })),
          routes: [
            {
              id: "route_1",
              studioId: "studio_1",
              providerAccountId: "account_1",
              locationId: "location_dublin",
              locationScopeKey: "location:location_dublin",
              currency: "eur",
              purpose: "OFF_SESSION",
              environment: "LIVE",
              version: 1,
              status: "ACTIVE",
              requiredCapabilities: [...offSessionCapabilities],
              effectiveFrom: currentPeriodStart,
              effectiveUntil: null,
            },
          ],
        },
        providerCustomer: {
          id: "customer_1",
          providerAccountId: "account_1",
          studioId: "studio_1",
          clientId: "client_1",
          externalCustomerId: "cus_provider_1",
          status: "ACTIVE",
        },
        providerPaymentMethod: {
          id: "method_1",
          providerAccountId: "account_1",
          providerCustomerId: "customer_1",
          studioId: "studio_1",
          clientId: "client_1",
          externalPaymentMethodId: "method_provider_1",
          status: "ACTIVE",
          reusable: true,
          revokedAt: null,
          deletedAt: null,
        },
        storedPaymentMandate: {
          id: "mandate_1",
          providerAccountId: "account_1",
          providerCustomerId: "customer_1",
          providerPaymentMethodId: "method_1",
          studioId: "studio_1",
          clientId: "client_1",
          usage: "RECURRING",
          status: "ACTIVE",
          consentVersion: 1,
          termsTextHash: consentHash,
          consentedAt: new Date("2026-01-01T00:01:00.000Z"),
          expiresAt: null,
          revokedAt: null,
          supersededById: null,
          initialPaymentId: "payment_1",
          initialProviderTransactionId: "provider_payment_1",
          setupPaymentOperationId: null,
          initialPayment: {
            id: "payment_1",
            studioId: "studio_1",
            clientId: "client_1",
            status: "SUCCEEDED",
            provider: "STRIPE",
            providerAccountId: "account_1",
            providerTransactionId: "provider_payment_1",
            providerCustomerRefId: "customer_1",
            providerPaymentMethodRefId: "method_1",
            refunds: [],
            paymentOperations: [
              {
                id: "initial_operation_1",
                studioId: "studio_1",
                providerAccountId: "account_1",
                providerResourceId: "provider_payment_1",
                credentialVersion: { providerAccountId: "account_1" },
              },
            ],
          },
          setupPaymentOperation: null,
        },
      },
    ],
  }
}

function isRunnable(plan = makePlan()) {
  return providerNeutralFutureMembershipRenewalIsRunnable({
    plan,
    reservationIntervalStart,
    checkedAt,
  })
}

assert.equal(
  isRunnable(),
  true,
  "one exact current-scheduled provider authority should allow a future reservation"
)

const replacementSetupPlan = makePlan()
const replacementAgreement = replacementSetupPlan.providerBillingAgreements[0]
const replacementMandate = replacementAgreement.storedPaymentMandate!
replacementAgreement.effectiveFrom = reservationIntervalStart
replacementMandate.initialPaymentId = null
replacementMandate.initialProviderTransactionId = null
replacementMandate.initialPayment = null
replacementMandate.setupPaymentOperationId = "setup_operation_1"
replacementMandate.setupPaymentOperation = {
  id: "setup_operation_1",
  type: "SETUP_PAYMENT_METHOD",
  status: "SUCCEEDED",
  studioId: "studio_1",
  providerAccountId: "account_1",
  providerResourceId: "provider_setup_1",
  credentialVersion: { providerAccountId: "account_1" },
  requestMetadata: {
    purpose: "PLAN_PAYMENT_METHOD_REPLACEMENT",
    studioId: "studio_1",
    clientId: "client_1",
    providerAccountId: "account_1",
    externalCustomerId: "cus_provider_1",
    usage: "RECURRING",
    consentVersion: 1,
    consentTextHash: consentHash,
  },
  responseMetadata: {
    canonicalReadVerified: true,
    provider: "STRIPE",
    accountScopeId: "acct_studio_1",
    providerSetupId: "provider_setup_1",
    providerCustomerId: "cus_provider_1",
    providerPaymentMethodId: "method_provider_1",
    usage: "RECURRING",
    methodStatus: "ACTIVE",
    methodReusable: true,
    consentVersion: 1,
    consentTextHash: consentHash,
  },
}
assert.equal(
  isRunnable(replacementSetupPlan),
  true,
  "an exact setup-only replacement effective at the next period should remain reservable"
)

function assertBlocked(
  label: string,
  mutate: (plan: ReturnType<typeof makePlan>) => void
) {
  const plan = makePlan()
  mutate(plan)
  assert.equal(isRunnable(plan), false, label)
}

assertBlocked("two possible billing authorities must fail closed", (plan) => {
  const second = structuredClone(plan.providerBillingAgreements[0])
  second.id = "agreement_2"
  second.version = 2
  plan.providerBillingAgreements.push(second)
})
assertBlocked("a mismatched plan parent must fail closed", (plan) => {
  plan.providerBillingAgreements[0].clientBookingPlanId = "plan_other"
})
assertBlocked("a mismatched route location must fail closed", (plan) => {
  plan.providerBillingAgreements[0].providerAccount.routes[0].locationId =
    "location_other"
})
assertBlocked("a mismatched route currency must fail closed", (plan) => {
  plan.providerBillingAgreements[0].providerAccount.routes[0].currency = "gbp"
})
assertBlocked("duplicate effective routes must fail closed", (plan) => {
  const duplicate = structuredClone(
    plan.providerBillingAgreements[0].providerAccount.routes[0]
  )
  duplicate.id = "route_2"
  duplicate.version = 2
  plan.providerBillingAgreements[0].providerAccount.routes.push(duplicate)
})
assertBlocked("an inactive provider account must fail closed", (plan) => {
  plan.providerBillingAgreements[0].providerAccount.status = "DISABLED"
})
assertBlocked("ambiguous active credentials must fail closed", (plan) => {
  const duplicate = structuredClone(
    plan.providerBillingAgreements[0].providerAccount.credentialVersions[0]
  )
  duplicate.id = "credential_2"
  plan.providerBillingAgreements[0].providerAccount.credentialVersions.push(
    duplicate
  )
})
assertBlocked("a credential expiring before renewal must fail closed", (plan) => {
  plan.providerBillingAgreements[0].providerAccount.credentialVersions[0].expiresAt =
    new Date("2026-01-31T00:00:00.000Z")
})
assertBlocked("a missing off-session capability must fail closed", (plan) => {
  plan.providerBillingAgreements[0].providerAccount.capabilities =
    plan.providerBillingAgreements[0].providerAccount.capabilities.filter(
      (entry) => entry.capability !== "OFF_SESSION_PAYMENTS"
    )
})
assertBlocked("an inactive customer must fail closed", (plan) => {
  plan.providerBillingAgreements[0].providerCustomer.status = "REVOKED"
})
assertBlocked("an inactive payment method must fail closed", (plan) => {
  plan.providerBillingAgreements[0].providerPaymentMethod!.status = "REVOKED"
})
assertBlocked("an inactive mandate must fail closed", (plan) => {
  plan.providerBillingAgreements[0].storedPaymentMandate!.status = "REVOKED"
})
assertBlocked("a mandate expiring before renewal must fail closed", (plan) => {
  plan.providerBillingAgreements[0].storedPaymentMandate!.expiresAt = new Date(
    "2026-01-31T00:00:00.000Z"
  )
})
assertBlocked("a refunded initial authority payment must fail closed", (plan) => {
  plan.providerBillingAgreements[0].storedPaymentMandate!.initialPayment!.refunds.push(
    { id: "refund_1" }
  )
})
assertBlocked("a mismatched agreement period must fail closed", (plan) => {
  plan.providerBillingAgreements[0].currentPeriodEnd = new Date(
    "2026-01-31T00:00:00.000Z"
  )
})
assertBlocked("a future route activation must fail closed", (plan) => {
  plan.providerBillingAgreements[0].providerAccount.routes[0].effectiveFrom =
    new Date("2026-01-16T00:00:00.000Z")
})
assertBlocked("a route ending before renewal must fail closed", (plan) => {
  plan.providerBillingAgreements[0].providerAccount.routes[0].effectiveUntil =
    new Date("2026-01-31T00:00:00.000Z")
})

const root = path.resolve(__dirname, "../..")
const bookingPlans = fs.readFileSync(
  path.join(root, "src/lib/client-booking-plans.ts"),
  "utf8"
)
assert.match(
  bookingPlans,
  /providerBillingAgreements: \{ none: \{\} \}[\s\S]*stripeProcessor: "PROVIDER_NEUTRAL"[\s\S]*providerBillingAgreements: \{ some: \{\} \}/,
  "candidate and locked queries must admit only exact legacy or provider-neutral shapes"
)
assert.ok(
  bookingPlans.match(/hasRunnableMembershipRenewalDetails\(/g)?.length === 3,
  "the shared eligibility function must be defined once and used by preview and locked create"
)
assert.match(
  bookingPlans,
  /providerBillingAgreements:[\s\S]*select: futureMembershipProviderAuthoritySelect/,
  "future membership reads must include the complete authority graph"
)
assert.match(
  bookingPlans,
  /const hasValidTerms = Boolean\([\s\S]*priceMinor <= internalRebillingSafetyConfig\(\)\.maxAmountMinor[\s\S]*if \(legacyPrimaryStripe\) return true[\s\S]*if \(!providerPaymentInfrastructureEnabled\(\)\) return false[\s\S]*providerNeutralFutureMembershipRenewalIsRunnable/,
  "the provider worker kill switch must block provider-neutral reservations without disabling the preserved legacy Stripe path"
)
assert.match(
  bookingPlans,
  /createFutureMembershipBookingReservations[\s\S]*lockedPlanRouteIdentity[\s\S]*for \(const environment of \["LIVE", "SANDBOX"\] as const\)[\s\S]*pg_advisory_xact_lock[\s\S]*const currentPlan = await tx\.clientBookingPlan\.findFirst/,
  "locked creation must serialize with server-side off-session route changes before its final authority read"
)

console.log("provider future membership reservation logic tests passed")
