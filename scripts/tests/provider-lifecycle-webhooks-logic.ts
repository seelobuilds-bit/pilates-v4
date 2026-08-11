import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  providerPaymentMethodLifecycle,
  providerPaymentMethodWebhookInvalidatesAuthority,
  providerSubscriptionOperationConfirmed,
  providerSubscriptionLifecycle,
} from "../../src/lib/payments/provider-lifecycle-webhooks"

assert.deepEqual(providerSubscriptionLifecycle("ACTIVE"), {
  agreementStatus: "ACTIVE",
  bookingPlanStatus: "active",
  vaultStatus: "active",
})
assert.equal(
  providerSubscriptionLifecycle("PAST_DUE").bookingPlanStatus,
  "payment_method_required"
)
assert.equal(
  providerSubscriptionLifecycle("ENDED").agreementStatus,
  "CANCELED"
)
assert.deepEqual(providerPaymentMethodLifecycle("payment_method.detached"), {
  status: "REVOKED",
  invalidatesAuthority: true,
})
assert.equal(providerPaymentMethodLifecycle("expired").status, "EXPIRED")
assert.equal(providerPaymentMethodLifecycle("deleted").status, "DELETED")
assert.equal(providerPaymentMethodLifecycle("active").invalidatesAuthority, false)
assert.throws(
  () => providerPaymentMethodLifecycle("unknown-provider-state"),
  /PAYMENT_METHOD_STATUS_UNSUPPORTED/
)
const deletedMethodEnvelope = {
  _current: {
    version: 1,
    resourceType: "PAYMENT_METHOD",
    resourceId: "method_1",
    normalizedStatus: "deleted",
  },
}
assert.equal(
  providerPaymentMethodWebhookInvalidatesAuthority({
    payload: deletedMethodEnvelope,
    eventType: "payment_method.deleted",
    externalPaymentMethodId: "method_1",
  }),
  true
)
assert.equal(
  providerPaymentMethodWebhookInvalidatesAuthority({
    payload: deletedMethodEnvelope,
    eventType: "payment_method.deleted",
    externalPaymentMethodId: "method_2",
  }),
  false,
  "a tombstone is scoped to one exact account/method identity"
)
assert.equal(
  providerPaymentMethodWebhookInvalidatesAuthority({
    payload: {
      _current: {
        ...deletedMethodEnvelope._current,
        normalizedStatus: "active",
      },
    },
    eventType: "payment_method.updated",
    externalPaymentMethodId: "method_1",
  }),
  false
)

const active = { status: "ACTIVE" as const, cancelAtPeriodEnd: false }
const ending = { status: "ACTIVE" as const, cancelAtPeriodEnd: true }
assert.equal(providerSubscriptionOperationConfirmed("CANCEL", active), false)
assert.equal(providerSubscriptionOperationConfirmed("CANCEL", ending), true)
assert.equal(providerSubscriptionOperationConfirmed("RESUME", ending), false)
assert.equal(providerSubscriptionOperationConfirmed("RESUME", active), true)
assert.equal(
  providerSubscriptionOperationConfirmed("CANCEL", {
    status: "CANCELED",
    cancelAtPeriodEnd: false,
  }),
  true
)

const worker = readFileSync(
  join(process.cwd(), "src/lib/payments/provider-webhook-worker.ts"),
  "utf8"
)
assert.match(worker, /retrieveSubscription/)
assert.match(worker, /providerSubscriptionLifecycle/)
assert.match(worker, /SUBSCRIPTION_IDENTITY_MISMATCH/)
assert.match(worker, /providerPaymentMethodLifecycle/)
assert.match(worker, /storedPaymentMandate\.updateMany/)
assert.match(worker, /payment_method_required/)
assert.match(worker, /ProviderPaymentMethod[\s\S]*FOR UPDATE/)
assert.match(worker, /providerPaymentMethodAuthorityLockKey/)
assert.match(worker, /pg_advisory_xact_lock\(hashtextextended/)
assert.match(worker, /type: \{[\s\S]*"RECONCILE"/)
assert.match(worker, /providerSubscriptionOperationConfirmed\(action, result\)/)
assert.match(worker, /result\.status === "ACTIVE" && result\.cancelAtPeriodEnd/)
assert.doesNotMatch(
  worker,
  /lifecycle\.agreementStatus === "CANCELED" \|\|[\s\S]{0,80}lifecycle\.agreementStatus === "ACTIVE"[\s\S]{0,80}\? "SUCCEEDED"/,
  "an ACTIVE provider state must not settle a cancellation unless cancellation is scheduled"
)

console.log("provider lifecycle webhook logic passed")
