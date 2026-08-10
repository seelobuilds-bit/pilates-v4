import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

const source = readFileSync(
  resolve(process.cwd(), "scripts/provider-sandbox-webhook-setup.ts"),
  "utf8"
)

for (const event of [
  "ORDER_COMPLETED",
  "ORDER_AUTHORISED",
  "ORDER_CANCELLED",
  "ORDER_FAILED",
  "ORDER_PAYMENT_AUTHENTICATION_CHALLENGED",
  "ORDER_PAYMENT_AUTHENTICATED",
  "ORDER_PAYMENT_DECLINED",
  "ORDER_PAYMENT_FAILED",
  "DISPUTE_ACTION_REQUIRED",
  "DISPUTE_UNDER_REVIEW",
  "DISPUTE_WON",
  "DISPUTE_LOST",
]) {
  assert.ok(source.includes(`"${event}"`), `Revolut webhook setup is missing ${event}`)
}

assert.match(source, /events:\s*REVOLUT_WEBHOOK_EVENTS/g)
assert.match(source, /revolutWebhookNeedsUpdate/)

console.log("provider sandbox webhook setup logic passed")
