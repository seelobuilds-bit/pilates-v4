import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Code and offer limits (RRF-010): end dates, total uses, uses per customer and the very last use
// are enforced under a row lock; a full refund gives the use back; a late card confirmation still
// counts; and customers read a plain reason when a code can't be used. Paid gift vouchers stay
// separate from discount codes.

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
// eslint-disable-next-line @typescript-eslint/no-require-imports
const promotions = require("../../src/lib/promotions") as typeof import("../../src/lib/promotions")

assert.equal(promotions.describePromotionPurchaseTypes(["SINGLE"]), "drop-in classes")
assert.equal(promotions.describePromotionPurchaseTypes(["PACK", "SINGLE"]), "drop-in classes and class packs")
assert.equal(
  promotions.describePromotionPurchaseTypes(["MEMBERSHIP", "INTRO", "PACK", "SINGLE"]),
  "drop-in classes, the intro offer, class packs and memberships"
)

const source = read("src/lib/promotions.ts")
for (const message of [
  "This code isn't active at the moment.",
  "This code starts on ${formatPromotionDate(promotion.startsAt)}.",
  "This code ended on ${formatPromotionDate(promotion.endsAt)}.",
  "This code only works on ${describePromotionPurchaseTypes(promotion.appliesTo)}.",
  "This code can't be used at this location.",
  "This code can't be used for this class.",
  "This code has been fully used.",
  "You've already used this code.",
  "This code is only for your first booking.",
  "We don't recognise that code. Check it and try again.",
]) {
  assert.ok(source.includes(message), `customers should read: ${message}`)
}
assert.doesNotMatch(source, /redemption limit|Discount code not found|does not apply to the selected/, "old technical wording is gone")

// The last use: the code row is locked before counting, and holds that ran out are expired first.
assert.match(
  source,
  /FOR UPDATE`\)[\s\S]{0,700}status: "RESERVED",\s*reservationExpiresAt: \{ lte: now \},[\s\S]{0,300}assertUsageEligibility\(tx, lockedPromotion, input, now\)/
)
// Uses count paid ones and unexpired holds only.
assert.match(source, /\{ status: "REDEEMED" as const \},\s*\{ status: "RESERVED" as const, reservationExpiresAt: \{ gt: now \} \},/)

// A late card confirmation still counts as a use.
assert.match(source, /where: \{ paymentId, status: \{ in: \["RESERVED", "EXPIRED"\] \} \},\s*data: \{ status: "REDEEMED"/)

// A full refund gives the use back (codes and special offers), part refunds don't.
const refunds = read("src/lib/payment-refund-service.ts")
assert.match(
  refunds,
  /if \(aggregate\.paymentStatus === "REFUNDED"\) \{[\s\S]{0,800}await releasePromotionForFullyRefundedPayment\(tx, payment\.id\)\s*await releaseSpecialOfferForFullyRefundedPayment\(tx, payment\.id\)/
)
assert.match(source, /export async function releasePromotionForFullyRefundedPayment[\s\S]{0,200}where: \{ paymentId, status: "REDEEMED" \}/)

// Paid gift vouchers never take a discount code, and gift claims never touch codes.
assert.match(read("src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts"), /if \(promotionCode && purchaseFor === "gift"\)/)
assert.doesNotMatch(read("src/lib/gift-credit-purchases.ts"), /promotion/i)

console.log("Code and offer limit logic passed")
