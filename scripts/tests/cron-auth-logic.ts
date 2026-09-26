import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Pre-release sweep, 26 Sep 2026: the texts cron compares its secret in constant time.

const root = process.cwd()
/* eslint-disable @typescript-eslint/no-require-imports */
const cronAuth = require("../../src/lib/cron-auth") as typeof import("../../src/lib/cron-auth")
/* eslint-enable @typescript-eslint/no-require-imports */

const secret = "cron-secret-for-tests-0123456789"
assert.equal(cronAuth.isCronSecretAuthorization(`Bearer ${secret}`, secret), true)
assert.equal(cronAuth.isCronSecretAuthorization(`Bearer ${secret}x`, secret), false, "longer")
assert.equal(cronAuth.isCronSecretAuthorization(`Bearer ${secret.slice(0, -1)}`, secret), false, "shorter")
assert.equal(cronAuth.isCronSecretAuthorization(`Bearer ${secret.slice(0, -1)}X`, secret), false, "same length, different")
assert.equal(cronAuth.isCronSecretAuthorization(`bearer ${secret}`, secret), false)
assert.equal(cronAuth.isCronSecretAuthorization(secret, secret), false, "Bearer is required")
assert.equal(cronAuth.isCronSecretAuthorization(null, secret), false)
assert.equal(cronAuth.isCronSecretAuthorization("", secret), false)
assert.equal(cronAuth.isCronSecretAuthorization("Bearer ", ""), false, "no secret set means nobody gets in")
assert.equal(cronAuth.isCronSecretAuthorization("Bearer undefined", undefined), false)
// Characters that take more than one byte can't make a same-length string match.
assert.equal(cronAuth.isCronSecretAuthorization("Bearer é", "ab"), false)

const helper = readFileSync(join(root, "src/lib/cron-auth.ts"), "utf8")
assert.match(helper, /if \(actual\.length !== expected\.length\) return false\s*return timingSafeEqual\(actual, expected\)/)
const textsCron = readFileSync(join(root, "src/app/api/cron/texts/route.ts"), "utf8")
assert.match(textsCron, /return isCronSecretAuthorization\(request\.headers\.get\("authorization"\), process\.env\.CRON_SECRET\)/)
assert.doesNotMatch(textsCron, /=== `Bearer/)

console.log("Cron auth logic passed")
