import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Free-class voucher codes (RF-CALL-01): a code worth the whole price of a drop-in class books it
// with no payment, in the same transaction as the booking, and a per-code option decides whether a
// timely cancellation gives the use back. There is no per-studio switch (Charlie, 25 Sep 2026).

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(request: string, parent: unknown, isMain: boolean, options?: unknown) {
  return originalResolveFilename.call(this, request.startsWith("@/") ? join(root, "src", request.slice(2)) : request, parent, isMain, options)
}
/* eslint-disable @typescript-eslint/no-require-imports */
const promotions = require("../../src/lib/promotions") as typeof import("../../src/lib/promotions")
const promotionAdmin = require("../../src/lib/promotion-admin") as typeof import("../../src/lib/promotion-admin")
/* eslint-enable @typescript-eslint/no-require-imports */

const voucher = { discountType: "AMOUNT_OFF" as const, percentOff: null, amountOffMinor: 2500 }

// A €25 voucher makes a €25 drop-in free, and a €20 one (the discount is capped at the price).
assert.deepEqual(promotions.calculatePromotionDiscount({ ...voucher, subtotalMinor: 2500, allowFree: true }), {
  discountAmountMinor: 2500,
  finalAmountMinor: 0,
})
assert.deepEqual(promotions.calculatePromotionDiscount({ ...voucher, subtotalMinor: 2000, allowFree: true }), {
  discountAmountMinor: 2000,
  finalAmountMinor: 0,
})
// On a €30 class it leaves €5 to pay, as before.
assert.deepEqual(promotions.calculatePromotionDiscount({ ...voucher, subtotalMinor: 3000, allowFree: true }), {
  discountAmountMinor: 2500,
  finalAmountMinor: 500,
})
// Leaving a few cents is still refused: card payments have a minimum.
assert.throws(
  () => promotions.calculatePromotionDiscount({ ...voucher, subtotalMinor: 2530, allowFree: true }),
  /below the minimum card payment/
)
// Packs, memberships, intro offers and credit purchases never become free.
assert.throws(
  () => promotions.calculatePromotionDiscount({ ...voucher, subtotalMinor: 2500 }),
  /below the minimum card payment/
)
// Percentage codes can't reach zero.
assert.equal(
  promotions.calculatePromotionDiscount({ discountType: "PERCENT_OFF", percentOff: 90, amountOffMinor: null, subtotalMinor: 2500, allowFree: true }).finalAmountMinor,
  250
)

// The bookings a free use covers are read back only from free-class metadata.
assert.deepEqual(promotions.freeClassPromotionBookingIds({ freeClass: true, bookingIds: ["b1", 7, "b2"] }), ["b1", "b2"])
assert.deepEqual(promotions.freeClassPromotionBookingIds({ bookingIds: ["b1"] }), [])
assert.deepEqual(promotions.freeClassPromotionBookingIds(null), [])

// The per-code option starts ticked and can be turned off.
const baseCode = { name: "Voucher cards", discountType: "AMOUNT_OFF", amountOffMajor: "25", currency: "eur", appliesTo: ["SINGLE"] }
assert.equal(promotionAdmin.parsePromotionAdminFields(baseCode).releaseOnFreeCancel, true)
assert.equal(promotionAdmin.parsePromotionAdminFields({ ...baseCode, releaseOnFreeCancel: false }).releaseOnFreeCancel, false)

// Only a class booking may preview a free class; buying credits with the same code cannot.
// Since Dec 2026 the check is shared by the booking page and the apps' Shop (promotion-preview-request.ts).
assert.match(read("src/app/api/booking/[subdomain]/promotions/validate/route.ts"), /previewPromotionForRequest\(/)
assert.match(read("src/lib/promotion-preview-request.ts"), /allowFreeClass: body\.checkout === "booking" && Number\(body\.places\) === 1,/)
const promotionLib = read("src/lib/promotions.ts")
assert.match(promotionLib, /return input\.allowFreeClass === true && input\.bookingType === "SINGLE"/)
for (const route of [
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts",
]) {
  assert.doesNotMatch(read(route), /allowFreeClass/, `${route} must never make a paid checkout free`)
}

// One use is exactly one place in one class, and that class's type and location are checked.
const bookRoute = read("src/app/api/booking/[subdomain]/book/route.ts")
assert.match(bookRoute, /freeClassPromotionCode &&\s*\(classSessionQuantities\.length !== 1 \|\| classSessionQuantities\[0\]\.quantity !== 1\)/)
const voucherLib = read("src/lib/free-class-voucher.ts")
assert.match(voucherLib, /if \(input\.seats\.length !== 1 \|\| input\.seats\[0\]\.quantity !== 1\) \{\s*throw new PromotionError\("ONE_PLACE_ONLY"/)
assert.match(voucherLib, /locationId: input\.location\.id,\s*classTypeId: input\.classTypeId,/)
for (const page of ["src/app/(booking)/[subdomain]/book/page.tsx", "src/app/(booking)/[subdomain]/embed/page.tsx"]) {
  const source = read(page)
  assert.match(source, /checkout: checkoutIntent,\s*places: creditUseCount,/, `${page} tells the code check how many places are booked`)
  assert.match(source, /!effectiveUseCredit && creditUseCount === 1 && appliedPromotion\?\.finalAmountMinor === 0/, `${page} only books free for one place`)
}

// The direct booking route reserves and uses the code inside its own booking transaction, so a
// failed booking (full class, already booked) never keeps the use.
const transactionStart = bookRoute.indexOf("const decision = await db.$transaction(async (tx) => {")
assert.ok(transactionStart > 0)
assert.ok(bookRoute.indexOf("await reserveFreeClassVoucherForBooking(tx, {") > transactionStart)
assert.ok(bookRoute.indexOf("await redeemFreeClassPromotion(tx, {") > bookRoute.indexOf("bookings.push(booking)"))
assert.match(read("src/lib/free-class-voucher.ts"), /reserveFreeClassPromotionInTransaction\(tx, \{/)
assert.match(promotionLib, /reservation\.finalAmountMinor !== 0[\s\S]{0,120}PAYMENT_STILL_DUE/)
assert.match(promotionLib, /export async function reservePromotionForCheckout[\s\S]{0,200}reservePromotionInTransaction\(tx, input\)/)
assert.match(promotionLib, /SELECT id FROM "Promotion" WHERE id = \$\{promotion\.id\} FOR UPDATE/, "the last use is still locked")

// Cancellations: the customer's own cancellation gives the use back only when in time and the code
// allows it; the studio removing them or cancelling the class always does.
for (const route of [
  "src/app/api/booking/[subdomain]/my-bookings/[bookingId]/route.ts",
  "src/app/api/mobile/schedule/cancel/route.ts",
]) {
  const source = read(route)
  assert.match(source, /releaseFreeClassPromotionForCancelledBooking\(tx, \{[\s\S]{0,160}kind: "CLIENT",\s*cancelledInTime: currentOutcome\.cancellationType === "FREE",/, route)
  assert.match(source, /You can use the code \$\{cancellationResult\.releasedFreeClassCode\} again\./, route)
}
assert.match(read("src/lib/staff-booking-cancellation.ts"), /kind: "STAFF",\s*cancelledInTime: true,/)
assert.match(read("src/lib/class-session-cancellation.ts"), /kind: "CLASS_CANCELLED",\s*cancelledInTime: true,/)
assert.match(promotionLib, /input\.kind === "CLIENT" && \(!input\.cancelledInTime \|\| !redemption\.promotion\.releaseOnFreeCancel\)/)

// The staff form shows the option.
assert.match(read("src/components/studio/offers/discount-codes-section.tsx"), /Give the use back if a free booking is cancelled in time/)

console.log("Free-class voucher logic passed")
