import assert from "node:assert/strict"
import {
  ProviderWebhookInboxError,
  assertVerifiedWebhookEventScope,
  buildSyntheticProviderEventId,
  canClaimProviderWebhookEvent,
  providerEventIsNewer,
  providerStatusTransitionIsSafe,
  providerWebhookRetryDelayMs,
  serializeProviderWebhookPayload,
} from "../../src/lib/payments/provider-webhook-inbox"

const event = {
  provider: "MOLLIE" as const,
  accountScopeId: "org_merchant",
  providerEventId: "evt_1",
  eventType: "payment.paid",
  providerCreatedAt: new Date("2026-08-04T12:00:00.000Z"),
  resourceType: "PAYMENT" as const,
  resourceId: "tr_1",
  normalizedStatus: "paid",
  payload: { id: "tr_1", status: "paid" },
}
assert.equal(assertVerifiedWebhookEventScope({
  accountProvider: "MOLLIE",
  externalMerchantAccountId: "org_merchant",
  event,
}), event)
assert.throws(() => assertVerifiedWebhookEventScope({
  accountProvider: "STRIPE",
  externalMerchantAccountId: "org_merchant",
  event,
}), ProviderWebhookInboxError)
assert.throws(() => assertVerifiedWebhookEventScope({
  accountProvider: "MOLLIE",
  externalMerchantAccountId: "another_merchant",
  event,
}), /scope/)

assert.deepEqual(serializeProviderWebhookPayload(event.payload), event.payload)
assert.throws(
  () => serializeProviderWebhookPayload({ payload: "x".repeat(513 * 1024) }),
  /exceeds/
)
assert.equal(
  buildSyntheticProviderEventId({
    provider: "MOLLIE",
    providerAccountId: "account_1",
    resourceType: "PAYMENT",
    resourceId: "tr_1",
    version: 3,
  }),
  buildSyntheticProviderEventId({
    provider: "MOLLIE",
    providerAccountId: "account_1",
    resourceType: "PAYMENT",
    resourceId: "tr_1",
    version: 3,
  })
)

const now = new Date("2026-08-04T12:00:00.000Z")
assert.equal(canClaimProviderWebhookEvent({ status: "RECEIVED" }, now), true)
assert.equal(canClaimProviderWebhookEvent({ status: "PROCESSED" }, now), false)
assert.equal(canClaimProviderWebhookEvent({
  status: "RETRYABLE_FAILED",
  nextAttemptAt: new Date("2026-08-04T12:01:00.000Z"),
}, now), false)
assert.equal(providerWebhookRetryDelayMs(1), 5000)

assert.equal(providerEventIsNewer({
  currentProviderCreatedAt: new Date("2026-08-04T11:00:00.000Z"),
  currentProviderEventId: "evt_2",
  incomingProviderCreatedAt: new Date("2026-08-04T12:00:00.000Z"),
  incomingProviderEventId: "evt_1",
}), true)
assert.equal(providerEventIsNewer({
  currentProviderCreatedAt: new Date("2026-08-04T12:00:00.000Z"),
  currentProviderEventId: "evt_2",
  incomingProviderCreatedAt: new Date("2026-08-04T11:00:00.000Z"),
  incomingProviderEventId: "evt_3",
}), false)
assert.equal(providerStatusTransitionIsSafe("SUCCEEDED", "FAILED"), false)
assert.equal(providerStatusTransitionIsSafe("SUCCEEDED", "REFUNDED"), true)

console.log("provider webhook inbox logic passed")
