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
const storePage = readFileSync(path.join(process.cwd(), "src/app/(dashboard)/studio/store/page.tsx"), "utf8")
const storeCatalogDetailPage = readFileSync(
  path.join(process.cwd(), "src/app/(dashboard)/studio/store/catalog/[productId]/page.tsx"),
  "utf8",
)
const prismaSchema = readFileSync(path.join(process.cwd(), "prisma/schema.prisma"), "utf8")

assert.match(storeProductsRoute, /isActive: false/, "store product delete should archive instead of hard-deleting sold products")
assert.match(storeProductsRoute, /showOnBookingEmbed: false/, "archived store products should disappear from booking add-ons")
assert.doesNotMatch(storeProductsRoute, /db\.studioProduct\.delete/, "store product delete should preserve order history")

assert.match(
  prismaSchema,
  /isThirdPartyBrand\s+Boolean\s+@default\(false\)/,
  "products should preserve an explicit third-party brand flag",
)
assert.match(
  prismaSchema,
  /leadTimeDays\s+Int\s+@default\(7\)/,
  "products should expose vendor/catalog lead time for partner-stock workflows",
)

assert.match(
  storeProductsRoute,
  /brandName: typeof brandName === "string" \? brandName\.trim\(\) \|\| null : null/,
  "custom product creation should persist the supplied brand name",
)
assert.match(
  storeProductsRoute,
  /isThirdPartyBrand: Boolean\(isThirdPartyBrand\)/,
  "custom product creation should persist the third-party brand flag",
)
assert.match(
  storeProductsRoute,
  /inventoryUpdates\.length > 0 && studioProduct\.product\.createdByStudioId !== session\.user\.studioId/,
  "inventory edits should be limited to products created by the current studio",
)
assert.match(
  storeProductsRoute,
  /Inventory can only be edited for products created by this studio/,
  "catalog or partner-brand inventory should remain vendor-managed from the studio dashboard API",
)

assert.match(
  storePage,
  /const bookingAddOnCount = store\?\.products\.filter\(\(product\) => product\.isActive && product\.showOnBookingEmbed\)\.length \|\| 0/,
  "store dashboard should count active booking add-ons",
)
assert.match(
  storePage,
  /const thirdPartyCount =\s+store\?\.products\.filter\(\(product\) => product\.product\.isThirdPartyBrand\)\.length \|\| 0/,
  "store dashboard should count partner or third-party brand products",
)
assert.match(
  storePage,
  /Partner Brands[\s\S]*Vendor-managed stock/,
  "store dashboard should surface third-party brand inventory as vendor-managed",
)
assert.match(
  storePage,
  /sp\.product\.isThirdPartyBrand \? \([\s\S]*Vendor-managed inventory[\s\S]*Lead time: \{sp\.product\.leadTimeDays \|\| 7\}/,
  "third-party catalog products should show vendor-managed stock and lead-time context instead of editable inventory inputs",
)

assert.doesNotMatch(
  storeCatalogDetailPage,
  /from "next\/image"/,
  "store catalog detail should not use next/image for arbitrary product and logo URLs",
)
assert.match(
  storeCatalogDetailPage,
  /<img[\s\S]*src=\{product\.images\[currentImageIndex\]\}/,
  "store catalog detail should render arbitrary product image URLs without Next image optimizer domain failures",
)

console.log("Store inventory logic passed")
