// The app's own special offer screen and scanned discount codes (Dec 2026). Run: pnpm test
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
const links = loadTs('src/lib/incoming-links.ts')
const logic = loadTs('src/components/member/special-offer-logic.ts')
const token = 'SP7hjIUKy8uEAq4U3UaqG54o'
const hosts = links.incomingLinkHosts('https://staging.thecurrent.app')
const parse = (value) => links.parseIncomingLink(value, { studioSubdomain: 'reformed', hosts })

test('offer links open the offer screen; QR codes still work; everything else is left alone', () => {
  assert.deepEqual(parse(`https://www.thecurrent.app/reformed/offer/${token}`), { kind: 'offer', token, page: `https://www.thecurrent.app/reformed/offer/${token}` })
  assert.deepEqual(parse(`https://staging.thecurrent.app/reformed/book?utm_source=qr&offer=${token}`),
    { kind: 'offer', token, page: `https://staging.thecurrent.app/reformed/book?utm_source=qr&offer=${token}` })
  assert.deepEqual(parse('https://www.thecurrent.app/reformed/q/qafr2xkm'), { kind: 'qr', code: 'qafr2xkm' })
  assert.equal(parse('https://www.thecurrent.app/reformed/book?offer=short'), null)
  assert.equal(parse(`https://www.thecurrent.app/riverflow/offer/${token}`), null)
  assert.equal(parse(`https://evil.example/reformed/offer/${token}`), null)
  assert.equal(parse('https://www.thecurrent.app/reformed/book'), null)
})

const response = {
  offer: { id: 'offer_1', token, name: 'QA test: 3 classes', description: null, imageUrl: null, credits: 3, validityDays: 30, unlimited: false,
    whatYouGet: '3 classes to use within 30 days', buyInApp: true, newClientsOnly: true, sentToOnly: false, terms: ['One per person.'], state: 'LIVE', stateMessage: null },
  studio: { name: 'Reformed', primaryColor: '#111111', logoUrl: null },
  locations: [
    { id: 'loc_1', name: 'Donegal', address: 'Main St', classTypeId: 'ct_1', price: { amountMinor: 500, amount: 5, currency: 'eur', label: '€5.00' } },
    { id: 'loc_2', name: 'Enniskillen', address: '', classTypeId: 'ct_2', price: { amountMinor: 800, amount: 8, currency: 'gbp', label: '£8.00' } },
  ],
  viewer: { signedIn: true, role: 'CLIENT', canBuy: true, reason: null }, native: true, action: 'BUY', message: null, webUrl: null,
}

test('shown natively only when the new member look is on', () => {
  assert.equal(logic.showsOfferNatively(response), true)
  assert.equal(logic.showsOfferNatively({ ...response, native: false }), false)
  assert.equal(logic.showsOfferNatively({ ...response, action: 'SOMETHING_NEW' }), false, 'an unknown answer falls back to the web page')
  assert.equal(logic.showsOfferNatively(null), false)
})

test('the offer is bought as a one-off pack at the chosen location', () => {
  const entry = logic.offerPurchaseEntry(response.offer, response.locations[1])
  assert.equal(entry.bookingOption.bookingType, 'pack')
  assert.equal(entry.bookingOption.offerId, 'special-offer:offer_1')
  assert.equal(entry.bookingOption.recurring, false)
  assert.equal(entry.bookingOption.autoRenewAvailable, false)
  assert.equal(entry.bookingOption.customerSavedMethodAvailable, false)
  assert.deepEqual(entry.location, { id: 'loc_2', name: 'Enniskillen' })
  assert.equal(entry.classType.id, 'ct_2')
  assert.equal(logic.offerPurchaseEntry(response.offer, { ...response.locations[0], classTypeId: null }), null)
  assert.equal(logic.offerPriceText(response.locations, null), '€5.00 to £8.00')
  assert.equal(logic.offerPriceText(response.locations, 'loc_2'), '£8.00')
})

test('a scanned code is checked against the Shop purchase', () => {
  const entry = { id: 'p', location: { id: 'loc', name: 'Donegal' }, classType: { id: 'ct', name: 'Reformer', price: 20 },
    bookingOption: { id: 'p', bookingType: 'pack', offerId: 'pack-5', label: '5', description: '', price: 62.5, currency: 'eur', credits: 5, recurring: false, autoRenewAvailable: false, isDefault: true } }
  assert.deepEqual(logic.discountPreviewBody('LEAFLET10', entry), { code: 'LEAFLET10', bookingType: 'pack', locationId: 'loc', classTypeId: 'ct', currency: 'eur', subtotalMinor: 6250, checkout: 'credits' })
  assert.equal(logic.discountPreviewBody(null, entry), null)
  assert.equal(logic.fromMinorUnits(5625, 'eur'), 56.25)
  assert.match(logic.newDiscountAttemptId(), /^[A-Za-z0-9_-]{8,100}$/)
  assert.equal(logic.heldOfferStillWanted(Date.now() - 1000), true)
  assert.equal(logic.heldOfferStillWanted(Date.now() - 3 * 60 * 60 * 1000), false)
  assert.equal(logic.purchaseAttemptKey('u', 'x'), 'credit.0075003a0078', 'the Shop key is unchanged')
})

test('one payment path: the Shop, gifts and the offer screen all use run-credit-purchase', () => {
  const run = read('src/lib/run-credit-purchase.ts')
  assert.match(run, /mobileApi\.purchaseCredits\(/)
  assert.match(run, /mobileApi\.confirmCreditPurchase\(/)
  assert.match(read('src/components/member/use-member-booking.tsx'), /runSharedCreditPurchase\(/)
  const screen = read('src/components/member/special-offer-screen.tsx')
  assert.match(screen, /runCreditPurchase\(/)
  assert.match(screen, /specialOfferToken: offer\.token/)
  assert.match(screen, /autoRenew: false, recurringConsentAccepted: false, savePaymentMethod: false/)
  const api = read('src/lib/api.ts')
  assert.match(api, /create-credit-purchase-intent/)
  assert.match(api, /specialOfferToken: options\.gift \? undefined : options\.extras\?\.specialOfferToken/)
  const hook = read('src/hooks/use-incoming-links.ts')
  assert.match(hook, /MEMBER_QR_SCREENS = \["class", "schedule", "offer", "discount"\]/)
  assert.match(hook, /STAFF_QR_SCREENS = \["offer"\]/)
  assert.match(read('app/_layout.tsx'), /<SpecialOfferHost \/>/)
})
