import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  getRyftPayoutMethodReadinessEvidence,
  mapRyftPaymentEventStatus,
  resolveRyftPaymentProjectionStatus,
} from "../../src/lib/ryft-webhook-event"

assert.equal(mapRyftPaymentEventStatus("PaymentSession.captured"), "SUCCEEDED")
assert.equal(mapRyftPaymentEventStatus("PaymentSession.approved"), "PROCESSING")
assert.equal(mapRyftPaymentEventStatus("PaymentSession.requires_action"), "PROCESSING")
assert.equal(mapRyftPaymentEventStatus("PaymentSession.declined"), "FAILED")
assert.equal(mapRyftPaymentEventStatus("PaymentSession.voided"), "FAILED")
assert.equal(mapRyftPaymentEventStatus("PaymentSession.void_failed"), "PROCESSING")
assert.equal(mapRyftPaymentEventStatus("PaymentSession.refunded"), null)
assert.equal(mapRyftPaymentEventStatus("FutureEvent.created"), null)
assert.equal(resolveRyftPaymentProjectionStatus("SUCCEEDED", "PROCESSING"), "SUCCEEDED")
assert.equal(resolveRyftPaymentProjectionStatus("SUCCEEDED", "FAILED"), "SUCCEEDED")
assert.equal(resolveRyftPaymentProjectionStatus("REFUNDED", "SUCCEEDED"), "REFUNDED")
assert.equal(
  resolveRyftPaymentProjectionStatus("PARTIALLY_REFUNDED", "FAILED"),
  "PARTIALLY_REFUNDED"
)
assert.equal(resolveRyftPaymentProjectionStatus("FAILED", "PROCESSING"), "FAILED")
assert.equal(resolveRyftPaymentProjectionStatus("FAILED", "SUCCEEDED"), "SUCCEEDED")

const validPayoutEvent = {
  id: "ev_payout_valid",
  eventType: "PayoutMethod.created",
  data: { id: "pm_gbp", status: "Valid", currency: "GBP" },
  accountId: "ac_hosted",
  createdTimestamp: 1_720_000_000,
}
const validPayoutEvidence = getRyftPayoutMethodReadinessEvidence(
  validPayoutEvent,
  "gbp",
)
assert.deepEqual(validPayoutEvidence, {
  providerPayoutMethodId: "pm_gbp",
  currency: "gbp",
  hasValidPayoutMethod: true,
  providerEventId: "ev_payout_valid",
  providerEventType: "PayoutMethod.created",
  providerCreatedTimestamp: 1_720_000_000,
})
assert.equal(
  getRyftPayoutMethodReadinessEvidence(validPayoutEvent, "eur"),
  null,
  "a GBP payout method must not activate an EUR route",
)
assert.equal(
  getRyftPayoutMethodReadinessEvidence(
    { ...validPayoutEvent, eventType: "Account.updated" },
    "gbp",
  ),
  null,
  "Account events cannot prove payout-method readiness",
)
assert.equal(
  getRyftPayoutMethodReadinessEvidence(
    { ...validPayoutEvent, eventType: "PayoutMethod.future_event" },
    "gbp",
  ),
  null,
  "unknown future events cannot mutate financial readiness",
)
assert.equal(
  getRyftPayoutMethodReadinessEvidence(
    {
      ...validPayoutEvent,
      id: "ev_payout_invalid",
      eventType: "PayoutMethod.updated",
      data: { id: "pm_gbp", status: "Invalid", currency: "GBP" },
    },
    "gbp",
  )?.hasValidPayoutMethod,
  false,
)
assert.equal(
  getRyftPayoutMethodReadinessEvidence(
    {
      ...validPayoutEvent,
      id: "ev_payout_deleted",
      eventType: "PayoutMethod.deleted",
      data: { id: "pm_gbp" },
    },
    "gbp",
    validPayoutEvidence,
  )?.hasValidPayoutMethod,
  false,
  "deleting the known method must revoke readiness even when currency is omitted",
)
assert.equal(
  getRyftPayoutMethodReadinessEvidence(
    {
      ...validPayoutEvent,
      id: "ev_other_deleted",
      eventType: "PayoutMethod.deleted",
      data: { id: "pm_other" },
    },
    "gbp",
    validPayoutEvidence,
  )?.hasValidPayoutMethod,
  false,
  "a currency-less deletion must fail the account route closed when no method inventory is queryable",
)

const projection = readFileSync(
  join(process.cwd(), "src/lib/ryft-webhook-projection.ts"),
  "utf8"
)
assert.match(
  projection,
  /metadataString\(event\.data, "localPaymentId"\)[\s\S]{0,120}metadataString\(event\.data, "paymentId"\)/,
  "webhooks must recover checkout sessions whose POST result was not persisted locally"
)
assert.match(
  projection,
  /getRyftPayoutMethodReadinessEvidence\([\s\S]*readRyftPayoutMethodReadinessEvidence/,
  "PayoutMethod webhook payloads must update durable readiness evidence",
)
assert.match(
  projection,
  /detail: payoutMethodReadiness[\s\S]*Account synchronized;[\s\S]*known payout readiness preserved/,
  "Account and Person events must not erase Hosted payout readiness",
)
assert.match(
  projection,
  /SELECT id FROM "Payment" WHERE id = \$\{payment\.id\} FOR UPDATE/,
  "payment projection must serialize with refund reservation and reconciliation"
)
assert.match(
  projection,
  /refunds:\s*\{[\s\S]{0,180}COMMITTED_REFUND_STATUSES/,
  "payment projection must reload committed refund ledger rows while holding the payment lock"
)
assert.match(
  projection,
  /current\.status === "REFUNDED"[\s\S]{0,160}current\.refunds\.length > 0/,
  "payment projection must suppress fulfilment for compatibility-refunded or refund-reserved payments"
)
assert.match(
  projection,
  /error\.code === "RYFT_PAYMENT_ALREADY_REFUNDED"[\s\S]{0,600}duplicate capture ignored because a refund is committed/,
  "a refund committed after projection but before fulfilment must be an ignored capture replay"
)

console.log("ryft webhook projection logic passed")
