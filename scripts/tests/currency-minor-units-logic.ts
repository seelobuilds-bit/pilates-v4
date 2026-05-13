import assert from "node:assert/strict"
import {
  getCurrencyMinorUnitMultiplier,
  normalizeCurrencyCode,
  toMajorCurrencyAmount,
  toMinorCurrencyAmount,
} from "../../src/lib/currency-minor-units"

assert.equal(normalizeCurrencyCode(" USD "), "usd")
assert.equal(normalizeCurrencyCode("GBP"), "gbp")
assert.equal(normalizeCurrencyCode(null), "usd")
assert.equal(normalizeCurrencyCode(undefined), "usd")

for (const currency of ["usd", "eur", "gbp", "cad", "aud", "nzd"]) {
  assert.equal(getCurrencyMinorUnitMultiplier(currency), 100, `${currency} uses two decimal minor units`)
  assert.equal(toMinorCurrencyAmount(12.34, currency), 1234, `${currency} converts major to minor`)
  assert.equal(toMajorCurrencyAmount(1234, currency), 12.34, `${currency} converts minor to major`)
}

for (const currency of ["jpy", "krw", "vnd"]) {
  assert.equal(getCurrencyMinorUnitMultiplier(currency), 1, `${currency} is zero decimal for Stripe charges`)
  assert.equal(toMinorCurrencyAmount(1234, currency), 1234, `${currency} keeps major and minor equal`)
  assert.equal(toMajorCurrencyAmount(1234, currency), 1234, `${currency} keeps minor and major equal`)
}

assert.equal(toMinorCurrencyAmount(19.995, "usd"), 2000)
assert.equal(toMinorCurrencyAmount(19.4, "jpy"), 19)
assert.equal(toMajorCurrencyAmount(2500, "usd"), 25)
assert.equal(toMajorCurrencyAmount(2500, "jpy"), 2500)

console.log("Currency minor-unit logic passed")
