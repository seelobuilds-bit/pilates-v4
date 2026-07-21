import assert from "node:assert/strict"
import fs from "node:fs"
import {
  MAX_SINGLE_CREDIT_PURCHASE_QUANTITY,
  parseSingleCreditPurchaseQuantity,
  singleCreditPurchaseLabel,
} from "../../src/lib/credit-purchase-quantity"

assert.equal(parseSingleCreditPurchaseQuantity(undefined), 1)
assert.equal(parseSingleCreditPurchaseQuantity("3"), 3)
assert.equal(
  parseSingleCreditPurchaseQuantity(MAX_SINGLE_CREDIT_PURCHASE_QUANTITY),
  MAX_SINGLE_CREDIT_PURCHASE_QUANTITY
)
assert.throws(() => parseSingleCreditPurchaseQuantity(0), /Choose between 1 and 20/)
assert.throws(() => parseSingleCreditPurchaseQuantity(21), /Choose between 1 and 20/)
assert.throws(() => parseSingleCreditPurchaseQuantity(1.5), /Choose between 1 and 20/)
assert.equal(singleCreditPurchaseLabel(1), "Single Class Credit")
assert.equal(singleCreditPurchaseLabel(4), "4 Class Credits")

const intentRoute = fs.readFileSync(
  "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts",
  "utf8"
)
assert.match(intentRoute, /parseSingleCreditPurchaseQuantity\(body\?\.creditQuantity\)/)
assert.match(intentRoute, /unitOrOfferAmount \* singleCreditQuantity/)
assert.match(intentRoute, /creditsPurchased = bookingType === "single" \? singleCreditQuantity : 1/)

for (const pagePath of [
  "src/app/(booking)/[subdomain]/book/page.tsx",
  "src/app/(booking)/[subdomain]/embed/page.tsx",
]) {
  const page = fs.readFileSync(pagePath, "utf8")
  assert.match(page, /creditQuantity: bookingType === "single" \? creditQuantity : undefined/)
  assert.match(page, /basePrice \* creditQuantity/)
}

const checkoutPanel = fs.readFileSync(
  "src/components/booking/booking-checkout-panel.tsx",
  "utf8"
)
assert.match(checkoutPanel, /How many class credits\?/)
assert.match(checkoutPanel, /Increase class credits/)

console.log("Credit purchase quantity logic passed")
