import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { TEXT_MIN_CONTRAST, contrastRatio } from "../../src/components/booking/brand-contrast"
import {
  DEFAULT_PAGE_BACKGROUND,
  buildStudioPageBranding,
  isReadableLightSurface,
  lightenUntilReadable,
} from "../../src/components/booking/studio-page-branding"
import { studioHeaderLogoHeight } from "../../src/components/booking/studio-brand-header"
import { normalizeBookingPhotoUrl } from "../../src/lib/booking-photos"
import { STUDIO_FEATURES } from "../../src/lib/studio-features/registry"
import {
  DEFAULT_BOOKING_PHOTO_DISPLAY,
  bookingClassPhoto,
  getBookingPhotoDisplay,
  normalizeBookingPhotoDisplay,
  parseStudioBookingFlowConfig,
  sanitizeStudioBookingFlowConfigInput,
} from "../../src/lib/booking-flow-config"

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

// --- The switch: off by default -------------------------------------------------------------
const feature = STUDIO_FEATURES.find((entry) => entry.key === "booking.studioBranding")
assert.ok(feature, "booking.studioBranding is registered")
assert.equal(feature!.type, "boolean")
assert.equal(feature!.default, false, "studios keep today's look until CURRENT switches it on")

// --- balance (sage, deep sage, cream, Libre Baskerville + Raleway) -----------------------------
const balance = buildStudioPageBranding({
  primaryColor: "#A3C1AD",
  secondaryColor: "#40644C",
  backgroundColor: "#FAF3ED",
  surfaceColor: "#FFFFFF",
  headingFontKey: "libre-baskerville",
  bodyFontKey: "raleway",
})
// Grey helper text is 4.46:1 on her exact cream, just under 4.5, so the cream is lightened by a
// whisker (one 5% step towards white): #faf3ed -> #fbf6f2.
assert.equal(balance.palette.background, "#fbf6f2", "her cream, a touch lighter so grey text passes")
assert.equal(balance.palette.surface, "#ffffff")
assert.equal(balance.palette.ink, "#40644c", "deep sage reads on cream and white, so it is kept")
assert.equal(balance.palette.onPrimary, "#1a1a1a", "pale sage buttons get dark text")
assert.ok(contrastRatio(balance.palette.onPrimary, "#a3c1ad") >= TEXT_MIN_CONTRAST)
for (const surface of [balance.palette.background, balance.palette.surface]) {
  assert.ok(contrastRatio(balance.palette.ink, surface) >= TEXT_MIN_CONTRAST, `ink on ${surface}`)
  assert.ok(contrastRatio("#6b7280", surface) >= TEXT_MIN_CONTRAST, `grey helper text on ${surface}`)
}
assert.equal(balance.variables["--studio-shell"], "#fbf6f2")
assert.match(balance.variables["--studio-font-heading"], /Libre Baskerville/)
assert.match(balance.variables["--studio-font-heading"], /serif$/, "heading font has a system fallback")
assert.match(balance.variables["--studio-font-body"], /Raleway/)
assert.match(balance.variables["--studio-font-body"], /sans-serif$/, "body font has a system fallback")
assert.deepEqual(
  balance.fontHrefs,
  [
    "https://fonts.googleapis.com/css2?family=Libre+Baskerville:wght@400;700&display=swap",
    "https://fonts.googleapis.com/css2?family=Raleway:wght@300;400;500;600;700&display=swap",
  ],
  "only her two Google fonts load"
)
assert.ok(balance.css.split("\n").every((line) => line.startsWith(".studio-brand-full.studio-brand-full")), "every rule is scoped to the switch class")
assert.match(balance.css, /:is\(h1,h2,h3\)\{font-family:var\(--studio-font-heading\)/)
assert.match(balance.css, /--booking-font-family:var\(--studio-font-body\) !important/)
// Inline studio-colour styles (both the server's "#a3c1ad" and the browser's "rgb(163, 193, 173)")
// get dark text on sage fills and deep sage for sage-coloured words.
assert.ok(balance.css.includes('[style*="background-color:#a3c1ad"]'))
assert.ok(balance.css.includes('[style*="background-color: rgb(163, 193, 173)"]'))
assert.ok(balance.css.includes('[style^="color:#a3c1ad"]'))
assert.ok(balance.css.includes('[style*="; color: rgb(163, 193, 173)"]'))
assert.match(balance.css, /\.studio-page-namebar\{display:none !important;\}/)
// A dark studio colour with no second colour needs none of the inline fixes.
const darkBrand = buildStudioPageBranding({ primaryColor: "#111111" })
assert.ok(!darkBrand.css.includes("background-color:#111111"), "dark colours keep white text")
assert.ok(!darkBrand.css.includes("color:#111111"), "dark colours are already readable as text")

// --- Hard colours are made readable -----------------------------------------------------------
// A dark background would hide the dark text: it is lightened until grey text reads on it.
const dark = buildStudioPageBranding({ primaryColor: "#111111", backgroundColor: "#202a44" })
assert.ok(isReadableLightSurface(dark.palette.background), `dark background lightened to ${dark.palette.background}`)
assert.notEqual(dark.palette.background, "#202a44")
// A strong mid colour as background is softened the same way.
const pink = lightenUntilReadable("#ff3399")
assert.ok(isReadableLightSurface(pink))
// A pale second colour is darkened until it reads as text on both the page and the cards.
const pale = buildStudioPageBranding({ primaryColor: "#e3120b", secondaryColor: "#f5e1a4", backgroundColor: "#fffaf0" })
for (const surface of [pale.palette.background, pale.palette.surface]) {
  assert.ok(contrastRatio(pale.palette.ink, surface) >= TEXT_MIN_CONTRAST, `pale second colour ${pale.palette.ink} on ${surface}`)
}
// Rubbish in: ignored, today's grey background kept.
const junk = buildStudioPageBranding({ primaryColor: "not a colour", secondaryColor: "red", backgroundColor: "url(x)" })
assert.equal(junk.palette.background, DEFAULT_PAGE_BACKGROUND)
assert.ok(!/url\(/.test(JSON.stringify(junk)), "nothing unchecked is printed into CSS")
const darkOnly = buildStudioPageBranding({ primaryColor: "#111111", secondaryColor: "red" })
assert.ok(!darkOnly.css.includes(":is(.text-violet-500"), "no usable second colour and a readable main colour: no brand-text override")

// --- No fonts chosen: nothing to load, no font rules ------------------------------------------
const plain = buildStudioPageBranding({ primaryColor: "#111111" })
assert.deepEqual(plain.fontHrefs, [])
assert.ok(!plain.css.includes("font-family"), "no font rules")
// System fonts load nothing from Google.
assert.deepEqual(buildStudioPageBranding({ primaryColor: "#111111", headingFontKey: "classic", bodyFontKey: "system" }).fontHrefs, [])

// --- Logo size ---------------------------------------------------------------------------------
assert.equal(studioHeaderLogoHeight(100), 48)
assert.equal(studioHeaderLogoHeight(200), 96, "balance's padded logo file at 200%")
assert.equal(studioHeaderLogoHeight(400), 96, "capped so a big logo never takes over the page")
assert.equal(studioHeaderLogoHeight(50), 28)
assert.equal(studioHeaderLogoHeight(undefined), 48)

// --- Photo links --------------------------------------------------------------------------------
assert.deepEqual(normalizeBookingPhotoUrl(""), { ok: true, value: null })
assert.deepEqual(normalizeBookingPhotoUrl(null), { ok: true, value: null })
assert.deepEqual(normalizeBookingPhotoUrl("https://examplestudio.ie/assets/studio-clane-D7cqL1YX.jpg"), {
  ok: true,
  value: "https://examplestudio.ie/assets/studio-clane-D7cqL1YX.jpg",
})
assert.deepEqual(normalizeBookingPhotoUrl("http://example.com/a.jpg"), { ok: false }, "https only")
assert.deepEqual(normalizeBookingPhotoUrl("javascript:alert(1)"), { ok: false })
assert.deepEqual(normalizeBookingPhotoUrl(`https://x.test/${"a".repeat(3000)}`), { ok: false })

// --- Switched off, the pages are unchanged ------------------------------------------------------
const layout = read("src/app/(booking)/[subdomain]/layout.tsx")
assert.match(layout, /studio\?\.enabled \? studio\.branding : null/, "layout only uses the full look when the switch is on")
assert.match(layout, /fullBranding \? " studio-brand-full" : ""/)
assert.match(layout, /\{fullBranding && studio \? \(\s*<StudioBrandHeader/, "logo header only with the switch on")
const loader = read("src/lib/studio-page-branding.ts")
assert.match(loader, /if \(!enabled\) return base/, "no extra reads or styles while the switch is off")
for (const page of ["src/app/(booking)/[subdomain]/book/page.tsx", "src/app/(booking)/[subdomain]/embed/page.tsx"]) {
  const source = read(page)
  assert.match(source, /const onPrimaryColor = fullStudioBranding \? resolveBrandPalette\(primaryColor\)\.onPrimary : "#ffffff"/, page)
  assert.match(source, /const brandTextColor = fullStudioBranding \? "var\(--studio-ink\)" : primaryColor/, page)
  assert.match(source, /const showClassPhotos = fullStudioBranding && /, page)
}
assert.match(read("src/components/booking/booking-events-list.tsx"), /fullLook \? resolveBrandPalette\(primaryColor\)\.onPrimary : "#ffffff"/)
assert.match(read("src/app/api/booking/[subdomain]/events/route.ts"), /imageUrl: showEventPhotos \?/, "event photos only with the switch on")
for (const route of ["src/app/api/studio/booking-photos/route.ts", "src/app/api/studio/settings/booking-look/route.ts"]) {
  assert.match(read(route), /isStudioFeatureOn\(auth\.studioId, "booking\.studioBranding"\)/, `${route} refuses changes while the switch is off`)
}

// --- Phone apps: photos are only ADDED (never a renamed or missing field), members only, switch on ---
const mobileSchedule = read("src/app/api/mobile/schedule/route.ts")
assert.match(mobileSchedule, /const showStudioPhotos = await isStudioFeatureOn\(studio\.id, "booking\.studioBranding"\)/)
assert.match(mobileSchedule, /\.\.\.\(options\.photos\s*\?\s*\{\s*imageUrl: bookingClassPhoto\(/)
assert.match(mobileSchedule, /\.\.\.\(options\.photos \? \{ imageUrl: photoDisplay\.locations \? session\.location\.imageUrl \?\? null : null \} : \{\}\)/)
assert.match(mobileSchedule, /mapSession\(session, \{ photos: showStudioPhotos, photoDisplay: bookingSettings\.photoDisplay \}\)/)
assert.match(mobileSchedule, /const item = mapSession\(session\)\n\s*if \(!staffCounts\) return item/, "owners and instructors get no photo keys from the member branding switch")
assert.match(mobileSchedule, /imageUrl: staffClassPhoto\(session\.classType\.imageUrl\)/, "staff see the class photo only through the team app switch (apps.staffNewLook)")
const mobileSession = read("src/app/api/mobile/schedule/[sessionId]/route.ts")
assert.match(mobileSession, /\.\.\.\(showStudioPhotos \? \{ imageUrl: bookingClassPhoto\(session\.classType\.imageUrl, photoDisplay, event\.isEvent\) \} : \{\}\)/)
assert.match(mobileSession, /\.\.\.\(showStudioPhotos \? \{ imageUrl: photoDisplay\.locations \? session\.location\.imageUrl \?\? null : null \} : \{\}\)/)

// --- "No photos" choices (Booking page settings): all shown by default, each kind on its own ---------
assert.deepEqual(DEFAULT_BOOKING_PHOTO_DISPLAY, { events: true, locations: true, classTypes: true })
assert.deepEqual(normalizeBookingPhotoDisplay(undefined), DEFAULT_BOOKING_PHOTO_DISPLAY, "saved settings from before keep every photo")
assert.deepEqual(normalizeBookingPhotoDisplay({ events: false, locations: "no" }), { events: false, locations: true, classTypes: true })
assert.deepEqual(getBookingPhotoDisplay(null), DEFAULT_BOOKING_PHOTO_DISPLAY)
assert.deepEqual(parseStudioBookingFlowConfig({}).normal.photoDisplay, DEFAULT_BOOKING_PHOTO_DISPLAY)
const savedChoice = sanitizeStudioBookingFlowConfigInput({ normal: { photoDisplay: { events: true, locations: false, classTypes: false } } })
assert.deepEqual(savedChoice.normal.photoDisplay, { events: true, locations: false, classTypes: false }, "the choice survives saving")
assert.deepEqual(getBookingPhotoDisplay(savedChoice), { events: true, locations: false, classTypes: false })
const noClassPhotos = { events: true, locations: true, classTypes: false }
assert.equal(bookingClassPhoto("https://x.test/a.jpg", noClassPhotos, false), null, "classes: no photo")
assert.equal(bookingClassPhoto("https://x.test/a.jpg", noClassPhotos, true), "https://x.test/a.jpg", "an event follows the events choice")
assert.equal(bookingClassPhoto("https://x.test/a.jpg", { ...noClassPhotos, events: false }, true), null)
assert.equal(bookingClassPhoto(undefined, DEFAULT_BOOKING_PHOTO_DISPLAY, false), null)
const eventsRoute = read("src/app/api/booking/[subdomain]/events/route.ts")
assert.match(eventsRoute, /const showEventPhotos = showPhotos && getBookingPhotoDisplay\(studio\.appConfig\?\.bookingFlowConfig\)\.events/)
assert.match(eventsRoute, /imageUrl: showEventPhotos \?/)
for (const page of ["src/app/(booking)/[subdomain]/book/page.tsx", "src/app/(booking)/[subdomain]/embed/page.tsx"]) {
  const source = read(page)
  assert.match(source, /const showLocationPhotos = fullStudioBranding && photoDisplay\?\.locations !== false/, page)
  assert.match(source, /const showClassPhotos = fullStudioBranding && photoDisplay\?\.classTypes !== false/, page)
  assert.match(source, /const showEventPhotos = fullStudioBranding && photoDisplay\?\.events !== false/, page)
  assert.match(source, /imageUrl=\{showEventPhotos \? selectedSlot\.classType\.imageUrl : null\}/, `${page}: event page photo`)
  assert.match(source, /showPhotos=\{showLocationPhotos\}/, `${page}: studio picker`)
  assert.match(source, /showClassPhotos=\{showClassPhotos\}/, `${page}: class cards`)
}
const flowEditor = read("src/components/studio/studio-booking-flow-editor.tsx")
for (const id of ["booking-settings-photos-events", "booking-settings-photos-locations", "booking-settings-photos-classes"]) {
  assert.ok(flowEditor.includes(`testId="${id}"`), `${id} switch in Booking page settings`)
}
assert.match(flowEditor, /\{photosAvailable \? \(/, "photo switches only while the studio's own look is on")

// --- Database change is additive and listed ------------------------------------------------------
const sql = read("prisma/sql/add_class_type_and_location_photos.sql")
assert.match(sql, /ALTER TABLE "ClassType" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT;/)
assert.match(sql, /ALTER TABLE "Location" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT;/)
assert.ok(!/DROP|DELETE|UPDATE /i.test(sql.replace(/^--.*$/gm, "")), "additive only")

console.log("Booking studio branding logic passed")
