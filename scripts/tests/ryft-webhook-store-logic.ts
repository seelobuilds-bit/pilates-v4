import assert from "node:assert/strict"
import { getRyftWebhookRetryDelayMs } from "../../src/lib/ryft-webhook-event"

assert.equal(getRyftWebhookRetryDelayMs(1), 30_000)
assert.equal(getRyftWebhookRetryDelayMs(2), 60_000)
assert.equal(getRyftWebhookRetryDelayMs(3), 120_000)
assert.equal(getRyftWebhookRetryDelayMs(20), 3_600_000)

console.log("ryft webhook store logic passed")
