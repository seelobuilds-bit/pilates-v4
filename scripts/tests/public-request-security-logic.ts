import assert from "node:assert/strict"
import {
  buildPublicRateLimitKey,
  checkPublicRateLimit,
  getClientIpAddress,
  isSameOriginPost,
} from "../../src/lib/public-request-security"

function makeRequest(headers: Record<string, string> = {}) {
  return new Request("https://studio.test/api/forms/token", {
    method: "POST",
    headers,
  })
}

const sameOrigin = makeRequest({ origin: "https://studio.test", "x-forwarded-for": "203.0.113.10, 10.0.0.1" })
assert.equal(isSameOriginPost(sameOrigin), true)
assert.equal(getClientIpAddress(sameOrigin), "203.0.113.10")
assert.equal(buildPublicRateLimitKey("form-submit", sameOrigin), "form-submit:203.0.113.10")

const missingOrigin = makeRequest()
assert.equal(isSameOriginPost(missingOrigin), true)

const crossOrigin = makeRequest({ origin: "https://evil.test" })
assert.equal(isSameOriginPost(crossOrigin), false)

const key = "test:rate-limit"
assert.deepEqual(checkPublicRateLimit({ key, limit: 2, windowMs: 1_000, now: 1_000 }), {
  allowed: true,
  remaining: 1,
  retryAfterSeconds: 0,
})
assert.deepEqual(checkPublicRateLimit({ key, limit: 2, windowMs: 1_000, now: 1_100 }), {
  allowed: true,
  remaining: 0,
  retryAfterSeconds: 0,
})
assert.deepEqual(checkPublicRateLimit({ key, limit: 2, windowMs: 1_000, now: 1_200 }), {
  allowed: false,
  remaining: 0,
  retryAfterSeconds: 1,
})
assert.deepEqual(checkPublicRateLimit({ key, limit: 2, windowMs: 1_000, now: 2_100 }), {
  allowed: true,
  remaining: 1,
  retryAfterSeconds: 0,
})

console.log("Public request security logic passed.")
