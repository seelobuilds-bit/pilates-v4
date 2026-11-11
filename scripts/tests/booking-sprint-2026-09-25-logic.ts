import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Booking page sprint, 25 September 2026: location first, Confirm button in view, choose which
// credits pay, add a person, event links, terms and waiver, the credit-only price fix (RRF-040)
// and every paid place being booked (RE-CQ-036).

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

// Resolve the Next.js "@/" alias so the real helpers load under ts-node.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(request: string, parent: unknown, isMain: boolean, options?: unknown) {
  const resolvedRequest = request.startsWith("@/") ? join(root, "src", request.slice(2)) : request
  return originalResolveFilename.call(this, resolvedRequest, parent, isMain, options)
}

/* eslint-disable @typescript-eslint/no-require-imports */
const credits = require("../../src/lib/booking-credit-choice") as typeof import("../../src/lib/booking-credit-choice")
const extra = require("../../src/lib/booking-extra-place") as typeof import("../../src/lib/booking-extra-place")
const link = require("../../src/lib/class-booking-link") as typeof import("../../src/lib/class-booking-link")
const waiver = require("../../src/lib/studio-waiver") as typeof import("../../src/lib/studio-waiver")
const price = require("../../src/lib/standard-credit-price") as typeof import("../../src/lib/standard-credit-price")
const locationMemory = require("../../src/lib/booking-location-memory") as typeof import("../../src/lib/booking-location-memory")
const glide = require("../../src/lib/booking-glide") as typeof import("../../src/lib/booking-glide")
const paidWith = require("../../src/lib/booking-paid-with") as typeof import("../../src/lib/booking-paid-with")
const settlement = require("../../src/lib/booking-payment-settlement") as typeof import("../../src/lib/booking-payment-settlement")
const registry = require("../../src/lib/studio-features/registry") as typeof import("../../src/lib/studio-features/registry")
/* eslint-enable @typescript-eslint/no-require-imports */

// ---------------------------------------------------------------------------------------------
// Switches: built, so no longer "planned", with the agreed defaults.
for (const key of ["booking.locationFirst", "booking.scrollToConfirm", "booking.chooseCredits", "booking.addPersonLater", "booking.waiver", "booking.waiverReaccept"]) {
  const feature = registry.getStudioFeatureDefinition(key)
  assert.ok(feature, `${key} is registered`)
  assert.notEqual(feature?.planned, true, `${key} is built`)
}
assert.equal(registry.getStudioFeatureDefinition("booking.scrollToConfirm")?.default, true)
assert.equal(registry.getStudioFeatureDefinition("booking.locationFirst")?.default, false)
assert.equal(registry.getStudioFeatureDefinition("booking.chooseCredits")?.default, false)
assert.equal(registry.getStudioFeatureDefinition("booking.addPersonLater")?.default, false)
assert.equal(registry.getStudioFeatureDefinition("booking.waiver")?.default, "off")
assert.equal(registry.getStudioFeatureDefinition("booking.waiverReaccept")?.default, false)

// ---------------------------------------------------------------------------------------------
// 1. Location first: a link wins, then the remembered choice; unknown locations are ignored.
assert.equal(locationMemory.resolveInitialBookingLocation({ locationIds: ["a", "b"], fromUrl: "b", remembered: "a" }), "b")
assert.equal(locationMemory.resolveInitialBookingLocation({ locationIds: ["a", "b"], fromUrl: "zzz", remembered: "a" }), "a")
assert.equal(locationMemory.resolveInitialBookingLocation({ locationIds: ["a", "b"], fromUrl: null, remembered: "gone" }), null)
assert.equal(locationMemory.bookingLocationStorageKey("reformed"), "booking-location:reformed")

// 2. Confirm button: phones only, and only when the button is not already on screen.
assert.equal(glide.shouldGlideToElement({ viewportWidth: 390, viewportHeight: 844, elementTop: 1200, elementBottom: 1248 }), true)
assert.equal(glide.shouldGlideToElement({ viewportWidth: 390, viewportHeight: 844, elementTop: 700, elementBottom: 748 }), false)
assert.equal(glide.shouldGlideToElement({ viewportWidth: 1440, viewportHeight: 900, elementTop: 1200, elementBottom: 1248 }), false)
assert.equal(glide.shouldGlideToElement({ viewportWidth: 390, viewportHeight: 844, elementTop: -40, elementBottom: 8 }), true)

// ---------------------------------------------------------------------------------------------
// 3. Choose which credits pay.
const soon = new Date("2026-10-03T00:00:00Z")
const later = new Date("2027-01-20T00:00:00Z")
const grants = [
  { id: "grant_pack5", kind: "PACK", title: "5 Class Pack", remainingCredits: 2, expiresAt: soon, locationId: "loc" },
  { id: "grant_pack10", kind: "PACK", title: "10 Class Pack", remainingCredits: 10, expiresAt: later, locationId: "loc" },
  { id: "grant_single", kind: "LEGACY", title: " ", remainingCredits: 1, expiresAt: null, locationId: "loc" },
]
const options = credits.buildCreditChoiceOptions(grants)
assert.deepEqual(options.map((option) => option.grantId), ["grant_pack5", "grant_pack10", "grant_single"])
assert.deepEqual(options.map((option) => option.suggested), [true, false, false], "the one that runs out first is suggested")
assert.equal(options[2].title, "Credits", "an untitled balance still has a name")
assert.deepEqual(credits.buildCreditChoiceOptions([grants[0]]), [], "no list without a real choice")
assert.deepEqual(credits.buildCreditChoiceOptions([grants[0], { ...grants[1], remainingCredits: 0 }]), [])
// The chosen balance pays for as many places as it holds; the rest use the usual order.
assert.deepEqual(credits.pinChosenCreditGrant({ seatCount: 3, chosenGrantId: "grant_pack5", spendableGrants: grants }), ["grant_pack5", "grant_pack5", null])
assert.deepEqual(credits.pinChosenCreditGrant({ seatCount: 1, chosenGrantId: "grant_pack10", spendableGrants: grants }), ["grant_pack10"])
assert.equal(credits.pinChosenCreditGrant({ seatCount: 1, chosenGrantId: "grant_gone", spendableGrants: grants }), null, "a balance that can no longer pay stops the booking")
assert.deepEqual(credits.preferChosenGrantFirst(grants, "grant_pack10")?.map((grant) => grant.id), ["grant_pack10", "grant_pack5", "grant_single"])
assert.deepEqual(credits.preferChosenGrantFirst(grants, null)?.map((grant) => grant.id), ["grant_pack5", "grant_pack10", "grant_single"])
assert.equal(credits.preferChosenGrantFirst(grants, "grant_gone"), null)
assert.equal(credits.normalizeCreditGrantChoice(" cmugx123abc "), "cmugx123abc")
assert.equal(credits.normalizeCreditGrantChoice("bad id!"), null)
assert.equal(credits.normalizeCreditGrantChoice(42), null)
// Which balance paid, as shown on the confirmation and in My bookings.
const paid = paidWith.summarizePaidWith([
  { bookingId: "b1", clientCreditGrant: { id: "grant_pack10", title: "10 Class Pack", kind: "PACK" } },
  { bookingId: "b2", clientCreditGrant: { id: "grant_pack10", title: "10 Class Pack", kind: "PACK" } },
  { bookingId: "b3", clientCreditGrant: null },
])
assert.deepEqual(paid, [{ title: "10 Class Pack", kind: "PACK", kindLabel: "Class pack", places: 2 }])
assert.equal(paidWith.describePaidWith(paid), "10 Class Pack (2)")
assert.equal(paidWith.describePaidWith([]), null)

// ---------------------------------------------------------------------------------------------
// 4. Add another person to an existing booking.
assert.equal(extra.normalizeGuestName("  Niamh   Byrne "), "Niamh Byrne")
assert.equal(extra.normalizeGuestName("   "), null)
assert.equal(extra.normalizeGuestName("x".repeat(80))?.length, 60)
assert.equal(extra.extraPlaceAttendeeName(null), "Guest")
assert.equal(extra.nextExtraPlaceSeatNumber([1]), 2)
assert.equal(extra.nextExtraPlaceSeatNumber([null]), 2, "an older single place without a seat number counts as seat 1")
assert.equal(extra.nextExtraPlaceSeatNumber([1, 2, 3]), 4)
assert.deepEqual(extra.parseExtraPlaceRequest({ addPerson: true, guestName: " Niamh " }), { guestName: "Niamh" })
assert.equal(extra.parseExtraPlaceRequest({ addPerson: "yes" }), null)
const extraBase = { enabled: true, classSessionIds: ["class_1"], totalSeats: 1, existingSeatNumbers: [1], guestName: "Niamh" }
assert.deepEqual(extra.decideExtraPlace(extraBase), { ok: true, seatNumber: 2, attendeeName: "Niamh" })
assert.equal(extra.decideExtraPlace({ ...extraBase, enabled: false }).ok, false, "switch off: not available")
assert.equal(extra.decideExtraPlace({ ...extraBase, existingSeatNumbers: [] }).ok, false, "must already be booked")
assert.equal(extra.decideExtraPlace({ ...extraBase, totalSeats: 2 }).ok, false, "one extra place at a time")
assert.equal(extra.decideExtraPlace({ ...extraBase, classSessionIds: ["class_1", "class_2"] }).ok, false)
assert.equal(extra.decideExtraPlace({ ...extraBase, existingSeatNumbers: Array.from({ length: 10 }, (_, index) => index + 1) }).ok, false, "up to 10 places each")

// ---------------------------------------------------------------------------------------------
// 5. Event links: signed for one class of one studio; changing anything breaks the code.
const secret = "test-secret"
const code = link.signClassBookingLink({ studioId: "studio_1", classSessionId: "class_1" }, secret)
assert.ok(code && /^[A-Za-z0-9_-]{32}$/.test(code))
assert.equal(link.verifyClassBookingLink({ studioId: "studio_1", classSessionId: "class_1", code }, secret), true)
assert.equal(link.verifyClassBookingLink({ studioId: "studio_1", classSessionId: "class_2", code }, secret), false)
assert.equal(link.verifyClassBookingLink({ studioId: "studio_2", classSessionId: "class_1", code }, secret), false)
assert.equal(link.verifyClassBookingLink({ studioId: "studio_1", classSessionId: "class_1", code: "A".repeat(32) }, secret), false)
assert.equal(link.verifyClassBookingLink({ studioId: "studio_1", classSessionId: "class_1", code: undefined }, secret), false)
assert.equal(link.signClassBookingLink({ studioId: "studio_1", classSessionId: "class_1" }, ""), null, "no secret, no code")
assert.equal(link.classBookingLinkOpensWindow({ studioId: "studio_1", classSessionIds: ["class_1", "class_1"], code }, secret), true, "several places in the linked class")
assert.equal(link.classBookingLinkOpensWindow({ studioId: "studio_1", classSessionIds: ["class_1", "class_2"], code }, secret), false, "never for other classes in the same checkout")
assert.equal(
  link.buildClassBookingLinkPath({ subdomain: "riverflow", classSessionId: "class_1", code: "abc" }),
  "/riverflow/book?classSessionId=class_1&link=abc"
)

// ---------------------------------------------------------------------------------------------
// 6. Terms and waiver.
const current = { versionHash: "v2" }
const need = (overrides: Partial<Parameters<typeof waiver.clientNeedsWaiver>[0]>) =>
  waiver.clientNeedsWaiver({ mode: "signup", reacceptOnChange: false, waiver: current, acceptance: null, hasPreviousBooking: false, ...overrides })
assert.equal(need({ mode: "off" }), false, "switch off: nobody is asked")
assert.equal(need({ waiver: null }), false, "no waiver in Forms & Waivers: nobody is asked")
assert.equal(need({}), true, "a new customer is asked")
assert.equal(need({ mode: "firstBooking" }), true)
assert.equal(need({ hasPreviousBooking: true }), false, "customers who booked before are not asked (Charlie, 25 Sep)")
assert.equal(need({ acceptance: { versionHash: "v2" } }), false)
assert.equal(need({ acceptance: { versionHash: "v1" }, hasPreviousBooking: true }), false, "older wording counts while re-asking is off")
assert.equal(need({ acceptance: { versionHash: "v1" }, hasPreviousBooking: true, reacceptOnChange: true }), true, "re-asked when the studio turns that on")
const hashA = waiver.waiverVersionHash({ title: "Terms", content: "Lockers at your own risk", schemaJson: null })
const hashB = waiver.waiverVersionHash({ title: "Terms", content: "Cubby holes at your own risk", schemaJson: null })
assert.notEqual(hashA, hashB, "any change to the wording is a new version")
assert.equal(hashA, waiver.waiverVersionHash({ title: " Terms ", content: "Lockers at your own risk ", schemaJson: null }))
assert.equal(waiver.normalizeWaiverMode("signup"), "signup")
assert.equal(waiver.normalizeWaiverMode("sometimes"), "off")
assert.equal(waiver.normalizeWaiverSignatureName("  Aoife   Byrne "), "Aoife Byrne")
assert.equal(waiver.normalizeWaiverSignatureName("A"), null)
// One tick since the review round (26 Sep): no typed name; the account name is the signature.
assert.deepEqual(waiver.parseWaiverAcceptanceInput({ accepted: true, templateId: "t1", versionHash: "h1" }), { templateId: "t1", versionHash: "h1" })
assert.equal(waiver.parseWaiverAcceptanceInput({ accepted: false, templateId: "t1", versionHash: "h1" }), null, "the box must be ticked")
assert.equal(waiver.parseWaiverAcceptanceInput({ accepted: true, templateId: "t1" }), null)
const answers = waiver.buildWaiverAgreementAnswers(
  { version: 1, fields: [{ id: "agree", label: "I agree", type: "checkbox" }, { id: "sig", label: "Signature", type: "signature" }, { id: "when", label: "Date", type: "signed_date" }, { id: "contact", label: "Emergency contact", type: "text" }] },
  "Aoife Byrne",
  new Date("2026-09-25T12:00:00Z")
)
assert.deepEqual(answers, { accepted: true, agree: true, sig: "Aoife Byrne", when: "2026-09-25" })

// ---------------------------------------------------------------------------------------------
// 7. A credit bought on its own uses the normal class price (Riverflow RRF-040).
assert.equal(
  price.pickStandardCreditClassType([
    { classTypeId: "regular", price: 25, sessionCount: 40 },
    { classTypeId: "improvers", price: 30, sessionCount: 5 },
    { classTypeId: "retreat", price: 70, sessionCount: 1 },
  ]),
  "regular"
)
assert.equal(
  price.pickStandardCreditClassType([
    { classTypeId: "beginner", price: 25, sessionCount: 30 },
    { classTypeId: "mixed", price: 25, sessionCount: 35 },
    { classTypeId: "athletic", price: 36, sessionCount: 50 },
  ]),
  "mixed",
  "the price most classes have (65 at €25 beats 50 at €36), then the busiest class at that price"
)
assert.equal(
  price.pickStandardCreditClassType([
    { classTypeId: "a", price: 36, sessionCount: 10 },
    { classTypeId: "b", price: 34, sessionCount: 10 },
  ]),
  "b",
  "a tie goes to the lower price"
)
assert.equal(price.pickStandardCreditClassType([{ classTypeId: "free", price: 0, sessionCount: 99 }]), null, "free classes never set the price")
assert.equal(price.pickStandardCreditClassType([]), null)

// ---------------------------------------------------------------------------------------------
// 8. Every paid place is booked (RE-CQ-036), and an extra place is a guest place.
const seat = (classSessionId: string, seatNumber: number) => ({
  classSessionId,
  seatNumber,
  cashAmountMinor: 2100,
  creditFunding: "NONE" as const,
  existingCreditGrantId: null,
})
const planInput = {
  studioId: "studio_1",
  clientId: "client_1",
  locationId: "loc_1",
  currency: "eur",
  paymentAmountMinor: 6300,
  bookingType: "single" as const,
  seats: [seat("class_1", 1), seat("class_1", 2), seat("class_1", 3)],
  waitlistClaimId: null,
  introEligibilityRequired: false,
  benefit: null,
  renewal: null,
}
const threePlaces = settlement.buildBookingSettlementPlan(planInput)
const rows = settlement.planSettlementSeatBookings(threePlaces)
assert.equal(rows.length, 3, "three paid places make three bookings")
assert.deepEqual(rows.map((row) => row.seatNumber), [1, 2, 3])
assert.deepEqual(rows.map((row) => row.isPrimarySeat), [true, false, false])
assert.deepEqual(rows.map((row) => row.attendeeName), [null, "Guest 2", "Guest 3"])
const twoPlaces = settlement.buildBookingSettlementPlan({ ...planInput, paymentAmountMinor: 4200, seats: [seat("class_1", 1), seat("class_1", 2)] })
assert.equal(settlement.planSettlementSeatBookings(twoPlaces).length, 2, "two paid places make two bookings")
const twoClasses = settlement.buildBookingSettlementPlan({ ...planInput, paymentAmountMinor: 4200, seats: [seat("class_1", 1), seat("class_2", 1)] })
assert.deepEqual(settlement.planSettlementSeatBookings(twoClasses).map((row) => row.classSessionId), ["class_1", "class_2"])
// Plans without an extra place keep exactly the same stored shape and hash as before.
assert.equal("additionalPlace" in threePlaces, false)
assert.equal(settlement.hashBookingSettlementPlan(settlement.parseBookingSettlementPlan(JSON.parse(JSON.stringify(threePlaces)))), settlement.hashBookingSettlementPlan(threePlaces))
// An extra place: one single-class seat, numbered after the customer's places, as their guest.
const extraPlan = settlement.buildBookingSettlementPlan({ ...planInput, paymentAmountMinor: 2100, seats: [seat("class_1", 1)], additionalPlace: { guestName: " Niamh " } })
assert.deepEqual(extraPlan.additionalPlace, { guestName: "Niamh" })
assert.deepEqual(settlement.planSettlementSeatBookings(extraPlan, [1]), [
  { classSessionId: "class_1", cashPaidAmountMinor: 2100, seatNumber: 2, attendeeName: "Niamh", isPrimarySeat: false },
])
assert.throws(
  () => settlement.buildBookingSettlementPlan({ ...planInput, additionalPlace: { guestName: null } }),
  /exactly one single-class seat/
)

// ---------------------------------------------------------------------------------------------
// Wiring: both booking pages (the page and its website copy) carry every change, and every
// customer booking route applies the server-side rules.
for (const page of ["src/app/(booking)/[subdomain]/book/page.tsx", "src/app/(booking)/[subdomain]/embed/page.tsx"]) {
  const source = read(page)
  for (const hook of [
    "BookingLocationFirstPicker",
    "rememberBookingLocation",
    "glideElementIntoView(confirmAreaRef.current",
    "showInlineContinue",
    "/booking-options?classSessionId=",
    "BookingCreditChooser",
    "creditGrantId: chosenCreditGrantIdForRequest",
    "BookingExtraPlacePanel",
    "addPerson: extraPlaceMode",
    "bookingLinkCode: bookingLinkCodeFromUrl",
    "signupWaiverPanel",
    "handleAcceptCheckoutWaiver",
    "creditPurchaseClassTypeIds",
  ]) {
    assert.ok(source.includes(hook), `${page} includes ${hook}`)
  }
}
const bookRoute = read("src/app/api/booking/[subdomain]/book/route.ts")
const paymentRoute = read("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
for (const [name, source] of [["book", bookRoute], ["create-payment-intent", paymentRoute]] as const) {
  assert.match(source, /waiverBlockForBooking\(/, `${name} checks the waiver`)
  assert.match(source, /!windowOpenedByBookingLink && !waitlistClaimOpensWindow && !skipsBookingWindow\(sessionEvents\) && orderedClassSessions\.some/, `${name} lets only a signed link, a claim for that class or an event open the booking window`)
  assert.match(source, /getValidWaitlistClaim\(/, `${name} checks the claim belongs to this customer and class`)
  assert.match(source, /decideExtraPlace\(/, `${name} applies the extra place rules`)
  assert.match(source, /!(extraPlace|additionalPlace) && \(body\.preventDuplicateBooking === true/, `${name} still blocks accidental double bookings`)
}
assert.match(read("src/app/api/booking/[subdomain]/waitlist/route.ts"), /windowOpenedByBookingLink && !isEventClass && !isInstantWithinAdvanceBookingWindow/)
assert.match(read("src/app/api/mobile/schedule/book/route.ts"), /waiverBlockForBooking\(/)
assert.match(read("src/app/api/booking/[subdomain]/register/route.ts"), /waiverSettings\.mode === "signup" && !waiverAcceptedCurrentWording/)
assert.match(read("src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts"), /resolveStandardCreditClassTypes\(/)
assert.match(read("src/lib/booking-payment-settlement.ts"), /!currentPlan\.additionalPlace && \(classSessionIds\.length > 1 \|\| currentPlan\.seats\.length === 1\)/)

// ---------------------------------------------------------------------------------------------
// Review fixes (coordinator, 25 September).
const waiverLib = read("src/lib/studio-waiver.ts")
// Only agreements to the booking waiver form itself count, never another waiver-type form.
assert.match(waiverLib, /templateId: input\.templateId,\n\s+snapshotType: "WAIVER"/)
assert.equal((waiverLib.match(/templateId: waiver\.id,\n\s+currentVersionHash: waiver\.versionHash/g) || []).length, 2, "customer and staff checks both use the booking waiver's own id")
// The enforced form is chosen by creation, so editing another waiver never switches it.
assert.match(waiverLib, /orderBy: \[\{ createdAt: "desc" \}, \{ id: "desc" \}\]/)
assert.doesNotMatch(waiverLib, /orderBy: \[\{ updatedAt: "desc" \}/)
// Staff card hidden while the switch is off.
assert.match(waiverLib, /loadStaffClientWaiverStatus[\s\S]{0,200}if \(settings\.mode === "off"\) return null/)
// Every sign-up page shows the waiver the server asks for (and the embedded account page loads it).
for (const page of [
  "src/app/(booking)/[subdomain]/book/page.tsx",
  "src/app/(booking)/[subdomain]/embed/page.tsx",
  "src/app/(booking)/[subdomain]/account/page.tsx",
  "src/app/(booking)/[subdomain]/embed/account/page.tsx",
]) {
  assert.match(read(page), /data\?\.code === "WAIVER_CHANGED" \|\| data\?\.code === "WAIVER_REQUIRED"\) && data\.waiver/, `${page} shows a required waiver`)
}
assert.match(read("src/app/(booking)/[subdomain]/embed/account/page.tsx"), /bookingFeatures: data\.bookingFeatures,\n\s+waiver: data\.waiver \|\| null,/)
// A card payment refused for the waiver shows the waiver step, and the older checkout route checks it too.
for (const page of ["src/app/(booking)/[subdomain]/book/page.tsx", "src/app/(booking)/[subdomain]/embed/page.tsx"]) {
  const source = read(page)
  assert.match(source, /if \(data\.code === "WAIVER_REQUIRED"\) \{\n\s+\/\/ Show the waiver step/, `${page} handles a waiver refusal on card payments`)
  // Adding a person from the timetable is always one place.
  assert.match(source, /setSelectedScheduleQuantities\(\{ \[onlyScheduleSlot\.id\]: 1 \}\)/, `${page} books one extra place`)
}
assert.match(read("src/app/api/booking/[subdomain]/checkout/route.ts"), /waiverBlockForBooking\(/)
// Credits bought on their own: no whole-studio fallback, and never a silently different offer.
assert.match(read("src/lib/standard-credit-price.ts"), /if \(scheduled\.length === 0\) continue/)
assert.match(read("src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts"), /if \(rawOfferId && bookingOffer\.id !== rawOfferId\)[\s\S]{0,200}CREDIT_OFFER_CHANGED/)
// Security: the email-only guest checkout can never spend a member's credits.
const paymentSource = read("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
const guardIndex = paymentSource.indexOf('if (!decoded && (rawUseCredit === true || body?.creditGrantId || body?.addPerson === true))')
assert.ok(guardIndex > 0, "credits, a chosen balance and extra places need a signed-in customer")
// Since Nov 2026 every checkout needs a sign-in; the customer is only ever the signed-in one.
assert.ok(guardIndex < paymentSource.indexOf("const client = await db.client.findFirst"), "the guard runs before the customer is loaded")
assert.ok(paymentSource.indexOf('code: "CLIENT_SESSION_REQUIRED" },\n        { status: 401 }') < guardIndex, "a signed-out checkout is refused before anything else")
assert.match(paymentSource, /const existingCreditSnapshot =\n\s+!decoded \|\| !creditsMayPayFor\(sessionEvents\) \|\| \(bookingType === "single" && rawUseCredit !== true\)/, "packs bought by guests never use existing credits either")

console.log("PASS: booking page sprint (location first, Confirm in view, choose credits, add a person, event links, waiver, credit price, every paid place)")
