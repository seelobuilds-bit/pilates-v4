// Buying a gift voucher in the app: what is offered, when Pay is ready, and the payment path. Run: pnpm test
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const mobile = path.resolve(__dirname, '../..')
function loadTs(relative) {
  const file = path.resolve(mobile, relative)
  const mod = new Module(file, module)
  mod.require = (id) => require(id)
  mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file)
  return mod.exports
}
const read = (relative) => fs.readFileSync(path.resolve(mobile, relative), 'utf8')
const logic = loadTs('src/components/member/gift-logic.ts')

const settings = { inApp: true, singleCredits: true, classPacks: true, personalMessage: true, claimExpiresAfterDays: null }
const entry = (id, bookingType, extra = {}) => ({
  id, location: { id: extra.locationId || 'loc-1', name: extra.locationName || 'Dublin' }, classType: { id: 'ct', name: 'Reformer', price: 20 },
  bookingOption: { id, bookingType, offerId: id, label: id, description: '', price: extra.price ?? 20, currency: 'EUR', credits: extra.credits ?? 1, recurring: bookingType === 'recurring', autoRenewAvailable: !!extra.autoRenewAvailable, isDefault: false },
})

test('in-app gifts only when the server says so; otherwise the booking page opens', () => {
  assert.equal(logic.inAppGiftSettings(undefined), null)
  assert.equal(logic.inAppGiftSettings({ giftVouchersEnabled: true }), null, 'older server: link out')
  assert.equal(logic.inAppGiftSettings({ giftVouchersEnabled: false, inAppGiftVouchers: settings }), null)
  assert.equal(logic.inAppGiftSettings({ giftVouchersEnabled: true, inAppGiftVouchers: { ...settings, singleCredits: false, classPacks: false } }), null)
  assert.deepEqual(logic.inAppGiftSettings({ giftVouchersEnabled: true, inAppGiftVouchers: settings }), settings)
})

test('only single credits and class packs the studio allows can be gifted', () => {
  const offers = [entry('member', 'recurring'), entry('intro', 'intro'), entry('ten', 'pack', { credits: 10, price: 150, autoRenewAvailable: true }), entry('one', 'single')]
  assert.deepEqual(logic.giftableOffers(settings, offers).map((o) => o.id), ['one', 'ten'])
  assert.deepEqual(logic.giftableOffers({ ...settings, singleCredits: false }, offers).map((o) => o.id), ['ten'])
  assert.deepEqual(logic.giftableOffers({ ...settings, classPacks: false }, offers).map((o) => o.id), ['one'])
  assert.deepEqual(logic.giftableOffers(null, offers), [])
})

test('the recipient must be complete before the summary', () => {
  const ok = { firstName: ' Jane ', lastName: 'Doe', email: ' Jane@Example.com ', message: '  Happy birthday ' }
  assert.equal(logic.giftRecipientProblem(ok, true), null)
  assert.deepEqual(logic.cleanGiftRecipient(ok, true), { firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', message: 'Happy birthday' })
  assert.equal(logic.cleanGiftRecipient(ok, false).message, '', 'no message when the studio does not allow one')
  assert.match(logic.giftRecipientProblem({ ...ok, firstName: ' ' }, true), /first name/)
  assert.match(logic.giftRecipientProblem({ ...ok, lastName: '' }, true), /last name/)
  assert.match(logic.giftRecipientProblem({ ...ok, email: 'jane@' }, true), /valid email/)
  assert.match(logic.giftRecipientProblem(ok, true, 'JANE@example.com'), /your own email/)
  assert.match(logic.giftRecipientProblem({ ...ok, message: 'x'.repeat(501) }, true), /500/)
  assert.equal(logic.giftRecipientProblem({ ...ok, message: 'x'.repeat(501) }, false), null)
})

test('one stable payment attempt per gift and recipient (a retry never charges twice)', () => {
  const who = { firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', message: '' }
  const key = logic.giftAttemptKey('user-1', 'offer-1', who)
  assert.match(key, /^gift\.[0-9a-f]{16}$/)
  assert.equal(logic.giftAttemptKey('user-1', 'offer-1', { ...who }), key)
  assert.notEqual(logic.giftAttemptKey('user-1', 'offer-1', { ...who, email: 'sam@example.com' }), key)
  assert.notEqual(logic.giftAttemptKey('user-1', 'offer-2', who), key)
  assert.notEqual(logic.giftAttemptKey('user-2', 'offer-1', who), key)
  assert.equal(logic.giftClaimWindowText(null), null)
  assert.equal(logic.giftClaimWindowText(90), 'They have 90 days to claim it.')
})

test('gifts pay through the booking page purchase route and the Shop payment code', () => {
  const api = read('src/lib/api.ts')
  assert.match(api, /purchaseFor: options\.gift \? "gift" : "self"/)
  assert.match(api, /giftRecipient: options\.gift/)
  assert.match(api, /autoRenew: options\.gift \? false : options\.autoRenew/)
  const hook = read('src/components/member/use-member-booking.tsx')
  // Packs and gifts share one purchase routine: the same call, card sheet / secure page and confirmation.
  // Since Dec 2026 it lives in src/lib/run-credit-purchase.ts, shared with the special offer screen.
  const run = read('src/lib/run-credit-purchase.ts')
  assert.equal((hook.match(/mobileApi\.purchaseCredits\(/g) || []).length, 0)
  assert.equal((run.match(/mobileApi\.purchaseCredits\(/g) || []).length, 1)
  assert.equal((run.match(/mobileApi\.confirmCreditPurchase\(/g) || []).length, 1)
  assert.match(hook, /runSharedCreditPurchase\(\{ token, present, presentCard \}/)
  assert.match(run, /gift \? "GIFT_CREDIT_PURCHASE" : "CREDIT_PURCHASE"/)
  assert.match(hook, /savePaymentMethod: false/)
  // Old behaviour kept: with nothing giftable in the app, the booking page opens.
  assert.match(hook, /if \(giftOffers\.length > 0\) \{ setGiftSheetOpen\(true\); return null \}/)
  assert.match(hook, /WebBrowser\.openBrowserAsync\(giftPage/)
  assert.match(read('src/lib/native-checkout.ts'), /"BOOKING" \| "CREDIT_PURCHASE" \| "GIFT_CREDIT_PURCHASE"/)
  assert.match(read('src/components/member/member-app.tsx'), /<GiftSheet \/>/)
})
