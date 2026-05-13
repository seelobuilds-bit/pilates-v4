import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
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

const storeProductsRoute = readFileSync(path.join(process.cwd(), "src/app/api/store/products/route.ts"), "utf8")
assert.match(storeProductsRoute, /isActive: false/, "store product delete should archive instead of hard-deleting sold products")
assert.match(storeProductsRoute, /showOnBookingEmbed: false/, "archived store products should disappear from booking add-ons")
assert.doesNotMatch(storeProductsRoute, /db\.studioProduct\.delete/, "store product delete should preserve order history")

console.log("Store inventory logic passed")
