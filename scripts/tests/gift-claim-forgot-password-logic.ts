import assert from "node:assert/strict"
import fs from "node:fs"
import {
  buildGiftClaimReturnTo,
  normalizeGiftClaimReturnTo,
} from "../../src/lib/gift-claim-return"

const claimToken = "a".repeat(64)
const returnTo = buildGiftClaimReturnTo("current-demo-admin", claimToken)

assert.equal(returnTo, `/current-demo-admin/gift/claim?token=${claimToken}`)
assert.equal(normalizeGiftClaimReturnTo(returnTo, "current-demo-admin"), returnTo)
assert.equal(normalizeGiftClaimReturnTo("https://evil.example/gift/claim?token=" + claimToken, "current-demo-admin"), null)
assert.equal(normalizeGiftClaimReturnTo("//evil.example/gift/claim?token=" + claimToken, "current-demo-admin"), null)
assert.equal(normalizeGiftClaimReturnTo(`/another-studio/gift/claim?token=${claimToken}`, "current-demo-admin"), null)
assert.equal(normalizeGiftClaimReturnTo("/current-demo-admin/gift/claim?token=short", "current-demo-admin"), null)

const claimPage = fs.readFileSync("src/app/(booking)/[subdomain]/gift/claim/page.tsx", "utf8")
const forgotPage = fs.readFileSync("src/app/(booking)/[subdomain]/forgot-password/page.tsx", "utf8")
const resetPage = fs.readFileSync("src/app/(booking)/[subdomain]/reset-password/page.tsx", "utf8")
const forgotRoute = fs.readFileSync("src/app/api/booking/[subdomain]/forgot-password/route.ts", "utf8")
const resetRoute = fs.readFileSync("src/app/api/booking/[subdomain]/reset-password/route.ts", "utf8")

assert.match(claimPage, /Forgot password\?/)
assert.match(claimPage, /returnTo: giftReturnTo/)
assert.match(forgotPage, /JSON\.stringify\(\{ email, returnTo \}\)/)
assert.match(forgotRoute, /path: "\/reset-password"[\s\S]*searchParams: \{[\s\S]*token: resetToken,[\s\S]*returnTo,/)
assert.match(resetPage, /storeClientToken\(subdomain, data\.token\)/)
// Every successful reset now signs the member in (27783381), so a gift claim
// resumes straight away instead of only for setup links.
assert.match(resetRoute, /const sessionToken = isJWTConfigured\(\)[\s\S]{0,120}createClientToken\(/)
assert.match(resetRoute, /if \(sessionToken\) \{[\s\S]*client_token_/)
assert.match(resetRoute, /redirectTo: returnTo \|\|/)

console.log("Gift claim forgot-password flow logic passed")
