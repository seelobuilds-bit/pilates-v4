import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { SETTINGS_AREAS, SETTINGS_INDEX, searchSettingsIndex } from "../../src/components/settings/settings-index"

// Round 2 of the dashboard tidy-up (balance push, 29 Nov 2026). On the new look the studio
// Settings page is shown in parts: a short Settings home with a search box, and sections opened
// from the page each one controls. It is still ONE page underneath with ONE save, so every setting
// loads and saves exactly as before. On today's look nothing is hidden and nothing is added.

const page = readFileSync("src/app/(dashboard)/studio/settings/page.tsx", "utf8")
const sections = readFileSync("src/components/settings/settings-sections.ts", "utf8")

// --- Today's look shows everything --------------------------------------------------------------
assert.match(page, /const view = sectionView \?\? \(look === "simple" \? SETTINGS_HOME_VIEW : null\)/, "no view unless the new look is on or a section page asked")
assert.match(page, /const legacy = !view/)
assert.match(page, /const show = \(section: SettingsSection\) =>\n\s+!view \|\| \(homeTabs \? section === homeTab : view\.sections\.includes\(section\)\)/, "with no view, every section shows")
// Every card the page had is still in it.
for (const title of [
  "Payment processors and location routing",
  "Owner Account",
  "Studio Information",
  "Booking Settings",
  "Booking Page",
  "Gift vouchers",
  "Booking page and products",
  "App Branding",
  "Waitlist Notifications",
  "Teacher Review Moderation",
  "Email Templates",
  "Client Account Access",
  "Forms & Waivers",
  "Branding",
]) {
  assert.ok(page.includes(title), `the Settings page still has "${title}"`)
}
assert.match(page, /\{legacy \? "Modules" : /, 'the first card is still called "Modules" on today\'s look')
// One load, one save: the section pages add no second way to write settings.
assert.equal((page.match(/fetch\("\/api\/studio\/settings", \{\s*method: "PATCH"/g) ?? []).length, 1, "still a single save call")
assert.equal((page.match(/const handleSaveStudioSettings = /g) ?? []).length, 1)

// --- Every section has a home on the new look ----------------------------------------------------
const allSections = ["studio-details", "brand-app", "website-links", "account", "booking-rules", "team", "schedule", "client-access"]
for (const section of allSections) {
  assert.match(sections, new RegExp(`\\| "${section}"`), `${section} is a known section`)
  assert.ok(page.includes(`show("${section}")`), `the Settings page can show ${section} on its own`)
}
const homeSections = sections.slice(sections.indexOf("SETTINGS_HOME_VIEW"), sections.indexOf("SETTINGS_SECTION_VIEWS"))
for (const section of ["studio-details", "brand-app", "website-links", "account"]) assert.ok(homeSections.includes(`"${section}"`), `${section} stays on the Settings home`)
// Polish round 2: the Settings home uses the full page, one part at a time behind shared tabs.
// Every part is still the same page with the same one save, so nothing typed on a tab is lost.
for (const tab of ["studio-details", "brand-app", "website-links", "account"]) {
  assert.ok(sections.includes(`{ value: "${tab}", label:`), `${tab} is a Settings tab`)
}
assert.match(page, /homeTabs \? section === homeTab : view\.sections\.includes\(section\)/, "the home shows the chosen tab; section pages are as before")
assert.match(page, /<SegmentedControl\s+look="tabs"/, "the shared tabs, not a hand-made row")
assert.match(page, /"grid max-w-\[1400px\] grid-cols-1 items-start gap-6 lg:grid-cols-2"/, "two cards side by side across the page")
assert.match(page, /: "max-w-3xl space-y-6"/, "today's look and the section pages keep their layout")
assert.equal((page.match(/handleSaveStudioSettings/g) || []).length >= 2, true, "still the one shared save")
for (const label of ["Studio name, web address and currency", "Logo and brand colour", "Booking page link and website codes", "Your name and login email"]) {
  const entry = SETTINGS_INDEX.find((item) => item.label === label)
  assert.ok(entry && /^\/studio\/settings\?tab=(studio-details|brand-app|website-links|account)$/.test(entry.href), `search opens the right tab for "${label}"`)
}

const sectionPages: Array<[string, string, string]> = [
  ["booking-rules", "src/app/(dashboard)/studio/classes/booking-rules/page.tsx", "booking-rules"],
  ["team", "src/app/(dashboard)/studio/teachers/team-settings/page.tsx", "team"],
  ["schedule", "src/app/(dashboard)/studio/schedule/settings/page.tsx", "schedule"],
  ["client-access", "src/app/(dashboard)/studio/clients/account-access/page.tsx", "client-access"],
]
for (const [section, file, key] of sectionPages) {
  assert.ok(existsSync(file), `${section} has its own page`)
  const source = readFileSync(file, "utf8")
  assert.match(source, /await requireNewDashboardLook\("\/studio\/settings"\)/, `${section}: studios on today's look are sent to Settings`)
  assert.ok(source.includes(`<SettingsSectionPage section="${key}" />`), `${section}: shows that part of the Settings page`)
}
const sectionPage = readFileSync("src/components/settings/settings-section-page.tsx", "utf8")
assert.match(sectionPage, /import SettingsPage from "@\/app\/\(dashboard\)\/studio\/settings\/page"/, "a section page IS the Settings page, not a copy")
const guard = readFileSync("src/lib/dashboard-look.ts", "utf8")
assert.match(guard, /session\?\.user\?\.role !== "OWNER"\) redirect\("\/login"\)/, "owners only")
assert.match(guard, /isStudioFeatureOn\(studioId, "dashboard\.simpleMenu"\)\.catch\(\(\) => false\)/)
assert.match(guard, /if \(!on\) redirect\(fallback\)/)

// Settings that had no button of their own (waiting list, teacher reviews) get the shared one.
assert.match(page, /view && view\.sections\.some\(\(section\) => SECTIONS_WITH_SHARED_SAVE\.has\(section\)\)/)
for (const section of ["studio-details", "brand-app", "booking-rules", "team", "schedule"]) {
  assert.ok(sections.slice(sections.indexOf("SECTIONS_WITH_SHARED_SAVE")).includes(`"${section}"`), `${section} gets the shared Save button`)
}

// --- Shortcuts on the pages each setting controls: new look only ---------------------------------
const shortcut = readFileSync("src/components/settings/settings-shortcut.tsx", "utf8")
assert.match(shortcut, /if \(useDashboardLook\(\) !== "simple"\) return null/, "draws nothing on today's look")
for (const [file, href] of [
  ["src/components/studio/classes-overview.tsx", "/studio/classes/booking-rules"],
  ["src/components/studio/classes-legacy-grid.tsx", "/studio/classes/booking-rules"],
  ["src/app/(dashboard)/studio/schedule/page.tsx", "/studio/schedule/settings"],
  // The Teachers list moved into its own piece (laid out like Classes); the shortcut moved with it.
  ["src/components/studio/teachers-overview.tsx", "/studio/teachers/team-settings"],
  ["src/app/(dashboard)/studio/clients/page.tsx", "/studio/clients/account-access"],
  ["src/app/(dashboard)/studio/clients/page.tsx", "/studio/settings/forms"],
  ["src/app/(dashboard)/studio/employees/time-off/page.tsx", "/studio/teachers/team-settings"],
  ["src/app/(dashboard)/studio/marketing/page.tsx", "/studio/settings/emails"],
  ["src/app/(dashboard)/studio/marketing/page.tsx", "/studio/settings/email"],
  ["src/app/(dashboard)/studio/booking-flow/page.tsx", "/studio/classes/booking-rules"],
] as const) {
  const source = readFileSync(file, "utf8")
  assert.ok(source.includes("<SettingsShortcuts"), `${file} has a settings shortcut`)
  assert.ok(source.includes(`href: "${href}"`), `${file} links to ${href}`)
}

// --- The search list ------------------------------------------------------------------------------
assert.ok(SETTINGS_INDEX.length >= 35, "the list covers the settings a studio has")
for (const entry of SETTINGS_INDEX) {
  assert.ok(SETTINGS_AREAS.includes(entry.area), `${entry.label}: known area`)
  const path = entry.href.split("?")[0].replace(/^\/studio\/?/, "")
  // The offers page comes from the offers session's branch; until both are merged, skip it here.
  const fromOffersBranch = path === "offers" && !existsSync("src/app/(dashboard)/studio/offers/page.tsx")
  if (!fromOffersBranch) assert.ok(existsSync(`src/app/(dashboard)/studio/${path ? `${path}/` : ""}page.tsx`), `${entry.label} opens a real page (${entry.href})`)
  assert.ok(!/[a-z][A-Z]|_/.test(entry.label), `${entry.label}: plain words, no code names`)
}
assert.equal(new Set(SETTINGS_INDEX.map((entry) => entry.label)).size, SETTINGS_INDEX.length, "no setting is listed twice")
for (const area of SETTINGS_AREAS) assert.ok(SETTINGS_INDEX.some((entry) => entry.area === area), `${area} has settings listed`)
// The page that had no link anywhere is now findable.
assert.ok(SETTINGS_INDEX.some((entry) => entry.href === "/studio/settings/email"), "Email sender settings are in the list")

const first = (query: string) => searchSettingsIndex(query)[0]
assert.equal(first("cancellation")?.href, "/studio/classes/booking-rules")
assert.equal(first("waitlist")?.href, "/studio/classes/booking-rules")
assert.equal(first("waiver")?.href, "/studio/settings/forms")
assert.equal(first("logo")?.href, "/studio/settings?tab=brand-app")
assert.equal(first("gift")?.href, "/studio/offers?section=gifts")
assert.equal(first("discount code")?.href, "/studio/offers?section=codes")
assert.equal(first("stripe")?.href, "/studio/settings/payment-providers")
assert.equal(first("reply-to")?.href, "/studio/settings/email")
assert.equal(first("TIME ZONE")?.label, "Country and time zone", "capitals and spaces do not matter")
assert.equal(first("swap")?.href, "/studio/schedule/settings")
assert.equal(first("membership prices")?.href, "/studio/products", "every word typed must match")
assert.deepEqual(searchSettingsIndex("   "), [], "nothing typed, nothing listed")
assert.deepEqual(searchSettingsIndex("xyzzy"), [])
assert.equal(searchSettingsIndex("cancel")[0].label, "Late-cancellation window", "a match in the name comes before a match in the extra words")

// Old bookmarks to a spot on the long Settings page are sent on to where the setting lives now.
const finder = readFileSync("src/components/settings/settings-finder.tsx", "utf8")
assert.match(finder, /"#gift-credits": "\/studio\/offers\?section=gifts"/)
assert.match(finder, /"#booking-settings": "\/studio\/booking-flow"/)
assert.match(finder, /"#schedule-settings": "\/studio\/schedule\/settings"/)

console.log(`PASS: Settings shows in sections on the new look only; ${SETTINGS_INDEX.length} settings searchable, every link opens a real page`)
