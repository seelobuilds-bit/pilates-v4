import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()
const orderRoute = readFileSync(path.join(repoRoot, "src/app/api/store/orders/route.ts"), "utf8")
const storePage = readFileSync(path.join(repoRoot, "src/app/(dashboard)/studio/store/page.tsx"), "utf8")

assert.match(orderRoute, /requireStudioFeatureGate\(session\.user\.studioId, "storeEnabled"/, "store order fulfillment API should be store feature-gated")
assert.match(orderRoute, /session\.user\.role !== "OWNER"/, "store order fulfillment API should be owner-only")
assert.match(orderRoute, /store: \{ studioId: session\.user\.studioId \}/, "store order fulfillment API should scope orders to the owner studio")
assert.match(orderRoute, /OrderStatus\.SHIPPED/, "store order fulfillment API should support shipped status")
assert.match(orderRoute, /OrderStatus\.DELIVERED/, "store order fulfillment API should support delivered status")
assert.match(orderRoute, /fulfilledQuantity: item\.quantity/, "delivered store orders should mark line items fulfilled")
assert.match(orderRoute, /Only paid orders can be marked shipped or delivered/, "unpaid orders should not be marked shipped or delivered")

assert.match(storePage, /updateOrderStatus\(order\.id, value\)/, "studio store orders UI should update fulfillment status")
assert.match(storePage, /SelectItem value="SHIPPED"/, "studio store orders UI should expose shipped status")
assert.match(storePage, /SelectItem value="DELIVERED"/, "studio store orders UI should expose delivered status")

console.log("Store fulfillment logic passed")
