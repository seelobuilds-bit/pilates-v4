import assert from "node:assert/strict"
import fs from "node:fs"
import {
  buildHashedPublicRateLimitKey,
  buildPublicRateLimitKey,
  checkPublicRateLimit,
  getClientIpAddress,
  isSameOriginPost,
  normalizePublicEmail,
  shouldSendPasswordResetEmail,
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
assert.equal(normalizePublicEmail("  PERSON@Example.COM "), "person@example.com")
assert.equal(buildHashedPublicRateLimitKey("password-reset", "person@example.com").startsWith("password-reset:"), true)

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

const now = Date.UTC(2026, 0, 1, 12, 0, 0)
assert.equal(shouldSendPasswordResetEmail(null, now), true)
assert.equal(shouldSendPasswordResetEmail(new Date(now - 1), now), true)
assert.equal(shouldSendPasswordResetEmail(new Date(now + 59 * 60_000), now), false)
assert.equal(shouldSendPasswordResetEmail(new Date(now + 49 * 60_000), now), true)

const platformForgotPasswordRoute = fs.readFileSync("src/app/api/auth/forgot-password/route.ts", "utf8")
const bookingForgotPasswordRoute = fs.readFileSync("src/app/api/booking/[subdomain]/forgot-password/route.ts", "utf8")
const platformResetPasswordRoute = fs.readFileSync("src/app/api/auth/reset-password/route.ts", "utf8")
const bookingResetPasswordRoute = fs.readFileSync("src/app/api/booking/[subdomain]/reset-password/route.ts", "utf8")

for (const [label, source] of [
  ["platform forgot password", platformForgotPasswordRoute],
  ["booking forgot password", bookingForgotPasswordRoute],
] as const) {
  assert.match(source, /checkPublicRateLimit/, `${label} should rate-limit public reset requests`)
  assert.match(source, /buildHashedPublicRateLimitKey/, `${label} should rate-limit by normalized account identifier`)
  assert.match(source, /shouldSendPasswordResetEmail/, `${label} should avoid repeated Resend sends during reset cooldown`)
  assert.match(source, /GENERIC_RESET_MESSAGE/, `${label} should keep account existence responses generic`)
}

for (const [label, source] of [
  ["platform reset password", platformResetPasswordRoute],
  ["booking reset password", bookingResetPasswordRoute],
] as const) {
  assert.match(source, /checkPublicRateLimit/, `${label} should rate-limit token submission attempts`)
  assert.match(source, /Too many reset attempts/, `${label} should return a clear throttling response`)
}

console.log("Public request security logic passed.")
