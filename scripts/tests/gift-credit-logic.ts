import assert from "node:assert/strict"
import {
  DEFAULT_GIFT_CREDIT_CONFIG,
  isGiftableCreditMode,
  parseGiftCreditConfig,
} from "../../src/lib/gift-credit-config"
import { createGiftClaimToken, hashGiftClaimToken, normalizeGiftMessage } from "../../src/lib/gift-credit-input"

assert.deepEqual(parseGiftCreditConfig(null), DEFAULT_GIFT_CREDIT_CONFIG)

const enabled = parseGiftCreditConfig({
  enabled: true,
  allowSingleCredits: true,
  allowClassPacks: true,
  claimExpiresAfterDays: 365,
})
assert.equal(isGiftableCreditMode(enabled, "single"), true)
assert.equal(isGiftableCreditMode(enabled, "pack"), true)
assert.equal(isGiftableCreditMode(enabled, "intro"), false)
assert.equal(isGiftableCreditMode(enabled, "recurring"), false)

const disabled = parseGiftCreditConfig({ enabled: false })
assert.equal(isGiftableCreditMode(disabled, "single"), false)

const claim = createGiftClaimToken()
assert.match(claim.token, /^[A-Za-z0-9_-]{40,100}$/)
assert.equal(hashGiftClaimToken(claim.token), claim.hash)
assert.notEqual(claim.token, claim.hash)
assert.equal(claim.lastFour, claim.token.slice(-4))

assert.equal(normalizeGiftMessage("  Happy birthday!  ", true), "Happy birthday!")
assert.equal(normalizeGiftMessage("Hidden", false), null)
assert.throws(() => normalizeGiftMessage("x".repeat(501), true), /500 characters/)

console.log("Gift credit logic passed")
