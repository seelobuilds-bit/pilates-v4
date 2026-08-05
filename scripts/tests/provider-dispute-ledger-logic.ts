import assert from "node:assert/strict"
import {
  normalizeProviderDisputeWebhookEvent,
  planProviderDisputeUpsert,
  selectStableProviderDisputePaymentId,
  TERMINAL_PAYMENT_DISPUTE_STATUSES,
  type ExistingProviderDispute,
  type ProviderDisputeLedgerScope,
} from "../../src/lib/payments/provider-dispute-ledger"
import type { ProviderWebhookEvent } from "../../src/lib/payments/provider-types"

const at = (value: string) => new Date(value)

const scope: ProviderDisputeLedgerScope = {
  studioId: "studio-1",
  providerAccountId: "provider-account-1",
  paymentId: "payment-1",
  provider: "STRIPE",
  accountScopeId: "acct_merchant_1",
  providerPaymentId: "pi_1",
  providerPaymentReferences: ["pi_1", "ch_1"],
}

function webhook(
  overrides: Partial<ProviderWebhookEvent> = {}
): ProviderWebhookEvent {
  return {
    provider: "STRIPE",
    accountScopeId: "acct_merchant_1",
    providerEventId: "evt_dispute_1",
    eventType: "charge.dispute.created",
    providerCreatedAt: at("2026-08-01T10:00:00.000Z"),
    resourceType: "DISPUTE",
    resourceId: "dp_1",
    normalizedStatus: "needs_response",
    payload: {
      amount: 2400,
      currency: "EUR",
      paymentIntentId: "pi_1",
      reason: "fraudulent",
    },
    ...overrides,
  }
}

const normalizedOpen = normalizeProviderDisputeWebhookEvent(webhook())
assert.equal(normalizedOpen.status, "NEEDS_RESPONSE")
assert.equal(normalizedOpen.amountMinor, 2400)
assert.equal(normalizedOpen.currency, "eur")
assert.equal(normalizedOpen.providerPaymentIdHint, "pi_1")
assert.equal(normalizedOpen.localPaymentIdHint, null)

assert.equal(
  selectStableProviderDisputePaymentId({
    providerPaymentReferences: ["transaction-1", "session-1"],
    preferredProviderPaymentId: "transaction-1",
    existingProviderPaymentId: "session-1",
  }),
  "session-1",
  "provider enrichment must not change an existing dispute's canonical payment reference",
)
assert.equal(
  selectStableProviderDisputePaymentId({
    providerPaymentReferences: ["transaction-1", "session-1"],
    preferredProviderPaymentId: "transaction-1",
  }),
  "transaction-1",
  "a new dispute may use the currently preferred exact payment reference",
)
assert.throws(
  () =>
    selectStableProviderDisputePaymentId({
      providerPaymentReferences: ["transaction-1"],
      preferredProviderPaymentId: "transaction-1",
      existingProviderPaymentId: "session-from-another-payment",
    }),
  /not a resolved payment reference/,
  "a stored reference that is no longer an exact payment alias must fail closed",
)

const created = planProviderDisputeUpsert({
  scope,
  event: normalizedOpen,
  existing: null,
  observedAt: at("2026-08-01T10:01:00.000Z"),
})
assert.equal(created.kind, "CREATE")
if (created.kind !== "CREATE") throw new Error("expected dispute create plan")
assert.equal(created.create.status, "NEEDS_RESPONSE")
assert.equal(created.create.closedAt, null)
assert.equal(created.create.providerAccountId, scope.providerAccountId)
assert.equal(created.create.paymentId, scope.paymentId)

const openExisting: ExistingProviderDispute = {
  ...created.create,
}

const normalizedWon = normalizeProviderDisputeWebhookEvent(
  webhook({
    providerEventId: "evt_dispute_2",
    eventType: "charge.dispute.closed",
    normalizedStatus: "won",
    providerCreatedAt: at("2026-08-02T10:00:00.000Z"),
  })
)
const stableEnrichedProviderPaymentId = selectStableProviderDisputePaymentId({
  providerPaymentReferences: ["transaction-enriched", "pi_1"],
  preferredProviderPaymentId: "transaction-enriched",
  existingProviderPaymentId: openExisting.providerPaymentId,
})
assert.equal(stableEnrichedProviderPaymentId, "pi_1")
assert.equal(
  planProviderDisputeUpsert({
    scope: {
      ...scope,
      providerPaymentId: stableEnrichedProviderPaymentId,
      providerPaymentReferences: ["transaction-enriched", "pi_1"],
    },
    event: normalizedWon,
    existing: openExisting,
    observedAt: at("2026-08-02T10:01:00.000Z"),
  }).kind,
  "UPDATE",
  "a close event must survive payment reference enrichment",
)
const won = planProviderDisputeUpsert({
  scope,
  event: normalizedWon,
  existing: openExisting,
  observedAt: at("2026-08-02T10:01:00.000Z"),
})
assert.equal(won.kind, "UPDATE")
if (won.kind !== "UPDATE") throw new Error("expected dispute update plan")
assert.equal(won.update.status, "WON")
assert.deepEqual(won.update.closedAt, at("2026-08-02T10:00:00.000Z"))
assert.equal(won.reviewReason, null)

const wonExisting: ExistingProviderDispute = {
  ...openExisting,
  ...won.update,
  lastProviderEventId: "evt_dispute_2",
  lastProviderEventCreatedAt: at("2026-08-02T10:00:00.000Z"),
}
const unrecognizedClosed = normalizeProviderDisputeWebhookEvent(
  webhook({
    providerEventId: "evt_dispute_3",
    eventType: "charge.dispute.closed",
    normalizedStatus: "resolved",
    providerCreatedAt: at("2026-08-03T10:00:00.000Z"),
  })
)
assert.equal(
  unrecognizedClosed.status,
  "UNKNOWN",
  "a generic closed/resolved label must never be guessed terminal"
)
const reopenedUnknown = planProviderDisputeUpsert({
  scope,
  event: unrecognizedClosed,
  existing: wonExisting,
  observedAt: at("2026-08-03T10:01:00.000Z"),
})
assert.equal(reopenedUnknown.kind, "UPDATE")
if (reopenedUnknown.kind !== "UPDATE") {
  throw new Error("expected fail-closed dispute update")
}
assert.equal(reopenedUnknown.update.status, "UNKNOWN")
assert.equal(reopenedUnknown.update.closedAt, null)

const stale = planProviderDisputeUpsert({
  scope,
  event: normalizeProviderDisputeWebhookEvent(
    webhook({
      providerEventId: "evt_dispute_stale",
      normalizedStatus: "lost",
      providerCreatedAt: at("2026-08-01T12:00:00.000Z"),
    })
  ),
  existing: wonExisting,
  observedAt: at("2026-08-04T10:00:00.000Z"),
})
assert.equal(stale.kind, "IGNORE_STALE")

const duplicate = planProviderDisputeUpsert({
  scope,
  event: normalizedWon,
  existing: wonExisting,
  observedAt: at("2026-08-04T10:00:00.000Z"),
})
assert.equal(duplicate.kind, "IGNORE_DUPLICATE")

const ambiguousOrder = planProviderDisputeUpsert({
  scope,
  event: normalizeProviderDisputeWebhookEvent(
    webhook({
      providerEventId: "evt_dispute_no_time",
      normalizedStatus: "lost",
      providerCreatedAt: null,
    })
  ),
  existing: wonExisting,
  observedAt: at("2026-08-04T10:00:00.000Z"),
})
assert.equal(ambiguousOrder.kind, "UPDATE")
if (ambiguousOrder.kind !== "UPDATE") {
  throw new Error("expected ambiguous dispute update")
}
assert.equal(ambiguousOrder.update.status, "UNKNOWN")
assert.equal(ambiguousOrder.update.closedAt, null)
assert.equal(ambiguousOrder.reviewReason, "EVENT_ORDER_UNKNOWN")

const adyenReversal = normalizeProviderDisputeWebhookEvent(
  webhook({
    provider: "ADYEN",
    accountScopeId: "adyen-merchant",
    eventType: "CHARGEBACK_REVERSED",
    normalizedStatus: "SUCCEEDED",
    resourceId: "chargeback-reference",
    payload: {
      originalReference: "adyen-payment-1",
      amount: { value: 1200, currency: "GBP" },
    },
  })
)
assert.equal(adyenReversal.status, "WON")
assert.equal(adyenReversal.providerPaymentIdHint, "adyen-payment-1")
assert.equal(adyenReversal.amountMinor, 1200)
assert.equal(adyenReversal.currency, "gbp")

for (const terminalStatus of TERMINAL_PAYMENT_DISPUTE_STATUSES) {
  assert.ok(["WON", "LOST", "CANCELED"].includes(terminalStatus))
}

assert.throws(
  () =>
    normalizeProviderDisputeWebhookEvent(
      webhook({ resourceType: "PAYMENT" })
    ),
  /not a dispute/
)
assert.throws(
  () => normalizeProviderDisputeWebhookEvent(webhook({ resourceId: null })),
  /Provider dispute id/
)
assert.throws(
  () =>
    normalizeProviderDisputeWebhookEvent(
      webhook({
        provider: "REVOLUT",
        resourceId: "order_1",
        payload: { orderId: "order_1" },
      })
    ),
  /not distinct/,
  "a provider payment id must never be reused as guessed dispute identity",
)
assert.throws(
  () =>
    planProviderDisputeUpsert({
      scope: { ...scope, accountScopeId: "another-merchant" },
      event: normalizedOpen,
      existing: null,
      observedAt: at("2026-08-01T10:01:00.000Z"),
    }),
  /resolved provider account/
)
assert.throws(
  () =>
    planProviderDisputeUpsert({
      scope: {
        ...scope,
        providerPaymentId: "pi_another",
        providerPaymentReferences: ["pi_another"],
      },
      event: normalizedOpen,
      existing: null,
      observedAt: at("2026-08-01T10:01:00.000Z"),
    }),
  /resolved payment identity/
)

const localIdentityOnly = normalizeProviderDisputeWebhookEvent(
  webhook({
    payload: {
      amount: 2400,
      currency: "eur",
      metadata: { paymentId: "payment-1" },
    },
  })
)
assert.equal(localIdentityOnly.providerPaymentIdHint, null)
assert.equal(localIdentityOnly.localPaymentIdHint, "payment-1")
assert.equal(
  planProviderDisputeUpsert({
    scope,
    event: localIdentityOnly,
    existing: null,
    observedAt: at("2026-08-01T10:01:00.000Z"),
  }).kind,
  "CREATE",
  "a signed local payment id may establish exact payment identity",
)
assert.throws(
  () =>
    planProviderDisputeUpsert({
      scope,
      event: normalizeProviderDisputeWebhookEvent(
        webhook({ payload: { amount: 2400, currency: "eur" } })
      ),
      existing: null,
      observedAt: at("2026-08-01T10:01:00.000Z"),
    }),
  /resolved payment identity/,
  "an event with neither a local id nor provider payment reference must stay unresolved",
)

console.log("provider dispute ledger logic passed")
