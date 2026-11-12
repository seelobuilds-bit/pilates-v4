const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const { resolveAndroidRelease } = require('../android-release-config.cjs')
const mobile = path.resolve(__dirname, '../..')
const cache = new Map()
function loadTs(relative) {
  const file = path.resolve(mobile, relative)
  if (cache.has(file)) return cache.get(file).exports
  const mod = new Module(file, module)
  cache.set(file, mod)
  mod.require = (id) => id.startsWith('.') ? loadTs(path.resolve(path.dirname(file), id + '.ts')) : require(id)
  mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file)
  return mod.exports
}
const { bookingUsesCredit, purchaseConsent } = loadTs('src/lib/client-booking.ts')
const { validateRegistration } = loadTs('src/lib/registration.ts')
const { resolveNativeCheckout, checkoutNavigationAction } = loadTs('src/lib/native-checkout.ts')
const { planCadenceLabel, planCreditLabel, planCancellationText } = loadTs('src/lib/client-plans.ts')
const { confirmBookingCheckout } = loadTs('src/lib/confirm-booking-checkout.ts')

test('each studio has its verified identity and separate Expo project', () => {
  const reformed = resolveAndroidRelease({ ANDROID_STUDIO: 'reformed' })
  const riverflow = resolveAndroidRelease({ ANDROID_STUDIO: 'riverflow' })
  assert.equal(reformed.package, 'com.reformedpilates.app')
  assert.equal(riverflow.package, 'com.riverflowpilates.app')
  assert.notEqual(reformed.expoProjectId, riverflow.expoProjectId)
  for (const release of [reformed, riverflow]) {
    assert.equal(release.baseURL, 'https://www.thecurrent.app')
    assert.ok(fs.existsSync(path.resolve(mobile, release.icon)))
  }
})

test('a release rejects another tenant, staging URL, package or studio override', () => {
  for (const conflict of [
    { EXPO_PUBLIC_STUDIO_SUBDOMAIN: 'riverflow' }, { EXPO_PUBLIC_API_BASE_URL: 'https://staging.example.com' },
    { ANDROID_PACKAGE: 'com.other.app' }, { EXPO_PUBLIC_ALLOW_SUBDOMAIN_OVERRIDE: '1' },
  ]) assert.throws(() => resolveAndroidRelease({ ANDROID_STUDIO: 'reformed', ...conflict }), /conflicts/)
  assert.throws(() => resolveAndroidRelease({ ANDROID_STUDIO: 'typo' }), /Unknown/)
  assert.equal(resolveAndroidRelease({}), null)
  assert.equal(resolveAndroidRelease({ ANDROID_STUDIO: 'none' }), null)
})

test('a future credit requires an exact membership plan and server booking permission', () => {
  const session = { classType: { price: 20 }, canBook: true, availableCredits: 0 }
  assert.equal(bookingUsesCredit({ ...session, futureMembershipCreditAvailable: true }), false)
  assert.equal(bookingUsesCredit({ ...session, futureMembershipPlanId: 'plan_exact' }), true)
  assert.equal(bookingUsesCredit({ ...session, availableCredits: 1 }), true)
  assert.equal(bookingUsesCredit({ ...session, availableCredits: 1, canBook: false }), false)
  assert.equal(bookingUsesCredit({ ...session, availableCredits: 1, classType: { price: 0 } }), false)
})

test('customer saved-card consent is separate from recurring authority', () => {
  const option = { recurring: false, autoRenewAvailable: false, customerSavedMethodAvailable: true }
  assert.deepEqual(purchaseConsent(option, false), { autoRenew: false, recurringConsentAccepted: false, savePaymentMethod: true })
  assert.deepEqual(purchaseConsent({ ...option, recurring: true }, false), { autoRenew: false, recurringConsentAccepted: true, savePaymentMethod: false })
  assert.deepEqual(purchaseConsent({ ...option, autoRenewAvailable: true }, true), { autoRenew: true, recurringConsentAccepted: true, savePaymentMethod: false })
  assert.equal(purchaseConsent(option, true).autoRenew, false)
  assert.equal(purchaseConsent({ ...option, customerSavedMethodAvailable: false }, false).savePaymentMethod, false)
})

const checkout = {
  version: 1, checkoutId: 'checkout_test_123', purpose: 'BOOKING', provider: 'STRIPE', status: 'REQUIRES_ACTION',
  amount: { minor: 2000, currency: 'EUR' },
  presentation: { kind: 'NATIVE_STRIPE', clientSecret: 'fixture-only', publishableKey: 'pk_test_fixture', merchantDisplayName: 'Test Studio', customerId: 'customer_fixture', customerSessionClientSecret: 'session_fixture', stripeAccountId: 'account_fixture' },
}
const resolve = (envelope) => resolveNativeCheckout(envelope, 'BOOKING', 'payment_fixture', 'https://www.thecurrent.app')
test('native checkout keeps the exact server account, customer and amount', () => {
  const result = resolve(checkout)
  assert.equal(result.kind, 'stripe')
  assert.equal(result.paymentSheet.amount, 2000)
  assert.equal(result.paymentSheet.connectedAccountId, 'account_fixture')
  assert.equal(result.paymentSheet.customerSessionClientSecret, 'session_fixture')
})
test('unsupported or incomplete native checkout fails closed', () => {
  for (const change of [{ provider: 'MOLLIE' }, { purpose: 'STORE_ORDER' }, { version: 2 }, { checkoutId: '../other' }, { amount: null }, { amount: { minor: -1, currency: 'EUR' } }, { presentation: { kind: 'NATIVE_STRIPE' } }]) assert.throws(() => resolve({ ...checkout, ...change }))
})
test('terminal failure and manual review never open another payment sheet', () => {
  for (const status of ['FAILED', 'CANCELED', 'MANUAL_REVIEW', 'UNKNOWN']) assert.throws(() => resolve({ ...checkout, status }))
  for (const status of ['PROCESSING', 'SUCCEEDED']) assert.deepEqual(resolve({ ...checkout, status }), { kind: 'confirm' })
})
test('embedded fields require the application backend origin and HTTPS', () => {
  const embedded = { ...checkout, provider: 'MOLLIE', presentation: { kind: 'EMBEDDED_WEB' }, presentUrl: 'https://www.thecurrent.app/payments/checkouts/test', statusUrl: 'https://www.thecurrent.app/api/payments/status' }
  assert.equal(resolve(embedded).kind, 'web')
  for (const presentUrl of ['http://www.thecurrent.app/payments/test', 'https://other.example/payments/test', 'https://user:password@www.thecurrent.app/checkout']) assert.throws(() => resolve({ ...embedded, presentUrl }))
  assert.throws(() => resolve({ ...embedded, statusUrl: 'https://other.example/status' }))
})
test('checkout return signals trigger confirmation, never prove success', () => {
  assert.equal(checkoutNavigationAction('current-checkout://complete'), 'finish')
  assert.equal(checkoutNavigationAction('https://www.thecurrent.app/return?provider_checkout_status=failed'), 'finish')
  assert.equal(checkoutNavigationAction('https://provider.example/3ds'), 'allow')
  for (const url of ['http://example.com', 'javascript:alert(1)', 'file:///etc/passwd', 'intent://test']) assert.equal(checkoutNavigationAction(url), 'block')
})
test('registration validates passwords and keeps marketing opt-in optional', () => {
  const request = { firstName: 'Test', lastName: 'Client', email: 'test@example.com', phone: '', password: 'test-password', marketingEmailOptIn: false, marketingSmsOptIn: false }
  assert.equal(validateRegistration(request, request.password), null)
  assert.match(validateRegistration(request, 'different'), /do not match/)
  assert.match(validateRegistration({ ...request, password: 'short' }, 'short'), /8 characters/)
  assert.match(validateRegistration({ ...request, marketingSmsOptIn: true }, request.password), /phone number/)
})
test('memberships show actual periods, remaining credits and payment issues', () => {
  const plan = { kind: 'MEMBERSHIP', status: 'active', billingInterval: 'month', billingIntervalCount: 2, remainingCredits: 0, currentIntervalCreditAllowance: 8 }
  assert.equal(planCadenceLabel(plan), 'Renews every 2 months')
  assert.equal(planCreditLabel(plan), '0 of 8 credits remaining')
  assert.match(planCancellationText(plan), /current billing period/)
  assert.equal(planCadenceLabel({ ...plan, failedBillingAt: '2026-09-14' }), 'Payment needs attention')
})

test('pending payment confirms only after canonical server success', async () => {
  let reads = 0
  let cleared = false
  await confirmBookingCheckout(async () => {
    reads += 1
    return { status: reads < 3 ? 'PROCESSING' : 'SUCCEEDED', success: reads >= 3 }
  }, async () => { cleared = true }, async () => {})
  assert.equal(reads, 3)
  assert.equal(cleared, false)
})
test('unknown payment outcome keeps the original attempt and never reports success', async () => {
  let reads = 0
  let cleared = false
  await assert.rejects(confirmBookingCheckout(async () => {
    reads += 1
    return { status: 'PROCESSING', success: false }
  }, async () => { cleared = true }, async () => {}), /Do not pay again/)
  assert.equal(reads, 5)
  assert.equal(cleared, false)
})
test('only known terminal failure clears the attempt; manual review keeps it', async () => {
  let cleared = false
  await assert.rejects(confirmBookingCheckout(async () => ({ status: 'MANUAL_REVIEW', success: false }), async () => { cleared = true }), /review/)
  assert.equal(cleared, false)
  await assert.rejects(confirmBookingCheckout(async () => ({ status: 'FAILED', success: false }), async () => { cleared = true }), /not completed/)
  assert.equal(cleared, true)
})

const { resolvePostLoginRoute, resolveActiveAppRouteRedirect } = loadTs('src/lib/auth-routing.ts')
test('customer cold launch and returning login open Bookings, preserving real deep links', () => {
  assert.equal(resolveActiveAppRouteRedirect(['(app)'], {role: 'CLIENT'}), '/(app)/schedule')
  assert.equal(resolveActiveAppRouteRedirect(['(app)', 'index'], {role: 'CLIENT'}), '/(app)/schedule')
  assert.equal(resolveActiveAppRouteRedirect(['(app)', 'schedule'], {role: 'CLIENT'}), null)
  assert.equal(resolvePostLoginRoute({role: 'CLIENT', pendingPushRoute: null, postLoginRoute: '/(app)'}), '/(app)/schedule')
  assert.equal(resolvePostLoginRoute({role: 'CLIENT', pendingPushRoute: null, postLoginRoute: null}), '/(app)/schedule')
  assert.equal(resolvePostLoginRoute({role: 'CLIENT', pendingPushRoute: '/(app)/inbox', postLoginRoute: '/(app)'}), '/(app)/inbox')
  assert.equal(resolveActiveAppRouteRedirect(['(app)'], {role: 'OWNER'}), null)
  assert.equal(resolvePostLoginRoute({role: 'TEACHER', pendingPushRoute: null, postLoginRoute: null}), '/(app)')
})

const { completeAccountDeletion } = loadTs('src/lib/account-deletion.ts')
test('deletion signs out only after the server confirms permanent deletion', async () => {
  let signedOut = 0
  const signOut = async () => { signedOut += 1 }
  await assert.rejects(completeAccountDeletion(async () => ({ success: false }), signOut))
  await assert.rejects(completeAccountDeletion(async () => ({ success: true }), signOut))
  await assert.rejects(completeAccountDeletion(async () => { throw new Error('offline') }, signOut))
  assert.equal(signedOut, 0)
  await completeAccountDeletion(async () => ({ success: true, deletedAt: '2026-09-14T12:00:00Z' }), signOut)
  assert.equal(signedOut, 1)
})

const { withQuery } = loadTs('src/lib/query-path.ts')
test('list filters reach the server with the URLSearchParams the app really runs on', () => {
  // Expo installs this implementation as the global on device; it has no `size`.
  const { URLSearchParams } = require(require.resolve('whatwg-url-without-unicode', { paths: [require.resolve('expo/package.json')] }))
  const search = new URLSearchParams()
  assert.equal(withQuery('/api/mobile/schedule', search), '/api/mobile/schedule')
  search.set('mode', 'all')
  search.set('from', '2026-10-05T23:00:00.000Z')
  assert.equal(withQuery('/api/mobile/schedule', search), '/api/mobile/schedule?mode=all&from=2026-10-05T23%3A00%3A00.000Z')
  const api = fs.readFileSync(path.resolve(mobile, 'src/lib/api.ts'), 'utf8')
  assert.doesNotMatch(api, /search\.size/)
})

test('the camera is optional, so Play still offers the app to devices without one', () => {
  const plugin = require('../with-optional-camera.cjs')
  const { addOptionalCameraFeatures } = plugin
  const sample = {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      'uses-permission': [{ $: { 'android:name': 'android.permission.CAMERA' } }],
      'uses-feature': [{ $: { 'android:name': 'android.hardware.camera', 'android:required': 'true' } }],
      application: [{ $: { 'android:name': '.MainApplication' } }],
    },
  }
  const result = addOptionalCameraFeatures(sample).manifest['uses-feature']
  const feature = (name) => result.filter((item) => item.$['android:name'] === name)
  assert.deepEqual(feature('android.hardware.camera'), [{ $: { 'android:name': 'android.hardware.camera', 'android:required': 'false' } }])
  assert.deepEqual(feature('android.hardware.camera.autofocus'), [{ $: { 'android:name': 'android.hardware.camera.autofocus', 'android:required': 'false' } }])
  // Running it twice changes nothing; a manifest with no features gets both.
  assert.equal(addOptionalCameraFeatures(sample).manifest['uses-feature'].length, 2)
  const bare = addOptionalCameraFeatures({ manifest: { $: {} } }).manifest['uses-feature']
  assert.deepEqual(bare.map((item) => [item.$['android:name'], item.$['android:required']]), [
    ['android.hardware.camera', 'false'],
    ['android.hardware.camera.autofocus', 'false'],
  ])
  assert.equal(typeof plugin, 'function')
  const config = fs.readFileSync(path.join(mobile, 'app.config.ts'), 'utf8')
  assert.match(config, /"\.\/scripts\/with-optional-camera\.cjs"/, 'the plugin is wired into the app config')
  assert.match(config, /"expo-image-picker",\s*\{[^}]*microphonePermission: false/, 'photos only: no microphone')
})
