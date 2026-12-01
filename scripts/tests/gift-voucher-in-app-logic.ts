// Gift vouchers bought inside the phone apps (Dec 2026). The apps must pay through the booking
// page's own gift purchase (create-credit-purchase-intent with purchaseFor "gift", then
// confirm-credit-purchase), so the charge, gift code, emails, reports and webhooks are the web's.
// Run: pnpm test:gifts:in-app
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { parseGiftCreditConfig } from "../../src/lib/gift-credit-config"
import { appGiftVoucherSettings, isAppGiftableOffer } from "../../src/lib/gift-voucher-app-settings"

const root = path.resolve(__dirname, "../..")
const read = (relative: string) => readFileSync(path.join(root, relative), "utf8")

// 1. What the server tells the apps.
assert.equal(appGiftVoucherSettings(parseGiftCreditConfig(null)), null, "gifts off: apps keep the link")
assert.equal(
  appGiftVoucherSettings(parseGiftCreditConfig({ enabled: true, allowSingleCredits: false, allowClassPacks: false })),
  null,
  "nothing giftable: no in-app gifts"
)
assert.deepEqual(
  appGiftVoucherSettings(parseGiftCreditConfig({ enabled: true, allowSingleCredits: false, allowPersonalMessage: false, claimExpiresAfterDays: 90 })),
  { inApp: true, singleCredits: false, classPacks: true, personalMessage: false, claimExpiresAfterDays: 90 }
)

// 2. The same giftable rule the purchase route enforces.
const all = parseGiftCreditConfig({ enabled: true })
assert.equal(isAppGiftableOffer(all, { bookingType: "single" }), true)
assert.equal(isAppGiftableOffer(all, { bookingType: "pack" }), true)
assert.equal(isAppGiftableOffer(all, { bookingType: "pack", recurring: true }), false)
assert.equal(isAppGiftableOffer(all, { bookingType: "intro" }), false)
assert.equal(isAppGiftableOffer(all, { bookingType: "recurring", recurring: true }), false)
assert.equal(isAppGiftableOffer(parseGiftCreditConfig({ enabled: false }), { bookingType: "pack" }), false)

// 3. The schedule route sends it next to the old flag (older apps ignore the new key).
const schedule = read("src/app/api/mobile/schedule/route.ts")
assert.match(schedule, /giftVouchersEnabled: giftSettings\.enabled/)
assert.match(schedule, /inAppGiftVouchers: appGiftVoucherSettings\(giftSettings\)/)

// 4. The purchase route still owns every gift rule and accepts only a signed-in member.
const purchase = read("src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts")
assert.match(purchase, /resolveCreditPurchaseClientIdentity\(request/)
assert.match(purchase, /isGiftableCreditMode\(giftConfig, bookingType\)/)
assert.match(purchase, /Recurring and introductory offers cannot be gifted/)
assert.match(purchase, /Discount codes are not available for gift purchases/)
assert.match(purchase, /normalizeGiftEmail\(recipient\?\.email\)/)
assert.match(purchase, /Use the normal credit purchase option when buying for yourself/)
const auth = read("src/lib/credit-purchase-client-auth.ts")
assert.match(auth, /decoded\.actorType !== "CLIENT"/, "only a member token may buy")
assert.match(auth, /decoded\.studioSubdomain !== expected\.studioSubdomain/, "and only at its own studio")

// 5. Both apps call that same route with purchaseFor "gift" and the recipient, never a new charge path.
const androidApi = read("mobile/src/lib/api.ts")
assert.match(androidApi, /create-credit-purchase-intent/)
assert.match(androidApi, /purchaseFor: options\.gift \? "gift" : "self"/)
assert.match(androidApi, /giftRecipient: options\.gift/)
const iosClient = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeFeatureClient.swift")
assert.match(iosClient, /public func purchaseGiftCredits\(/)
assert.match(iosClient, /purchaseFor: "gift",/)
assert.match(iosClient, /giftRecipient: recipient/)
assert.equal((iosClient.match(/create-credit-purchase-intent/g) || []).length, 2, "packs and gifts, one route")
for (const file of [
  "mobile/src/components/member/gift-sheet.tsx",
  "mobile/src/components/member/gift-logic.ts",
  "ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/MemberGiftSheet.swift",
]) {
  const text = read(file)
  assert.doesNotMatch(text, /\/api\//, `${file} must not call the server itself`)
  assert.doesNotMatch(text, /stripe\.|paymentIntents|clientSecret/i, `${file} must not touch card payments`)
}

console.log("Gift vouchers in the apps: logic passed")
