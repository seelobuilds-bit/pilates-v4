import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  BOOKING_SETTINGS_VIEWS,
  BOOKING_SETTINGS_VIEW_LABELS,
  FIRST_SCREEN_CHOICES,
  applyFirstScreenChoice,
  availabilityExamples,
  bookingWindowPreview,
  firstScreenChoice,
  previewNames,
  resolveBookingSettingsView,
} from "../../src/lib/booking-settings-preview"
import { formatPublicAvailability } from "../../src/lib/public-booking-availability"

// The Booking page settings (polish round, 29 Nov 2026): three short tabs, small previews, and the
// website code out of sight until asked for. Every setting the page had is still there.

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8")

// --- Tabs -------------------------------------------------------------------------------------
assert.deepEqual([...BOOKING_SETTINGS_VIEWS], ["booking", "customers", "website"])
assert.deepEqual(Object.values(BOOKING_SETTINGS_VIEW_LABELS), ["How people book", "What they see", "Your website"])
for (const view of BOOKING_SETTINGS_VIEWS) assert.equal(resolveBookingSettingsView(view), view)
for (const other of [null, undefined, "", "nonsense", "Booking"]) assert.equal(resolveBookingSettingsView(other), "booking")

// --- "How far ahead" preview ------------------------------------------------------------------
const day = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
const today = new Date(2026, 10, 29, 16, 45)
{
  const preview = bookingWindowPreview({ today, maxAdvanceBookingDays: 14, memberMaxAdvanceBookingDays: 21 })
  assert.equal(day(preview.everyoneUntil), "2026-12-13")
  assert.equal(day(preview.membersUntil), "2026-12-20")
  assert.equal(preview.membersGetLonger, true)
  assert.equal(preview.everyoneShare, 67)
  assert.equal(preview.opensOn, null)
}
{
  // Members never get less than everyone, whatever was stored.
  const preview = bookingWindowPreview({ today, maxAdvanceBookingDays: 30, memberMaxAdvanceBookingDays: 7 })
  assert.equal(day(preview.membersUntil), day(preview.everyoneUntil))
  assert.equal(preview.membersGetLonger, false)
  assert.equal(preview.everyoneShare, 100)
}
{
  // Across a month end and a year end.
  const preview = bookingWindowPreview({ today: new Date(2026, 11, 20), maxAdvanceBookingDays: 14, memberMaxAdvanceBookingDays: 14 })
  assert.equal(day(preview.everyoneUntil), "2027-01-03")
}
{
  // Nonsense numbers fall back to one day rather than breaking the page.
  const preview = bookingWindowPreview({ today, maxAdvanceBookingDays: 0, memberMaxAdvanceBookingDays: Number.NaN })
  assert.equal(day(preview.everyoneUntil), "2026-11-30")
  assert.equal(preview.everyoneShare, 100)
}
// An opening date is only mentioned while it is still to come.
assert.equal(day(bookingWindowPreview({ today, maxAdvanceBookingDays: 14, memberMaxAdvanceBookingDays: 14, bookingStartDate: "2026-12-05" }).opensOn as Date), "2026-12-05")
for (const past of ["2026-11-29", "2026-01-01", "", null, "soon", "2026-13-40x"]) {
  assert.equal(bookingWindowPreview({ today, maxAdvanceBookingDays: 14, memberMaxAdvanceBookingDays: 14, bookingStartDate: past }).opensOn, null, `no opening line for ${past}`)
}

// --- "What customers see" preview -------------------------------------------------------------
// The words come from the helper the real booking page uses, so the preview can't drift from it.
for (const display of ["exact", "low_only", "hidden"] as const) {
  for (const threshold of [1, 2, 3, 5, 9, 99]) {
    const examples = availabilityExamples(display, threshold)
    assert.deepEqual(examples.map((example) => example.kind), ["plenty", "nearlyFull", "full"])
    for (const example of examples) {
      assert.equal(
        example.label,
        formatPublicAvailability({ spotsLeft: example.spotsLeft, capacity: example.capacity, display, lowAvailabilityThreshold: threshold, fullLabel: "Waitlist" })
      )
      assert.ok(example.spotsLeft >= 0 && example.spotsLeft <= example.capacity)
    }
    assert.ok(examples[0].spotsLeft > examples[1].spotsLeft, "the roomy class has more room than the nearly full one")
    assert.equal(examples[2].label, "Waitlist")
  }
}
assert.deepEqual(availabilityExamples("exact", 3).map((example) => example.label), ["6/10 spots left", "2/10 spots left", "Waitlist"])
assert.deepEqual(availabilityExamples("low_only", 3).map((example) => example.label), ["Available", "2 spots remaining", "Waitlist"])
assert.deepEqual(availabilityExamples("low_only", 1).map((example) => example.label), ["Available", "1 spot remaining", "Waitlist"])
assert.deepEqual(availabilityExamples("hidden", 3).map((example) => example.label), ["Available", "Available", "Waitlist"])
// A stored limit outside 1-99 can't break the example.
assert.equal(availabilityExamples("low_only", 0)[1].label, "1 spot remaining")
assert.equal(availabilityExamples("low_only", 500)[0].label, "10 spots remaining")

assert.deepEqual(previewNames({ hideClassTypeNames: false, hideTeacherNames: false, className: "Reformer Flow", teacherName: "Anna Byrne" }), { className: "Reformer Flow", teacherName: "Anna Byrne" })
assert.deepEqual(previewNames({ hideClassTypeNames: true, hideTeacherNames: true, className: "Reformer Flow", teacherName: "Anna Byrne" }), { className: "Class", teacherName: "Instructor" })
assert.deepEqual(previewNames({ hideClassTypeNames: false, hideTeacherNames: false }), { className: "Reformer Pilates", teacherName: "Your teacher" })

// --- First screen: step by step, timetable, or both (polish round 2) ---------------------------
// One plain choice over two saved settings: which way opens first, and whether members can switch.
assert.deepEqual([...FIRST_SCREEN_CHOICES], ["guided", "schedule", "both"])
assert.equal(firstScreenChoice({ defaultPublicView: "guided", publicViewToggleEnabled: true }), "both")
assert.equal(firstScreenChoice({ defaultPublicView: "schedule", publicViewToggleEnabled: true }), "both")
assert.equal(firstScreenChoice({ defaultPublicView: "guided", publicViewToggleEnabled: false }), "guided")
assert.equal(firstScreenChoice({ defaultPublicView: "schedule", publicViewToggleEnabled: false }), "schedule")
// A studio that never saved anything gets the switch, as the booking page itself does.
assert.equal(firstScreenChoice({}), "both")
{
  const saved = { defaultPublicView: "schedule" as const, publicViewToggleEnabled: false, maxAdvanceBookingDays: 14 }
  // One way on its own takes the switch away and opens that way.
  assert.deepEqual(applyFirstScreenChoice(saved, "guided"), { ...saved, defaultPublicView: "guided", publicViewToggleEnabled: false })
  assert.deepEqual(applyFirstScreenChoice({ ...saved, publicViewToggleEnabled: true }, "schedule"), { ...saved, publicViewToggleEnabled: false })
  // Both keeps whichever way opens first today, and touches nothing else.
  assert.deepEqual(applyFirstScreenChoice(saved, "both"), { ...saved, publicViewToggleEnabled: true })
  assert.deepEqual(applyFirstScreenChoice({ ...saved, defaultPublicView: "guided" }, "both"), { ...saved, defaultPublicView: "guided", publicViewToggleEnabled: true })
  // "Which one opens first?" changes only that.
  assert.deepEqual(applyFirstScreenChoice(saved, "both", "guided"), { ...saved, defaultPublicView: "guided", publicViewToggleEnabled: true })
  assert.deepEqual(applyFirstScreenChoice(saved, "both", "schedule"), { ...saved, publicViewToggleEnabled: true })
  // Every choice round-trips.
  for (const choice of FIRST_SCREEN_CHOICES) assert.equal(firstScreenChoice(applyFirstScreenChoice(saved, choice)), choice)
}
// The real booking pages read the same two settings the same way (missing = switch shown).
for (const page of ["src/app/(booking)/[subdomain]/book/page.tsx", "src/app/(booking)/[subdomain]/embed/page.tsx"]) {
  assert.ok(read(page).includes("bookingFlowSettings?.publicViewToggleEnabled !== false"), `${page} shows the switch unless it is off`)
}

// --- The page still sets every setting it had ---------------------------------------------------
const editor = read("src/components/studio/studio-booking-flow-editor.tsx")
for (const setting of ["defaultPublicView", "applyFirstScreenChoice", "buyCreditsOnlyEnabled", "bookingStartDate", "maxAdvanceBookingDays", "memberMaxAdvanceBookingDays", "nextPeriodMembershipCredits", "failedPaymentGraceDays", "publicAvailabilityDisplay", "lowAvailabilityThreshold", "hideClassTypeNames", "hideTeacherNames", "toggleHiddenClassType", "toggleHiddenTeacher", "showSubscriptionPlans", "showBundles", "showCourses", "headline", "subheadline"]) {
  assert.ok(editor.includes(setting), `Booking page still sets ${setting}`)
}
for (const group of ["First screen", "How far ahead", "What customers see"]) {
  assert.ok(editor.includes(`title="${group}"`), `Booking page group: ${group}`)
}
// The two "hide names" settings read as "Show ..." switches now; on must still mean "not hidden".
assert.match(editor, /title="Show class names"[\s\S]{0,160}checked=\{!value\.normal\.hideClassTypeNames\}[\s\S]{0,160}hideClassTypeNames: !shown/)
assert.match(editor, /title="Show teacher names"[\s\S]{0,180}checked=\{!value\.normal\.hideTeacherNames\}[\s\S]{0,160}hideTeacherNames: !shown/)
// All three choices for spaces left, and all three first screens, are still offered.
for (const value of ['value: "exact"', 'value: "low_only"', 'value: "hidden"', 'applyFirstScreenChoice(normal, "guided")', 'applyFirstScreenChoice(normal, "schedule")', 'applyFirstScreenChoice(normal, "both")', 'applyFirstScreenChoice(normal, "both", next)']) {
  assert.ok(editor.includes(value), `Booking page offers ${value}`)
}
// Members can never be given fewer days than everyone.
assert.match(editor, /minValue=\{value\.normal\.maxAdvanceBookingDays\}/)
assert.doesNotMatch(editor, /type="radio"/, "choices are pills or picture cards, never radio buttons")
// Dates on the bar are written the studio's way round (day first for Ireland and the UK).
assert.match(editor, /formatLocalDate\(date, \{ weekday: "short", day: "numeric", month: "short" \}\)/)
assert.doesNotMatch(editor, /Intl\.DateTimeFormat|toLocaleDateString/)

const page = read("src/app/(dashboard)/studio/booking-flow/page.tsx")
// One tab at a time, and the tab the editor doesn't draw is the website one.
assert.match(page, /view === "booking" \|\| view === "customers" \? \(\s*<StudioBookingFlowEditor\s+view=\{view\}/)
assert.match(page, /<VideoBoxSettings value=\{studio\.bookingFlow\} disabled=\{disabled\} onChange=\{setBookingFlow\} \/>/)
// The four website boxes, each with its link and its code.
for (const box of ['key: "booking"', 'key: "events"', 'key: "account"', 'key: "vault"']) assert.ok(page.includes(box), `website box ${box}`)
for (const code of ["bookingEmbedCode", "eventsEmbedCode", "accountEmbedCode", "vaultEmbedCode"]) assert.ok(page.includes(`code: ${code}`), `website code ${code}`)
// The code is never on the page itself: only inside the pop-up, with its own copy button.
assert.doesNotMatch(page, /<textarea/)
assert.equal(page.split("openBox?.code").length - 1, 2, "the code appears in the pop-up only (shown once, copied once)")
assert.match(page, /title="Get the code for your website"/)
assert.match(page, /copy\(openBox\?\.code \|\| "", "code"\)/)
assert.match(page, /copy\(bookingUrl, "link"\)/)
// Saving is unchanged: same route, same "changed elsewhere" guard; nothing saves by itself.
assert.match(page, /bookingFlowConfig: studio\.bookingFlow,\s*bookingFlowConfigVersion: studio\.bookingFlowVersion,/)
assert.equal(page.split('method: "PATCH"').length - 1, 1)
assert.equal(page.split("onClick={saveBookingFlow}").length - 1, 2, "Save in the header and in the unsaved-changes bar")
assert.match(page, /const unsaved = savedFlow !== null && JSON\.stringify\(studio\.bookingFlow\) !== savedFlow/)

// --- Page tabs (polish round 2): the shared underlined tabs, never restyled here -----------------
// Charlie: the section rows "still look like radio buttons". Both rows use the shared look="tabs".
const offersHub = read("src/components/studio/offers/offers-hub.tsx")
for (const [name, source, label] of [
  ["Booking page", page, "Booking page settings"],
  ["Offers & codes", offersHub, "Offers and codes"],
] as const) {
  const start = source.indexOf(`label="${label}"`)
  assert.ok(start > 0, `${name} has its tab row`)
  const row = source.slice(start, source.indexOf("options=", start))
  assert.match(row, /look="tabs"/, `${name} sections use the shared tabs`)
  assert.doesNotMatch(row, /className=/, `${name} does not restyle the shared tabs`)
}
assert.match(read("src/components/ui/segmented-control.tsx"), /look\?: "segmented" \| "tabs" \| "chips"/)

console.log("booking page settings logic passed")
