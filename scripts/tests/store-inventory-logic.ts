import assert from "node:assert/strict"
import {
  normalizeStockQuantityInput,
  resolveInStockFromQuantity,
} from "../../src/lib/store/inventory"

assert.deepEqual(normalizeStockQuantityInput(""), { ok: true, quantity: null })
assert.deepEqual(normalizeStockQuantityInput("   "), { ok: true, quantity: null })
assert.deepEqual(normalizeStockQuantityInput(null), { ok: true, quantity: null })
assert.deepEqual(normalizeStockQuantityInput("4"), { ok: true, quantity: 4 })
assert.deepEqual(normalizeStockQuantityInput(0), { ok: true, quantity: 0 })
assert.equal(normalizeStockQuantityInput(-1).ok, false)
assert.equal(normalizeStockQuantityInput(1.5).ok, false)
assert.equal(normalizeStockQuantityInput("abc").ok, false)
assert.equal(normalizeStockQuantityInput(Number.NaN).ok, false)
assert.equal(normalizeStockQuantityInput(Number.POSITIVE_INFINITY).ok, false)

assert.equal(resolveInStockFromQuantity({ quantity: 2 }), true)
assert.equal(resolveInStockFromQuantity({ quantity: 0, requestedInStock: true }), false)
assert.equal(resolveInStockFromQuantity({ quantity: null, requestedInStock: false }), false)
assert.equal(resolveInStockFromQuantity({ quantity: null, currentInStock: false }), false)

console.log("Store inventory logic passed")
