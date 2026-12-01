import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// QR codes for leaflets, posters and events (Tommy call, 15 Oct 2026): where a scan goes, what the
// staff form accepts, how scans and sign-ups are remembered, and the wiring that keeps checkout
// untouched (a scan only opens the booking page with the studio's own discount code in the link).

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
const qr = require("../../src/lib/qr-code-logic") as typeof import("../../src/lib/qr-code-logic")
const registry = require("../../src/lib/studio-features/registry") as typeof import("../../src/lib/studio-features/registry")
const layout = require("../../src/lib/email-layout") as typeof import("../../src/lib/email-layout")
const appLinks = require("../../src/lib/app-links") as typeof import("../../src/lib/app-links")
/* eslint-enable @typescript-eslint/no-require-imports */

// Short codes: eight characters a person can't misread (no 0/o, 1/l/i), and nothing else is accepted.
for (let index = 0; index < 200; index += 1) {
  const code = qr.createQrShortCode()
  assert.match(code, /^[2-9a-hjkmnp-z]{8}$/)
  assert.equal(qr.normalizeQrShortCode(code), code)
}
assert.equal(qr.normalizeQrShortCode(" K7Q2MXP4 "), "k7q2mxp4")
assert.equal(qr.normalizeQrShortCode("k7q2mxp"), null)
assert.equal(qr.normalizeQrShortCode("k7q2mxp0"), null)
assert.equal(qr.normalizeQrShortCode("../admin"), null)
assert.equal(qr.normalizeQrShortCode(42), null)

// Visitor ids are random, cookie-safe and checked before use.
const visitor = qr.newQrVisitorId()
assert.equal(qr.normalizeQrVisitorId(visitor), visitor)
assert.equal(qr.normalizeQrVisitorId("x; Path=/"), null)
assert.equal(qr.qrAttributionCookieName("studio_2fa9d0ecdf918d1be82b6a"), "cqr_studio_2fa9d0ecdf918d1be82b6a")
assert.equal(qr.qrAttributionCookieName("bad;id="), "cqr_badid")

// Devices and link previews.
assert.equal(qr.qrScanDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"), "ios")
assert.equal(qr.qrScanDevice("Mozilla/5.0 (Linux; Android 15; Pixel 9)"), "android")
assert.equal(qr.qrScanDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)"), "other")
assert.equal(qr.isLinkPreviewAgent("WhatsApp/2.24"), true)
assert.equal(qr.isLinkPreviewAgent("facebookexternalhit/1.1"), true)
assert.equal(qr.isLinkPreviewAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari"), false)

// App download links may only go to the real stores, over https.
assert.equal(qr.cleanAppStoreUrl("https://apps.apple.com/ie/app/reformed/id123", "ios"), "https://apps.apple.com/ie/app/reformed/id123")
assert.equal(qr.cleanAppStoreUrl("https://play.google.com/store/apps/details?id=com.reformed", "android"), "https://play.google.com/store/apps/details?id=com.reformed")
assert.equal(qr.cleanAppStoreUrl("https://play.google.com/store/apps/details?id=x", "ios"), null)
assert.equal(qr.cleanAppStoreUrl("http://apps.apple.com/app/id1", "ios"), null)
assert.equal(qr.cleanAppStoreUrl("https://apps.apple.com.evil.example/app", "ios"), null)
assert.equal(qr.cleanAppStoreUrl("javascript:alert(1)", "ios"), null)

// Where a scan goes.
const base = {
  subdomain: "reformed",
  destination: "BOOKING_PAGE" as const,
  stopped: false,
  device: "ios" as const,
  locationId: "loc_donegal",
  event: null,
  offerLinkToken: null,
  promotionCode: "LEAFLET10",
  iosAppUrl: null,
  androidAppUrl: null,
  shortCode: "k7q2mxp4",
}
const target = (overrides: Partial<typeof base> | Record<string, unknown>) => new URL(qr.resolveQrTarget({ ...base, ...overrides } as Parameters<typeof qr.resolveQrTarget>[0]), "https://www.thecurrent.app")

let url = target({})
assert.equal(url.pathname, "/reformed/book")
assert.equal(url.searchParams.get("location"), "loc_donegal")
assert.equal(url.searchParams.get("promo"), "LEAFLET10")
assert.equal(url.searchParams.get("utm_source"), "qr")
assert.equal(url.searchParams.get("utm_campaign"), "k7q2mxp4")

// A paused or deleted code opens the plain booking page: no discount, no location.
url = target({ stopped: true })
assert.equal(url.pathname, "/reformed/book")
assert.equal(url.searchParams.get("promo"), null)
assert.equal(url.searchParams.get("location"), null)

// An expired discount code is simply left out.
url = target({ promotionCode: null })
assert.equal(url.searchParams.get("promo"), null)

// An event opens that class with its signed link and the discount; after the event, the booking page.
url = target({ destination: "EVENT", event: { classSessionId: "cs_retreat", linkCode: "a".repeat(32) } })
assert.equal(url.searchParams.get("classSessionId"), "cs_retreat")
assert.equal(url.searchParams.get("link"), "a".repeat(32))
assert.equal(url.searchParams.get("promo"), "LEAFLET10")
assert.equal(url.searchParams.get("location"), null)
url = target({ destination: "EVENT", event: null })
assert.equal(url.pathname, "/reformed/book")
assert.equal(url.searchParams.get("classSessionId"), null)
assert.equal(url.searchParams.get("location"), null)

// A special offer opens the offer link and never carries a discount code (offers don't take one).
url = target({ destination: "SPECIAL_OFFER", offerLinkToken: "SP7hjIUKy8uEAq4U3UaqG54o" })
assert.equal(url.searchParams.get("offer"), "SP7hjIUKy8uEAq4U3UaqG54o")
assert.equal(url.searchParams.get("promo"), null)
url = target({ destination: "SPECIAL_OFFER", offerLinkToken: null })
assert.equal(url.searchParams.get("offer"), null)

// App downloads: each phone to its own store; anything else to the booking page.
const apps = { destination: "APP_DOWNLOAD", iosAppUrl: "https://apps.apple.com/app/id1", androidAppUrl: "https://play.google.com/store/apps/details?id=x" }
assert.equal(qr.resolveQrTarget({ ...base, ...apps, device: "ios" } as Parameters<typeof qr.resolveQrTarget>[0]), "https://apps.apple.com/app/id1")
assert.equal(qr.resolveQrTarget({ ...base, ...apps, device: "android" } as Parameters<typeof qr.resolveQrTarget>[0]), "https://play.google.com/store/apps/details?id=x")
url = target({ ...apps, device: "other" })
assert.equal(url.pathname, "/reformed/book")
assert.equal(url.searchParams.get("promo"), null)
url = target({ ...apps, device: "android", androidAppUrl: null })
assert.equal(url.pathname, "/reformed/book")

// The staff form.
const scope = { locationIds: ["loc_donegal"], eventSessionIds: ["cs_retreat"], specialOfferIds: ["offer_1"], promotionIds: ["promo_1"] }
const parsed = qr.parseQrCodeForm({ name: "  Leaflets:   cafés ", destination: "BOOKING_PAGE", locationId: "loc_donegal", promotionId: "promo_1", classSessionId: "cs_retreat", specialOfferId: "offer_1" }, scope)
assert.equal(parsed.name, "Leaflets: cafés")
assert.equal(parsed.locationId, "loc_donegal")
assert.equal(parsed.promotionId, "promo_1")
assert.equal(parsed.classSessionId, null, "fields for another destination are cleared")
assert.equal(parsed.specialOfferId, null)
assert.equal(parsed.emailCodeOnSignup, true, "emailing the code is on by default")
assert.equal(qr.parseQrCodeForm({ name: "A", destination: "BOOKING_PAGE", promotionId: "promo_1", emailCodeOnSignup: false }, scope).emailCodeOnSignup, false)
assert.equal(qr.parseQrCodeForm({ name: "A", destination: "BOOKING_PAGE" }, scope).emailCodeOnSignup, false, "nothing to email without a code")

const offerCode = qr.parseQrCodeForm({ name: "Offer", destination: "SPECIAL_OFFER", specialOfferId: "offer_1", promotionId: "promo_1" }, scope)
assert.equal(offerCode.promotionId, null, "special offers never carry a discount code")
const eventCode = qr.parseQrCodeForm({ name: "Retreat", destination: "EVENT", classSessionId: "cs_retreat", promotionId: "promo_1", locationId: "loc_donegal" }, scope)
assert.equal(eventCode.locationId, null)
assert.equal(eventCode.promotionId, "promo_1")
const appCode = qr.parseQrCodeForm({ name: "App", destination: "APP_DOWNLOAD", iosAppUrl: "https://apps.apple.com/app/id1", promotionId: "promo_1" }, scope)
assert.equal(appCode.promotionId, null)
assert.equal(appCode.androidAppUrl, null)

const refuses = (body: Record<string, unknown>, pattern: RegExp) =>
  assert.throws(() => qr.parseQrCodeForm(body, scope), (error: unknown) => error instanceof qr.QrCodeInputError && pattern.test(error.message))
refuses({ destination: "BOOKING_PAGE" }, /name/)
refuses({ name: "x".repeat(81), destination: "BOOKING_PAGE" }, /80 characters/)
refuses({ name: "A", destination: "SOMEWHERE" }, /where the QR code goes/)
refuses({ name: "A", destination: "BOOKING_PAGE", locationId: "loc_other_studio" }, /your locations/)
refuses({ name: "A", destination: "BOOKING_PAGE", promotionId: "promo_other_studio" }, /discount codes/)
refuses({ name: "A", destination: "EVENT" }, /Choose the event/)
refuses({ name: "A", destination: "EVENT", classSessionId: "cs_other" }, /upcoming events/)
refuses({ name: "A", destination: "SPECIAL_OFFER", specialOfferId: "offer_other" }, /special offers/)
refuses({ name: "A", destination: "APP_DOWNLOAD" }, /App Store link/)
refuses({ name: "A", destination: "APP_DOWNLOAD", iosAppUrl: "https://example.com/app" }, /App Store address/)
refuses({ name: "A", destination: "APP_DOWNLOAD", androidAppUrl: "https://example.com/app" }, /Google Play address/)

// Scans that open the studio's own app (November 2026). The app shows one class or the timetable
// itself; offers, discount codes and other studios' codes open the web page, so nothing is lost.
const allScreens = qr.parseQrAppScreens(["class", "schedule"])
assert.deepEqual([...qr.parseQrAppScreens("class, schedule,offers")], ["class", "schedule"])
assert.equal(qr.parseQrAppScreens(42).size, 0)
const appOpen = (overrides: Record<string, unknown>, app: { subdomain: string; screens: ReadonlySet<import("../../src/lib/qr-code-logic").QrAppScreen> } = { subdomain: "reformed", screens: allScreens }) =>
  qr.resolveQrAppOpen({ ...base, promotionCode: null, ...overrides } as Parameters<typeof qr.resolveQrAppOpen>[0], app)
const retreat = { classSessionId: "cs_retreat", linkCode: "a".repeat(32), startsAt: "2026-11-21T10:00:00.000Z" }
assert.deepEqual(appOpen({ destination: "EVENT", event: retreat }), { open: "class", classSessionId: "cs_retreat", startsAt: "2026-11-21T10:00:00.000Z" })
assert.deepEqual(appOpen({}), { open: "schedule", locationId: "loc_donegal" })
assert.deepEqual(appOpen({ stopped: true }), { open: "schedule", locationId: null })
assert.deepEqual(appOpen({ destination: "APP_DOWNLOAD" }), { open: "schedule", locationId: null })
assert.deepEqual(appOpen({ destination: "EVENT", event: null }), { open: "schedule", locationId: null }, "after the event, the timetable")
assert.deepEqual(appOpen({ destination: "SPECIAL_OFFER", offerLinkToken: "SP7hjIUKy8uEAq4U3UaqG54o" }), { open: "web" }, "the apps can't sell offers")
assert.deepEqual(appOpen({ destination: "SPECIAL_OFFER", offerLinkToken: null }), { open: "schedule", locationId: null })
assert.deepEqual(appOpen({ promotionCode: "LEAFLET10" }), { open: "web" }, "the apps can't take discount codes")
assert.deepEqual(appOpen({ destination: "EVENT", event: retreat, promotionCode: "LEAFLET10" }), { open: "web" })
assert.deepEqual(appOpen({ destination: "EVENT", event: retreat }, { subdomain: "riverflow", screens: allScreens }), { open: "web" }, "another studio's code")
assert.deepEqual(appOpen({ destination: "EVENT", event: retreat }, { subdomain: " Reformed ", screens: allScreens }).open, "class")
assert.deepEqual(appOpen({ destination: "EVENT", event: retreat }, { subdomain: "reformed", screens: new Set() }), { open: "web" }, "an older app")
assert.deepEqual(appOpen({}, { subdomain: "reformed", screens: qr.parseQrAppScreens(["class"]) }), { open: "web" })

// Printed links carry the studio so each studio's app opens only its own codes, always on www
// (the bare domain redirects, and phones ignore app links behind a redirect).
assert.equal(appLinks.studioQrLinkPath("reformed", "k7q2mxp4"), "/reformed/q/k7q2mxp4")
assert.equal(appLinks.appLinkBaseUrl("https://thecurrent.app"), "https://www.thecurrent.app")
assert.equal(appLinks.appLinkBaseUrl("https://www.thecurrent.app/"), "https://www.thecurrent.app")
assert.equal(appLinks.appLinkBaseUrl("https://staging.thecurrent.app"), "https://staging.thecurrent.app")
assert.equal(appLinks.appLinkBaseUrl("http://localhost:3000"), "http://localhost:3000")
const aasa = appLinks.buildAppleAppSiteAssociation()
assert.deepEqual(
  aasa.applinks.details.map((detail) => [detail.appIDs, detail.components.map((component) => component["/"])]),
  [
    [["QD4897N7DH.com.reformedpilates.app"], ["/reformed/q/*"]],
    [["QD4897N7DH.com.riverflowpilates.app"], ["/riverflow/q/*"]],
  ]
)
const assetLinks = appLinks.buildAndroidAssetLinks()
assert.deepEqual(assetLinks.map((link) => link.target.package_name), ["com.reformedpilates.app", "com.riverflowpilates.app"])
for (const link of assetLinks) {
  assert.deepEqual(link.relation, ["delegate_permission/common.handle_all_urls"])
  assert.ok(link.target.sha256_cert_fingerprints.length > 0)
  for (const fingerprint of link.target.sha256_cert_fingerprints) assert.match(fingerprint, /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/)
}
assert.deepEqual(
  appLinks.buildAndroidAssetLinks([{ subdomain: "x", iosAppId: "T.x", androidPackage: "x", androidSha256: [appLinks.PLAY_APP_SIGNING_KEY_MISSING] }]),
  [],
  "a placeholder is never published as a fingerprint"
)
// Phones that installed an app from Google Play only open QR codes in it when Google's own signing key is listed.
assert.deepEqual(appLinks.appsMissingPlaySigningKey(), [], "every studio app lists its Google Play app signing key")
for (const link of assetLinks) assert.ok(link.target.sha256_cert_fingerprints.length >= 2, "Play signing key and upload key both listed")

// The Android app reads only its own studio's QR links on our site; everything else goes to the normal router.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const incoming = require("../../mobile/src/lib/incoming-links") as typeof import("../../mobile/src/lib/incoming-links")
const hosts = incoming.incomingLinkHosts("https://www.thecurrent.app")
const parseLink = (value: string, studioSubdomain = "reformed") => incoming.parseIncomingLink(value, { studioSubdomain, hosts })
assert.deepEqual(parseLink("https://www.thecurrent.app/reformed/q/K7Q2MXP4"), { kind: "qr", code: "k7q2mxp4" })
assert.deepEqual(parseLink("https://www.thecurrent.app/reformed/q/k7q2mxp4/?utm_source=x#top"), { kind: "qr", code: "k7q2mxp4" })
assert.equal(parseLink("https://www.thecurrent.app/riverflow/q/k7q2mxp4"), null, "another studio's code")
assert.equal(parseLink("https://www.thecurrent.app/q/k7q2mxp4"), null, "the bare short link stays on the web")
assert.equal(parseLink("https://evil.example/reformed/q/k7q2mxp4"), null)
assert.equal(parseLink("http://www.thecurrent.app/reformed/q/k7q2mxp4"), null)
assert.equal(parseLink("https://www.thecurrent.app/reformed/book"), null)
assert.equal(parseLink("https://www.thecurrent.app/reformed/q/k7q2mxp0"), null)
assert.equal(parseLink("reformedpilates://stripe-redirect"), null)
assert.equal(parseLink("https://www.thecurrent.app/reformed/q/k7q2mxp4", ""), null)
assert.ok(incoming.incomingLinkHosts("https://current-sumup-staging.vercel.app/").has("current-sumup-staging.vercel.app"))

// The apps claim exactly these paths, and never the bare /q/ link they fall back to.
const androidConfig = read("mobile/app.config.ts")
assert.match(androidConfig, /autoVerify: true/)
assert.match(androidConfig, /pathPrefix: `\/\$\{studioSubdomain\}\/q\/`/)
for (const entitlements of ["ios-swift/CurrentNativeApp/Resources/ReformedNativeApp.entitlements", "ios-swift/RiverflowNativeApp/Resources/RiverflowNativeApp.entitlements"]) {
  assert.match(read(entitlements), /<string>applinks:www\.thecurrent\.app<\/string>/)
}
const appRoute = read("src/app/api/mobile/qr/[code]/route.ts")
assert.match(appRoute, /if \(target\.open !== "web"\)/, "the app counts a scan only when it shows the screen itself")
assert.match(appRoute, /\/q\/\$\{shortCode\}`/)
assert.match(read("src/app/(booking)/[subdomain]/q/[code]/route.ts"), /export \{ GET \} from "..\/..\/..\/..\/q\/\[code\]\/route"/)

// Download names.
assert.equal(qr.qrDownloadFileName("Leaflets: cafés in town", "png"), "qr-leaflets-cafes-in-town.png")
assert.equal(qr.qrDownloadFileName("!!!", "svg"), "qr-code.svg")

// Money adds up per currency and ignores refunds that leave nothing.
const money = {}
qr.addQrMoney(money, "EUR", 2100)
qr.addQrMoney(money, "eur", 1700)
qr.addQrMoney(money, "gbp", 0)
qr.addQrMoney(money, "gbp", -500)
assert.deepEqual(money, { eur: 3800 })

// Discount wording for the email.
assert.equal(qr.describePromotionDiscount({ discountType: "PERCENT_OFF", percentOff: 10, amountOffMinor: null, currency: null }), "10% off")
assert.equal(qr.describePromotionDiscount({ discountType: "PERCENT_OFF", percentOff: 100, amountOffMinor: null, currency: null }), "a free class")
assert.equal(qr.describePromotionDiscount({ discountType: "AMOUNT_OFF", percentOff: null, amountOffMinor: 500, currency: "eur" }), "€5.00 off")

// The scan cookie: counts for 30 days, nothing older, nothing malformed.
const scannedAt = new Date("2026-10-20T10:00:00Z")
const value = qr.qrAttributionCookieValue("k7q2mxp4", scannedAt)
assert.deepEqual(qr.parseQrAttributionCookie(value, new Date("2026-10-26T10:00:00Z")), { shortCode: "k7q2mxp4", scannedAt })
assert.equal(qr.parseQrAttributionCookie(value, new Date("2026-11-20T10:00:01Z")), null)
assert.equal(qr.parseQrAttributionCookie("k7q2mxp4", new Date("2026-10-26T10:00:00Z")), null)
assert.equal(qr.parseQrAttributionCookie("nope.123", new Date("2026-10-26T10:00:00Z")), null)
assert.equal(qr.parseQrAttributionCookie(null), null)

// The sign-up email names the code and links back to the booking page with it filled in.
const email = qr.buildQrSignupCodeEmail({
  studioName: "Reformed Pilates",
  firstName: "Aoife",
  code: "LEAFLET10",
  value: "10% off",
  bookingUrl: "https://thecurrent.app/reformed/book?promo=LEAFLET10",
  theme: layout.resolveEmailTheme(null),
})
assert.equal(email.subject, "Your code for 10% off at Reformed Pilates")
assert.match(email.html, /LEAFLET10/)
assert.match(email.html, /reformed\/book\?promo=LEAFLET10/)
assert.match(email.text, /LEAFLET10/)

// The switch is off for every studio until CURRENT turns it on.
const feature = registry.getStudioFeatureDefinition("offers.qrCodes")
assert.ok(feature && feature.type === "boolean")
assert.equal(feature.default, false)
assert.notEqual(feature.planned, true)

// Wiring.
const scanRoute = read("src/app/q/[code]/route.ts")
assert.match(scanRoute, /isLinkPreviewAgent\(userAgent\)\) return response/, "link previews are not counted")
assert.match(scanRoute, /httpOnly: true/)
assert.doesNotMatch(scanRoute, /x-forwarded-for|request\.ip/, "no IP address is kept")
const serverLib = read("src/lib/qr-codes.ts")
assert.match(serverLib, /isStudioFeatureOn\(code\.studioId, "offers\.qrCodes"\)/, "a code stops when the studio's switch is off")
assert.match(serverLib, /isStudioFeatureOn\(input\.studio\.id, "offers\.qrCodes"\)/, "sign-ups are only counted while the switch is on")
assert.match(serverLib, /idempotencyKey: `qr-signup-code-\$\{input\.signupId\}`/, "the code email is sent once per sign-up")
const register = read("src/app/api/booking/[subdomain]/register/route.ts")
assert.match(register, /await recordQrCodeSignup\(/)
assert.match(serverLib, /export async function recordQrCodeSignup[\s\S]*?try \{[\s\S]*?\} catch \(error\)/, "recording a sign-up can't fail the sign-up")
const hub = read("src/lib/offers-overview.ts")
assert.match(hub, /probe: "\/api\/studio\/qr-codes\?probe=1"/, "the Offers page hides QR codes for studios without the switch")
const image = read("src/app/api/studio/qr-codes/[qrCodeId]/image/route.ts")
assert.match(image, /errorCorrectionLevel: "Q"/)
assert.match(image, /width: 2000/)
const sql = read("prisma/sql/add_qr_codes.sql")
for (const table of ["QrCode", "QrCodeScan", "QrCodeSignup"]) {
  assert.match(sql, new RegExp(`ALTER TABLE public\\."${table}" ENABLE ROW LEVEL SECURITY`))
  assert.match(sql, new RegExp(`REVOKE ALL PRIVILEGES ON TABLE public\\."${table}" FROM anon, authenticated`))
}
// Nothing in checkout changed for QR codes.
for (const path of [
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "src/app/api/booking/[subdomain]/book/route.ts",
  "src/lib/promotions.ts",
]) {
  assert.doesNotMatch(read(path), /qr-code|QrCode/, `${path} must not depend on QR codes`)
}

console.log("PASS: QR codes logic (targets, form, cookies, email, switch and wiring)")
