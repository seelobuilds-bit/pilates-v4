import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// balance push, 29 November 2026 (classes-events): the Classes page split into Classes and
// "Events & pop-ups", the event description tick, the event card at checkout, event links that
// never fall back to the general booking flow, and members coming back to the event after
// setting a password.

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
const events = require("../../src/lib/class-event-settings") as typeof import("../../src/lib/class-event-settings")
const flow = require("../../src/lib/booking-flow-config") as typeof import("../../src/lib/booking-flow-config")
const publicEvents = require("../../src/lib/public-events") as typeof import("../../src/lib/public-events")
const returns = require("../../src/lib/gift-claim-return") as typeof import("../../src/lib/gift-claim-return")
const links = require("../../src/lib/class-booking-link") as typeof import("../../src/lib/class-booking-link")
const colors = require("../../src/lib/class-type-color") as typeof import("../../src/lib/class-type-color")
const places = require("../../src/lib/class-type-locations") as typeof import("../../src/lib/class-type-locations")
/* eslint-enable @typescript-eslint/no-require-imports */

// ---------------------------------------------------------------------------------------------
// 1. "Show the description on the booking page": on unless unticked, stored only when off.
const plainEvent = { isEvent: true, showOnBookingPage: false, creditsCanPay: false }
assert.deepEqual(events.parseClassEventSettings(plainEvent), plainEvent, "events saved before keep their shape")
assert.equal(events.eventShowsDescription(events.parseClassEventSettings(plainEvent)), true, "description shown by default")
assert.deepEqual(events.serializeClassEventSettings(plainEvent), plainEvent, "shown = nothing extra stored")
const hidden = events.parseClassEventSettings({ ...plainEvent, hideDescription: true })
assert.equal(hidden.showDescription, false)
assert.equal(events.eventShowsDescription(hidden), false)
assert.deepEqual(events.serializeClassEventSettings(hidden), { ...plainEvent, hideDescription: true })
assert.equal(events.eventShowsDescription(events.NOT_AN_EVENT), true, "normal classes keep today's behaviour")
assert.equal(events.serializeClassEventSettings({ ...events.NOT_AN_EVENT, showDescription: false }), null, "no event, nothing stored")

// The tick survives the class type save path (sanitize -> parse -> serialize) and is not pricing.
const saved = flow.sanitizeClassBookingFlowOverrideInput({ event: { ...plainEvent, hideDescription: true } })
assert.deepEqual(saved?.event, { ...plainEvent, hideDescription: true })
assert.equal(flow.classBookingFlowOverrideHasPricing(saved), false, "the description tick never changes prices")
assert.deepEqual(
  flow.resolveClassBookingFlow({ studioConfig: null, classOverride: { event: { ...plainEvent, hideDescription: true } } }).enabledModes,
  ["single"],
  "still an event: its own price only"
)

// What customers may see.
assert.equal(events.publicClassTypeDescription({ description: "  Salsa and lunch  ", bookingFlowConfig: { event: plainEvent } }), "Salsa and lunch")
assert.equal(events.publicClassTypeDescription({ description: "Salsa and lunch", bookingFlowConfig: { event: { ...plainEvent, hideDescription: true } } }), null)
assert.equal(events.publicClassTypeDescription({ description: "Reformer", bookingFlowConfig: null }), "Reformer")
assert.equal(events.publicClassTypeDescription({ description: "   ", bookingFlowConfig: null }), null)

// The events box gets the description (or null when unticked).
const eventInput = (bookingFlowConfig: unknown) => ({
  studio: { timezone: "Europe/Dublin", country: "IE", stripeCurrency: "eur", bookingFlowConfig: null, stripeAccounts: [] },
  classType: { id: "ct_xmas", name: "Christmas Retreat", description: "Reformer, salsa, lunch and a gift.", duration: 180, price: 60, bookingFlowConfig },
  session: {
    id: "cs_1",
    startTime: new Date("2026-12-27T10:00:00Z"),
    endTime: new Date("2026-12-27T13:00:00Z"),
    timezone: null,
    capacity: 20,
    placesTaken: 3,
    waitlistCount: 0,
    location: { id: "loc_1", name: "Clane", address: "Main Street", city: "Clane", timezone: "Europe/Dublin" },
    teacher: { id: "t_1", user: { firstName: "Kelly", lastName: "O" } },
  },
  presentation: { hideTeacherNames: false, hiddenTeacherIds: [] },
})
assert.equal(publicEvents.buildPublicEvent(eventInput({ event: plainEvent })).classType.description, "Reformer, salsa, lunch and a gift.")
assert.equal(publicEvents.buildPublicEvent(eventInput({ event: { ...plainEvent, hideDescription: true } })).classType.description, null)
assert.equal(publicEvents.buildPublicEvent(eventInput({ event: plainEvent })).price, 60, "price unchanged")

// ---------------------------------------------------------------------------------------------
// 2. Members who set a password from an event checkout come back to it.
const code = links.signClassBookingLink({ studioId: "studio_1", classSessionId: "cs_event_1" }, "test-secret")!
assert.equal(code.length, 32)
const bookReturn = returns.buildClassLinkReturnTo("balance", { classSessionId: "cs_event_1", linkCode: code })
assert.equal(bookReturn, `/balance/book?classSessionId=cs_event_1&link=${code}`)
assert.equal(bookReturn, links.buildClassBookingLinkPath({ subdomain: "balance", classSessionId: "cs_event_1", code }), "same as the copied link")
assert.equal(returns.normalizeClientAuthReturnTo(bookReturn, "balance"), bookReturn)
assert.equal(returns.normalizeClientAuthReturnTo("/balance/book?classSessionId=cs_event_1", "balance"), "/balance/book?classSessionId=cs_event_1")
assert.equal(
  returns.normalizeClientAuthReturnTo("/balance/embed?classSessionId=cs_event_1&from=events&evil=1", "balance"),
  "/balance/embed?classSessionId=cs_event_1&from=events",
  "website box: only the known params survive"
)
for (const bad of [
  "/other-studio/book?classSessionId=cs_event_1",
  "//evil.example/balance/book?classSessionId=cs_event_1",
  "https://evil.example/balance/book?classSessionId=cs_event_1",
  "/balance/book",
  "/balance/book?classSessionId=x",
  "/balance/book?classSessionId=cs_event_1%3Cscript%3E",
  "/balance/account?classSessionId=cs_event_1",
  "/balance/book/extra?classSessionId=cs_event_1",
]) {
  assert.equal(returns.normalizeClientAuthReturnTo(bad, "balance"), null, `refused: ${bad}`)
}
assert.equal(returns.normalizeClientAuthReturnTo("/balance/book?classSessionId=cs_event_1&link=short", "balance"), "/balance/book?classSessionId=cs_event_1", "a bad link code is dropped")
assert.equal(returns.withClientAuthReturnTo("/balance/forgot-password", null), "/balance/forgot-password")
assert.equal(
  returns.withClientAuthReturnTo("/balance/reset-password?token=t&mode=setup", bookReturn),
  `/balance/reset-password?token=t&mode=setup&returnTo=${encodeURIComponent(bookReturn)}`
)
assert.equal(returns.clientAuthReturnLabel(bookReturn), "booking")
assert.equal(returns.clientAuthReturnLabel("/balance/offer/abcdefghijklmnop"), "offer")
assert.equal(returns.clientAuthReturnLabel("/balance/vault/watch/abcdefgh"), "video")
assert.equal(returns.clientAuthReturnLabel("/balance/gift/claim?token=x"), "gift")
// Old return targets still work.
assert.equal(returns.normalizeClientAuthReturnTo("/balance/offer/abcdefghijklmnop", "balance"), "/balance/offer/abcdefghijklmnop")

// ---------------------------------------------------------------------------------------------
// 3. The pages.
const bookPage = read("src/app/(booking)/[subdomain]/book/page.tsx")
const embedPage = read("src/app/(booking)/[subdomain]/embed/page.tsx")
for (const [name, source] of [["book", bookPage], ["embed", embedPage]] as const) {
  assert.match(source, /<EventCheckoutSummary/, `${name}: event card at checkout`)
  assert.match(source, /description=\{publicClassTypeDescription\(selectedSlot\.classType\)\}/, `${name}: description respects the tick`)
  assert.match(source, /slots\?classSessionId=\$\{encodeURIComponent\(classSessionId\)\}\$\{bookingLinkCodeFromUrl \? `&link=/, `${name}: the signed link reaches the slots API`)
  assert.match(source, /withClientAuthReturnTo\(`\/\$\{subdomain\}\/forgot-password`, classLinkReturnTo\)/, `${name}: Forgot password comes back`)
  assert.match(source, /withClientAuthReturnTo\(data\.redirectTo, classLinkReturnTo\)/, `${name}: one-time password setup comes back`)
}
const slotsRoute = read("src/app/api/booking/[subdomain]/slots/route.ts")
assert.match(slotsRoute, /verifyClassBookingLink\(\{ studioId: studio\.id, classSessionId, code: searchParams\.get\("link"\) \}\)/)
assert.match(slotsRoute, /hiddenClassTypeIds\.size > 0 && !openedBySignedLink/, "hidden classes open only by their signed link")

// The new Classes page sits behind its own switch, off by default; off shows the old card grid.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const registry = require("../../src/lib/studio-features/registry") as typeof import("../../src/lib/studio-features/registry")
const tabSwitch = registry.STUDIO_FEATURES.find((feature) => feature.key === "timetable.eventsAndPopupsTab")
assert.ok(tabSwitch, "switch registered")
assert.equal(tabSwitch?.default, false, "off by default")
const classesPage = read("src/app/(dashboard)/studio/classes/page.tsx")
assert.match(classesPage, /if \(!\(await isStudioFeatureOn\(studioId, "timetable\.eventsAndPopupsTab"\)\)\) \{\s*return <ClassesLegacyGrid studioId=\{studioId\} \/>/)
const legacyGrid = read("src/components/studio/classes-legacy-grid.tsx")
for (const label of ["Manage your class types and pricing", "Add Class Type", "Edit Class Type", "scheduled session"]) {
  assert.ok(legacyGrid.includes(label), `switch off keeps the old page: ${label}`)
}

const overview = read("src/components/studio/classes-overview.tsx")
for (const label of ["Events & pop-ups", "Add event or pop-up", "Copy booking link", "Who teaches it", "Archived ("]) {
  assert.ok(overview.includes(label) || read("src/components/studio/copy-event-link-button.tsx").includes(label), `Classes page: ${label}`)
}
const loader = read("src/lib/studio-classes-overview.ts")
assert.match(loader, /buildClassBookingLinkPath\(\{[\s\S]{0,200}signClassBookingLink\(\{ studioId, classSessionId: session\.id \}\)/, "each event date has a signed link")
assert.match(loader, /presentation: \{ hideTeacherNames: false, hiddenTeacherIds: \[\] \}/, "staff see real teacher names")

for (const page of ["src/app/(dashboard)/studio/classes/new/page.tsx", "src/app/(dashboard)/studio/classes/[classTypeId]/page.tsx"]) {
  const source = read(page)
  assert.match(source, /data-slot="who-can-book"/, `${page}: slot for the offers panel`)
  assert.match(source, /<ClassBookingFlowOverrideEditor/, `${page}: booking options kept`)
  assert.match(source, /<ClassTypeBasicsFields/, `${page}: name, description, length, places, price`)
  assert.match(source, /<ClassEventSettingsFields/, `${page}: event ticks`)
}
assert.match(read("src/app/(dashboard)/studio/classes/new/page.tsx"), /searchParams\.get\("kind"\) === "event"/)
assert.match(read("src/components/studio/class-type-basics-fields.tsx"), /Show the description on the booking page/)
assert.match(read("src/app/(dashboard)/studio/schedule/new/page.tsx"), /searchParams\.get\("classTypeId"\)/, "Schedule / Add date picks the class")

// The app's class page: members don't get an unticked event's description; staff always do.
assert.match(
  read("src/app/api/mobile/schedule/[sessionId]/route.ts"),
  /decoded\.role === "CLIENT" && !eventShowsDescription\(classEventSettingsFromConfig\(session\.classType\.bookingFlowConfig\)\)\s*\? null\s*: session\.classType\.description/
)

// ---------------------------------------------------------------------------------------------
// 4. "Available locations" on a class: saved only when the owner changes it; nothing saved = everywhere.
const active = ["loc_clane", "loc_kildare", "loc_bray"]
assert.equal(places.classTypeAvailableLocationIds(null), null, "classes nobody edited: every location")
assert.equal(places.classTypeAvailableLocationIds({ event: { isEvent: true } }), null)
assert.deepEqual(places.classTypeAvailableLocationIds({ availableLocationIds: ["loc_clane", " loc_bray ", "loc_clane", 4] }), ["loc_clane", "loc_bray"])
assert.equal(places.classTypeAvailableLocationIds({ availableLocationIds: [] }), null)

// The save request.
assert.equal(places.requestedAvailableLocationIds(undefined, active), undefined, "picker untouched: keep what is stored")
assert.equal(places.requestedAvailableLocationIds(null, active), null)
assert.equal(places.requestedAvailableLocationIds([], active), null, "[] = every location")
assert.equal(places.requestedAvailableLocationIds(["loc_bray", "loc_clane", "loc_kildare"], active), null, "all picked = nothing stored")
assert.deepEqual(places.requestedAvailableLocationIds(["loc_clane", "loc_other_studio"], active), ["loc_clane"], "other studios' locations dropped")
assert.equal(places.requestedAvailableLocationIds(["loc_other_studio"], active), null)

// Stored next to the booking options, never changing them.
const options = flow.sanitizeClassBookingFlowOverrideInput({ event: plainEvent })!
const withPlaces = places.withClassTypeAvailableLocations(options, ["loc_clane"])
assert.deepEqual(withPlaces?.availableLocationIds, ["loc_clane"])
assert.deepEqual(withPlaces?.event, plainEvent)
assert.equal(places.withClassTypeAvailableLocations(null, null), null, "nothing to store stays empty")
assert.deepEqual(places.withClassTypeAvailableLocations(null, ["loc_bray"]), { availableLocationIds: ["loc_bray"] })
assert.equal(places.withClassTypeAvailableLocations({ ...options, availableLocationIds: ["loc_bray"] }, null)?.availableLocationIds, undefined, "back to every location")
// The location list is not a price setting: prices and booking options are unchanged by it.
assert.equal(flow.classBookingFlowOverrideHasPricing(flow.parseClassBookingFlowOverride({ availableLocationIds: ["loc_clane"] })), false)
assert.deepEqual(
  flow.resolveClassBookingFlow({ studioConfig: null, classOverride: { availableLocationIds: ["loc_clane"] } }),
  flow.resolveClassBookingFlow({ studioConfig: null, classOverride: null })
)
assert.equal(flow.sanitizeClassBookingFlowOverrideInput({ availableLocationIds: ["loc_clane"] }), null, "the client can't set it through the booking options")

// The booking page's "choose a class" step.
const limited = { availableLocationIds: ["loc_clane", "loc_bray"] }
assert.equal(places.classTypeOfferedAtLocation(null, "loc_kildare", active), true)
assert.equal(places.classTypeOfferedAtLocation(limited, "loc_clane", active), true)
assert.equal(places.classTypeOfferedAtLocation(limited, "loc_kildare", active), false)
assert.equal(places.classTypeOfferedAtLocation(limited, null, active), true, "no location picked yet: shown")
assert.equal(places.classTypeOfferedAtLocation({ availableLocationIds: ["loc_closed"] }, "loc_kildare", active), true, "only closed locations stored: shown everywhere")

const patchRoute = read("src/app/api/studio/class-types/[classTypeId]/route.ts")
assert.match(patchRoute, /requestedLocations === undefined \? classTypeAvailableLocationIds\(current\.bookingFlowConfig\) : requestedLocations/, "untouched picker keeps the stored choice")
assert.match(patchRoute, /withClassTypeAvailableLocations\(sanitizeClassBookingFlowOverrideInput\(bookingFlowConfig\), availableLocationIds\)/)
assert.doesNotMatch(patchRoute, /body\??\.locationIds|const \{[^}]*\blocationIds\b[^}]*\} = body/, "the old worked-out locationIds field is ignored")
const editPage = read("src/app/(dashboard)/studio/classes/[classTypeId]/page.tsx")
assert.match(editPage, /\.\.\.\(locationsTouched\s*\? \{ availableLocationIds:/, "sent only when the owner changed the picker")
assert.doesNotMatch(editPage, /data\.locationIds/, "the picker starts from the saved choice, not recent classes")
for (const [name, source] of [["book", bookPage], ["embed", embedPage]] as const) {
  assert.match(source, /classTypes=\{studioData\.classTypes\.filter\(\(classType\) =>\s*classTypeOfferedAtLocation\(/, `${name}: class step follows the class's locations`)
}

// ---------------------------------------------------------------------------------------------
// 5. Class colours are steady.
assert.equal(colors.classTypeColor("ct_1"), colors.classTypeColor("ct_1"))
assert.ok(colors.CLASS_TYPE_COLORS.includes(colors.classTypeColor("anything")))

// ---------------------------------------------------------------------------------------------
// 6. Polish round 1 (Charlie, 29 Nov): full-screen class form, tidy Events & pop-ups list.
for (const page of ["src/app/(dashboard)/studio/classes/new/page.tsx", "src/app/(dashboard)/studio/classes/[classTypeId]/page.tsx"]) {
  const source = read(page)
  for (const piece of ["<FormShell", "<FormColumns>", "<FormSection"]) {
    assert.ok(source.includes(piece), `${page}: ${piece} (the dashboard's full-screen form)`)
  }
  assert.match(source, /<FormShell\s+onSubmit=\{handleSubmit\}/, `${page}: one form, saved from the bar at the bottom`)
  assert.doesNotMatch(source, /max-w-3xl/, `${page}: no narrow column in the middle of a wide screen`)
}
assert.ok(read("src/components/demo/class-type-location-picker.tsx").includes("@/components/studio/class-type-location-picker"), "demo copy of the location picker")
const editSource = read("src/app/(dashboard)/studio/classes/[classTypeId]/page.tsx")
assert.match(editSource, /<ClassTypeLocationPicker/, "locations as a tick list")
assert.ok(editSource.indexOf("{/* The class's numbers for the chosen period */}") > editSource.indexOf('if (tab === "reports") {'), "report numbers sit on the Reports view")
assert.match(editSource, /<SegmentedControl\s+label="Settings or reports"/, "Settings / Reports use the shared switch")
const overviewSource = read("src/components/studio/classes-overview.tsx")
assert.match(overviewSource, /<SegmentedControl\s+label="Classes or events"/, "Classes / Events & pop-ups use the shared switch")
assert.match(overviewSource, /function groupEventDates\(/, "event dates grouped by start time")
assert.match(overviewSource, /const DATE_GROUPS_SHOWN = 2/, "first two dates show, the rest fold away")
assert.match(overviewSource, /<EventCard key=\{row\.id\}/, "one card per event")
const ticksSource = read("src/components/studio/class-event-settings-fields.tsx")
assert.match(ticksSource, /<Switch id=\{id\}/, "event options are switches, not browser checkboxes")

// 7. Polish round 2 (Charlie, 29 Nov): Locations and Teachers like the Classes page, a cleaner teacher profile.
{
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { matchesWords, shortNamesLabel, locationAddressLine } = require("../../src/lib/studio-list-labels") as typeof import("../../src/lib/studio-list-labels")
  assert.equal(matchesWords(["Clane", "Unit 4a, Kildare"], "kil clane"), true, "every word typed must match somewhere")
  assert.equal(matchesWords(["Clane"], "bray"), false)
  assert.equal(shortNamesLabel(["Tracey Shiels", "Rachel Loughlin", "Amy Madden"], "None", { firstNames: true }), "Tracey, Rachel +1")
  assert.equal(shortNamesLabel([], "No one scheduled"), "No one scheduled")
  assert.equal(locationAddressLine({ address: "Unit 3", city: "Kildare", state: "Kildare", zipCode: "R51 E772" }), "Unit 3, Kildare, R51 E772", "county not repeated when it is the town")
}
assert.match(read("src/app/(dashboard)/studio/locations/page.tsx"), /<LocationsOverviewView rows=\{rows\} \/>/, "Locations uses the list view")
assert.match(read("src/app/(dashboard)/studio/teachers/page.tsx"), /<TeachersOverviewView rows=\{rows\} \/>/, "Teachers uses the list view")
const profileSource = read("src/app/(dashboard)/studio/teachers/[teacherId]/page.tsx")
assert.doesNotMatch(profileSource, /<Tabs\b/, "teacher profile sections use the shared switch, not tabs")
assert.match(profileSource, /<SegmentedControl\s+label="Teacher page sections"/)
assert.match(profileSource, /tab === "schedule" \? \(\s*<TeacherWeekSchedule /, "the Schedule section shows the schedule session's week")
assert.match(profileSource, /formatCurrency\(safeExtendedStats\.revenue, teacher\.currency\)/, "revenue in the studio's currency, not always $")
assert.match(read("src/app/api/studio/teachers/[teacherId]/route.ts"), /currency: \(studio\?\.stripeCurrency \|\| "usd"\)\.toLowerCase\(\)/)

console.log("PASS: classes and events (Classes page split, description tick, event card, event links, password return)")
