import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()

function readSource(file: string) {
  const absolutePath = path.join(repoRoot, file)
  assert.equal(existsSync(absolutePath), true, `Expected ${file} to exist`)
  return readFileSync(absolutePath, "utf8")
}

const mobileStoreRoute = readSource("src/app/api/mobile/store/route.ts")
const mobileStoreProductRoute = readSource("src/app/api/mobile/store/products/[studioProductId]/route.ts")
const authRouting = readSource("mobile/src/lib/auth-routing.ts")
const workspaceLinks = readSource("mobile/src/lib/workspace-links.ts")
const storeScreen = readSource("mobile/app/(app)/store.tsx")
const storeDetailScreen = readSource("mobile/app/(app)/store/[productId].tsx")

assert.match(
  authRouting,
  /return \["OWNER", "CLIENT"\]/,
  "Native store route should be visible to clients when the store feature is enabled"
)
assert.match(workspaceLinks, /id:\s*"client-store"/, "Client workspace should expose a Store entry")
assert.match(workspaceLinks, /featureKey:\s*"storeEnabled"/, "Client store workspace entry should respect store feature gates")

assert.match(
  mobileStoreRoute,
  /\["OWNER", "TEACHER", "CLIENT"\]\.includes\(decoded\.role\)/,
  "Mobile store overview should accept client tokens"
)
assert.match(mobileStoreRoute, /isClient && !store\.isEnabled/, "Client store overview should require the public store to be enabled")
assert.match(mobileStoreRoute, /status === "active" \|\| isClient/, "Client store overview should only return active listings")
assert.match(mobileStoreRoute, /isClient\s*\?\s*Promise\.resolve\(\[\]\)/, "Client store overview should not return order lists")
assert.match(mobileStoreRoute, /connections:\s*isClient\s*\?\s*\[\]/, "Client store overview should not return connection metadata")
assert.match(mobileStoreRoute, /isClient\s*\?\s*\[\]/, "Client store overview should not return affiliate links")
assert.match(mobileStoreRoute, /availableProducts:\s*isClient\s*\?\s*\[\]/, "Client store overview should not return affiliate available-products data")

assert.match(
  mobileStoreProductRoute,
  /\["OWNER", "CLIENT"\]\.includes\(decoded\.role\)/,
  "Mobile store product detail should accept client tokens"
)
assert.match(mobileStoreProductRoute, /\.\.\.\(isClient \? \{ isActive: true \}/, "Client product detail should require active listings")
assert.match(mobileStoreProductRoute, /\.\.\.\(isClient \? \{ isEnabled: true \}/, "Client product detail should require enabled stores")
assert.match(mobileStoreProductRoute, /where:\s*isClient \? \{ isActive: true \} : \{\}/, "Client product detail should only return active variants")
assert.match(mobileStoreProductRoute, /baseCost: isClient \? null/, "Client product detail should not expose product base cost")

assert.match(storeScreen, /const isClient = user\?\.role === "CLIENT"/, "Native store screen should branch client UX")
assert.match(storeDetailScreen, /Linking\.openURL\(url\)/, "Native store detail should hand clients to web checkout")
assert.ok(
  storeDetailScreen.includes("/store/${encodeURIComponent(data.product.id)}?source=mobile"),
  "Native store detail should target the public product page"
)

console.log("Mobile client store logic passed")
