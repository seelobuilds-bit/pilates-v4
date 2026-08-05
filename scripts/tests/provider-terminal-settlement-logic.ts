import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  classifySucceededProviderCheckoutSettlement,
  classifySucceededSavedMethodSettlement,
  classifyUnsuccessfulSavedMethodSettlement,
} from "../../src/lib/payments/provider-checkout-fulfillment"
import { resolveSucceededVaultRenewalLifecycle } from "../../src/lib/payments/provider-vault-recurring-billing-service"
import {
  buildProviderPackRenewalPlan,
  hashProviderPackRenewalPlan,
} from "../../src/lib/payments/provider-pack-renewal-plan"

const membership = {
  id: "operation_membership",
  type: "CHARGE_SAVED_METHOD",
  status: "SUCCEEDED",
  paymentId: "payment_membership",
  providerBillingAgreementId: "agreement_membership",
  requestMetadata: { purpose: "CURRENT_SCHEDULED_RENEWAL" },
  providerBillingAgreement: {
    id: "agreement_membership",
    billingMode: "CURRENT_SCHEDULED",
    clientBookingPlanId: "membership_plan",
    vaultSubscriberId: null,
    vaultBundleSubscriptionId: null,
  },
  membershipBillingAttempt: {
    paymentId: "payment_membership",
    paymentOperationId: "operation_membership",
    providerBillingAgreementId: "agreement_membership",
    clientBookingPlanId: "membership_plan",
  },
}

const genericCheckoutMetadata = {
  version: 1,
  purpose: "BOOKING",
  clientReturnUrl: "https://booking.current.test/complete",
  clientCancelUrl: null,
  locationId: "location_1",
}
assert.equal(
  classifySucceededProviderCheckoutSettlement({
    type: "CREATE_PAYMENT",
    status: "SUCCEEDED",
    requestMetadata: genericCheckoutMetadata,
  }),
  "BOOKING"
)
assert.equal(
  classifySucceededProviderCheckoutSettlement({
    type: "CREATE_PAYMENT",
    status: "SUCCEEDED",
    requestMetadata: { purpose: "BOOKING" },
  }),
  "UNCLASSIFIED",
  "malformed checkout metadata must retain the settlement retry marker"
)
assert.equal(
  classifySucceededProviderCheckoutSettlement({
    type: "CREATE_PAYMENT",
    status: "SUCCEEDED",
    requestMetadata: {
      ...genericCheckoutMetadata,
      purpose: "UNKNOWN_PURPOSE",
    },
  }),
  "UNCLASSIFIED",
  "an unknown checkout purpose must fail closed"
)
assert.equal(
  classifySucceededProviderCheckoutSettlement({
    type: "CHARGE_SAVED_METHOD",
    status: "SUCCEEDED",
    requestMetadata: genericCheckoutMetadata,
  }),
  "UNCLASSIFIED",
  "a purpose/type mismatch must not clear local settlement recovery"
)
assert.equal(
  classifySucceededProviderCheckoutSettlement({
    type: "CREATE_PAYMENT",
    status: "SUCCEEDED",
    requestMetadata: {
      ...genericCheckoutMetadata,
      purpose: "MEMBERSHIP_PAYMENT_METHOD_UPDATE",
    },
  }),
  "DEDICATED_FINALIZER_REQUIRED",
  "payment-method replacement requires its dedicated authority finalizer"
)

assert.equal(
  classifySucceededSavedMethodSettlement(membership),
  "MEMBERSHIP_RENEWAL"
)

const packPlan = buildProviderPackRenewalPlan({
  studioId: "studio_1",
  clientId: "client_1",
  planId: "pack_plan",
  providerBillingAgreementId: "agreement_pack",
  locationId: "location_1",
  cycleAnchor: "2026-08-01T00:00:00.000Z",
  amountMinor: 5000,
  currency: "eur",
  credits: 5,
  expiresAfterDays: 90,
})
const pack = {
  ...membership,
  id: "operation_pack",
  paymentId: "payment_pack",
  providerBillingAgreementId: "agreement_pack",
  requestMetadata: {
    version: 1,
    purpose: "CURRENT_SCHEDULED_RENEWAL",
    context: {
      version: 1,
      purpose: "PROVIDER_PACK_RENEWAL",
      plan: packPlan,
      planHash: hashProviderPackRenewalPlan(packPlan),
    },
  },
  providerBillingAgreement: {
    id: "agreement_pack",
    billingMode: "CURRENT_SCHEDULED",
    clientBookingPlanId: "pack_plan",
    vaultSubscriberId: null,
    vaultBundleSubscriptionId: null,
  },
  membershipBillingAttempt: null,
}
assert.equal(classifySucceededSavedMethodSettlement(pack), "PACK_RENEWAL")
for (const status of [
  "TERMINAL_FAILED",
  "CANCELED",
  "REQUIRES_ACTION",
] as const) {
  assert.equal(
    classifyUnsuccessfulSavedMethodSettlement({ ...pack, status }),
    "PACK_RENEWAL",
    `${status} pack operations need exact local-only lifecycle settlement`
  )
}
assert.equal(
  classifySucceededSavedMethodSettlement({
    ...pack,
    requestMetadata: {
      ...pack.requestMetadata,
      context: {
        ...pack.requestMetadata.context,
        planHash: "0".repeat(64),
      },
    },
  }),
  "UNCLASSIFIED",
  "a pack operation with changed settlement metadata must fail closed"
)
assert.equal(
  classifySucceededSavedMethodSettlement({
    ...pack,
    membershipBillingAttempt: membership.membershipBillingAttempt,
  }),
  "UNCLASSIFIED",
  "a pack renewal cannot also carry a membership billing attempt"
)
assert.equal(
  classifySucceededSavedMethodSettlement({
    ...membership,
    membershipBillingAttempt: {
      ...membership.membershipBillingAttempt,
      paymentOperationId: "another_operation",
    },
  }),
  "UNCLASSIFIED",
  "a membership attempt attached to another operation must fail closed"
)
assert.equal(
  classifySucceededSavedMethodSettlement({
    ...membership,
    providerBillingAgreement: {
      ...membership.providerBillingAgreement,
      vaultSubscriberId: "also_a_vault_parent",
    },
  }),
  "UNCLASSIFIED",
  "an agreement with more than one entitlement parent must fail closed"
)

const vault = {
  ...membership,
  id: "operation_vault",
  paymentId: "payment_vault",
  providerBillingAgreementId: "agreement_vault",
  providerBillingAgreement: {
    id: "agreement_vault",
    billingMode: "CURRENT_SCHEDULED",
    clientBookingPlanId: null,
    vaultSubscriberId: "vault_subscriber",
    vaultBundleSubscriptionId: null,
  },
  membershipBillingAttempt: null,
}
assert.equal(
  classifySucceededSavedMethodSettlement(vault),
  "VAULT_RENEWAL"
)
assert.equal(
  classifySucceededSavedMethodSettlement({
    ...vault,
    providerBillingAgreement: {
      ...vault.providerBillingAgreement,
      billingMode: "PROVIDER_MANAGED",
    },
  }),
  "UNCLASSIFIED",
  "CURRENT must not settle provider-managed subscriptions as local renewals"
)

const store = {
  ...membership,
  id: "operation_store",
  paymentId: "payment_store",
  providerBillingAgreementId: null,
  requestMetadata: { version: 1, purpose: "STORE_ORDER" },
  providerBillingAgreement: null,
  membershipBillingAttempt: null,
}
assert.equal(classifySucceededSavedMethodSettlement(store), "STORE_ORDER")
assert.equal(
  classifySucceededSavedMethodSettlement({
    ...store,
    requestMetadata: {
      version: 1,
      purpose: "MANUAL_CUSTOMER_ACTION",
      clientReturnUrl: "https://thecurrent.app/payments/stored-method",
      clientCancelUrl: null,
      locationId: "location_1",
      storedPaymentMandateId: "mandate_manual",
    },
  }),
  "NO_LOCAL_SETTLEMENT",
  "an exact manual saved-card charge is complete without an entitlement finalizer"
)
assert.equal(
  classifySucceededSavedMethodSettlement({
    ...store,
    requestMetadata: {
      version: 1,
      purpose: "MANUAL_CUSTOMER_ACTION",
      clientReturnUrl: "https://thecurrent.app/payments/stored-method",
      clientCancelUrl: null,
      locationId: "location_1",
    },
  }),
  "UNCLASSIFIED",
  "manual no-op settlement requires the exact saved-method mandate identity"
)
assert.equal(
  classifySucceededSavedMethodSettlement({ ...store, status: "OUTCOME_UNKNOWN" }),
  "UNCLASSIFIED"
)

const exactPauseMetadata = {
  source: "provider_vault_rebilling",
  pauseReason: "PROVIDER_RESULT_OUTCOME_UNKNOWN",
  paymentOperationId: "operation_vault",
}
assert.deepEqual(
  resolveSucceededVaultRenewalLifecycle({
    paymentOperationId: "operation_vault",
    agreementStatus: "PAUSED",
    agreementCancelAtPeriodEnd: false,
    agreementMetadata: exactPauseMetadata,
    subscriberStatus: "paused",
  }),
  {
    agreementStatus: "ACTIVE",
    subscriberStatus: "active",
    cancelAfterPaidPeriod: false,
  },
  "a canonical late success must reactivate the exact ambiguity pause"
)
assert.deepEqual(
  resolveSucceededVaultRenewalLifecycle({
    paymentOperationId: "operation_vault",
    agreementStatus: "PAUSED",
    agreementCancelAtPeriodEnd: true,
    agreementMetadata: exactPauseMetadata,
    subscriberStatus: "cancelled",
  }),
  {
    agreementStatus: "PAUSED",
    subscriberStatus: "cancelled",
    cancelAfterPaidPeriod: true,
  },
  "cancellation during an ambiguous charge must survive its later success"
)
assert.equal(
  resolveSucceededVaultRenewalLifecycle({
    paymentOperationId: "different_operation",
    agreementStatus: "PAUSED",
    agreementCancelAtPeriodEnd: false,
    agreementMetadata: exactPauseMetadata,
    subscriberStatus: "paused",
  }),
  null,
  "an unrelated pause must never be reactivated"
)
assert.equal(
  resolveSucceededVaultRenewalLifecycle({
    paymentOperationId: "operation_vault",
    agreementStatus: "BROKEN",
    agreementCancelAtPeriodEnd: false,
    agreementMetadata: exactPauseMetadata,
    subscriberStatus: "paused",
  }),
  null,
  "account-loss state must not be repaired by payment settlement"
)

const plannedSwitchMetadata = {
  providerTransition: {
    transitionReason: "NEW_PAYMENT_DETAILS_REQUIRED_FOR_PROVIDER_SWITCH",
  },
}
assert.deepEqual(
  resolveSucceededVaultRenewalLifecycle({
    paymentOperationId: "operation_vault",
    agreementStatus: "PAUSED",
    agreementCancelAtPeriodEnd: false,
    agreementMetadata: plannedSwitchMetadata,
    subscriberStatus: "payment_method_required",
  }),
  {
    agreementStatus: "PAUSED",
    subscriberStatus: "payment_method_required",
    cancelAfterPaidPeriod: false,
  },
  "a paid Vault period must settle without reviving billing after a provider switch"
)
assert.deepEqual(
  resolveSucceededVaultRenewalLifecycle({
    paymentOperationId: "operation_vault",
    agreementStatus: "BROKEN",
    agreementCancelAtPeriodEnd: false,
    agreementMetadata: {
      providerTransition: { transitionReason: "PROVIDER_ACCOUNT_LOST" },
    },
    subscriberStatus: "payment_method_required",
  }),
  {
    agreementStatus: "BROKEN",
    subscriberStatus: "payment_method_required",
    cancelAfterPaidPeriod: false,
  },
  "account loss must not discard a successful Vault payment or restore its authority"
)
assert.deepEqual(
  resolveSucceededVaultRenewalLifecycle({
    paymentOperationId: "operation_vault",
    agreementStatus: "PAUSED",
    agreementCancelAtPeriodEnd: true,
    agreementMetadata: plannedSwitchMetadata,
    subscriberStatus: "cancelled",
  }),
  {
    agreementStatus: "PAUSED",
    subscriberStatus: "cancelled",
    cancelAfterPaidPeriod: true,
  },
  "a cancellation after switching providers must survive late paid settlement"
)

const root = process.cwd()
const vaultRenewalSource = readFileSync(
  join(root, "src/lib/payments/provider-vault-recurring-billing-service.ts"),
  "utf8"
)
const vaultSettlementStart = vaultRenewalSource.indexOf(
  "export async function settleSucceededProviderVaultRenewal"
)
const vaultSettlementEnd = vaultRenewalSource.indexOf(
  "async function recordDefinitiveFailure",
  vaultSettlementStart
)
const vaultSettlementSource = vaultRenewalSource.slice(
  vaultSettlementStart,
  vaultSettlementEnd
)
assert.ok(
  vaultSettlementSource.indexOf('FROM "PaymentProviderAccount"') >= 0 &&
    vaultSettlementSource.indexOf('FROM "PaymentProviderAccount"') <
      vaultSettlementSource.indexOf('FROM "Payment"') &&
    vaultSettlementSource.indexOf('FROM "Payment"') <
      vaultSettlementSource.indexOf('FROM "VaultSubscriber"'),
  "Vault paid settlement must serialize with account switching before locking entitlement rows"
)
const fulfillmentSource = readFileSync(
  join(root, "src/lib/payments/provider-checkout-fulfillment.ts"),
  "utf8"
)
assert.match(
  fulfillmentSource,
  /paymentOperation\.findUnique[\s\S]*classifySucceededSavedMethodSettlement/
)
assert.match(
  fulfillmentSource,
  /MEMBERSHIP_RENEWAL[\s\S]*settleSucceededProviderNeutralMembershipRenewalOperation/
)
assert.match(
  fulfillmentSource,
  /PACK_RENEWAL[\s\S]*settleSucceededProviderNeutralPackRenewalOperation/
)
assert.match(
  fulfillmentSource,
  /VAULT_RENEWAL[\s\S]*settleSucceededProviderVaultRenewal/
)
assert.match(
  fulfillmentSource,
  /STORE_ORDER[\s\S]*fulfillSucceededProviderCheckout\(persisted\)/
)
assert.match(
  fulfillmentSource,
  /SAVED_METHOD_SETTLEMENT_IDENTITY_UNCLASSIFIED/
)

const membershipSource = readFileSync(
  join(root, "src/lib/payments/provider-recurring-billing-service.ts"),
  "utf8"
)
const delayedMembershipSettlement = membershipSource.slice(
  membershipSource.indexOf(
    "export async function settleSucceededProviderNeutralMembershipRenewalOperation"
  ),
  membershipSource.indexOf(
    "async function claimProviderNeutralMembershipBillingAttempt"
  )
)
assert.match(
  delayedMembershipSettlement,
  /attempt\.status !== "PROCESSING"[\s\S]*completeProviderMembershipEntitlement/,
  "a reconciled membership success must accept its exact processing attempt"
)
assert.match(
  membershipSource,
  /status: "manual_review"[\s\S]*autoRenew: false[\s\S]*nextChargeAt: null/,
  "an unknown membership result must prevent a second automatic charge"
)

console.log("provider terminal settlement dispatch logic passed")
