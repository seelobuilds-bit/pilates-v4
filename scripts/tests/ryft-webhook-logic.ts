import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import {
  classifyRyftEvent,
  getRyftEventAccountScope,
  parseRyftWebhookEvent,
  ryftEventOccurredAt,
} from "../../src/lib/ryft-webhook-event"
import {
  computeRyftWebhookSignature,
  verifyRyftWebhookSignature,
} from "../../src/lib/ryft-webhook-signature"

const secret = "whsec_current_test"
const body = JSON.stringify({
  id: "ev_01FCTS1XMKH9FF43CAFA4CXT3P",
  eventType: "PaymentSession.captured",
  data: { id: "ps_01FCTS1XMKH9FF43CAFA4CXT3P" },
  accountId: "ac_3fe8398f-8cdb-43a3-9be2-806c4f84c327",
  createdTimestamp: 1_720_000_000,
})

const signature = computeRyftWebhookSignature(body, secret)
assert.equal(signature, createHmac("sha256", secret).update(body).digest("hex"))
assert.equal(verifyRyftWebhookSignature({ rawBody: body, signature, secrets: [secret] }), true)
assert.equal(
  verifyRyftWebhookSignature({ rawBody: body, signature: `sha256=${signature}`, secrets: [secret] }),
  true,
)
assert.equal(
  verifyRyftWebhookSignature({
    rawBody: body,
    signature: Buffer.from(signature, "hex").toString("base64"),
    secrets: [secret],
  }),
  true,
)
assert.equal(verifyRyftWebhookSignature({ rawBody: `${body} `, signature, secrets: [secret] }), false)
assert.equal(verifyRyftWebhookSignature({ rawBody: body, signature, secrets: ["previous", secret] }), true)
assert.equal(verifyRyftWebhookSignature({ rawBody: body, signature: "invalid", secrets: [secret] }), false)

const event = parseRyftWebhookEvent(body)
assert.equal(event.id, "ev_01FCTS1XMKH9FF43CAFA4CXT3P")
assert.equal(getRyftEventAccountScope(event), "ac_3fe8398f-8cdb-43a3-9be2-806c4f84c327")
assert.equal(ryftEventOccurredAt(event).toISOString(), "2024-07-03T09:46:40.000Z")
assert.equal(classifyRyftEvent("PaymentSession.captured"), "payment")
assert.equal(classifyRyftEvent("PaymentSession.refunded"), "refund")
assert.equal(classifyRyftEvent("Account.verification_status_updated"), "account")
assert.equal(classifyRyftEvent("Person.updated"), "account")
assert.equal(classifyRyftEvent("PayoutMethod.created"), "account")
assert.equal(classifyRyftEvent("Customer.updated"), "customer")
assert.equal(classifyRyftEvent("Subscription.past_due"), "subscription")
assert.equal(classifyRyftEvent("Payout.status_updated"), "payout")
assert.equal(classifyRyftEvent("Dispute.challenged"), "dispute")
assert.equal(classifyRyftEvent("FutureResource.created"), "other")
assert.equal(getRyftEventAccountScope({ accountId: null }), "platform")

assert.throws(() => parseRyftWebhookEvent("not json"), /not valid JSON/)
assert.throws(
  () => parseRyftWebhookEvent(JSON.stringify({ id: "wrong", eventType: "Account.updated", data: {}, createdTimestamp: 1 })),
  /event id/,
)
assert.throws(
  () => parseRyftWebhookEvent(JSON.stringify({ id: "ev_test", eventType: "bad", data: {}, createdTimestamp: 1 })),
  /event type/,
)

console.log("ryft webhook logic passed")
