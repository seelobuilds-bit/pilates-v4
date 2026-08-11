import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const source = readFileSync(
  join(
    process.cwd(),
    "src/app/api/payments/checkouts/[checkoutId]/status/route.ts"
  ),
  "utf8"
)

assert.match(source, /expectedAction: "STATUS"/)
assert.match(source, /claims\.checkoutId !== checkoutId/)
assert.match(source, /requestMetadata\.purpose !== claims\.purpose/)
assert.match(source, /getProviderCheckoutRefreshService\(\)\.refresh\(checkoutId\)/)
assert.match(source, /createProviderCheckoutEnvelopeFromState/)
assert.match(source, /CHECKOUT_PROVIDER_MISMATCH[\s\S]*409/)
assert.doesNotMatch(source, /error instanceof Error \? error\.message/)

console.log("provider checkout status API logic passed")
