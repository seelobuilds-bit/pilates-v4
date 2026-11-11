import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  GRAPHIC_MIN_CONTRAST,
  ON_BRAND_MIN_CONTRAST,
  TEXT_MIN_CONTRAST,
  buildBrandContrastCssVariables,
  contrastRatio,
  darkenToContrast,
  relativeLuminance,
  resolveBrandPalette,
} from "../../src/components/booking/brand-contrast"
import { buildBookingBrandCss, buildBookingBrandVariables } from "../../src/components/booking/booking-brand-css"

const SURFACE = "#f2f2f2"

// --- The contrast maths ----------------------------------------------------------------------
assert.equal(Math.round(contrastRatio("#000000", "#ffffff")), 21)
assert.equal(contrastRatio("#ffffff", "#ffffff"), 1)
assert.equal(contrastRatio("#123456", "#abcdef"), contrastRatio("#abcdef", "#123456"), "order does not matter")
assert.ok(relativeLuminance("#ffffff") > relativeLuminance("#777777"))

// --- A dark brand (black, as on Reformed's public page) changes nothing ----------------------------
const black = resolveBrandPalette("#111111")
assert.deepEqual(
  { primary: black.primary, onPrimary: black.onPrimary, ink: black.ink, accent: black.accent },
  { primary: "#111111", onPrimary: "#ffffff", ink: "#111111", accent: "#111111" }
)
assert.equal(black.isPale, false)
assert.equal(black.inkAdjusted, false)

// --- A mid-tone brand (sage, as on Riverflow's public page) -----------------------------------------
// White button text stays; the colour is only deepened where it is used as small text.
const sage = resolveBrandPalette("#7e8b6a")
assert.equal(sage.primary, "#7e8b6a", "the fill is never changed")
assert.equal(sage.onPrimary, "#ffffff")
assert.equal(sage.isPale, false)
assert.equal(sage.accent, "#7e8b6a", "icons keep the exact brand colour (it clears 3:1)")
assert.equal(sage.inkAdjusted, true)
assert.ok(contrastRatio(sage.ink, SURFACE) >= TEXT_MIN_CONTRAST)
assert.ok(contrastRatio(sage.ink, SURFACE) < TEXT_MIN_CONTRAST + 0.6, "only as dark as it needs to be")

// --- A pale brand ------------------------------------------------------------------------------
const sand = resolveBrandPalette("#e7c9a9")
assert.equal(sand.primary, "#e7c9a9")
assert.equal(sand.isPale, true)
assert.notEqual(sand.onPrimary, "#ffffff", "white text cannot be read on a pale fill")
assert.ok(contrastRatio(sand.onPrimary, sand.primary) >= TEXT_MIN_CONTRAST)
assert.ok(contrastRatio(sand.ink, SURFACE) >= TEXT_MIN_CONTRAST)
assert.ok(contrastRatio(sand.accent, SURFACE) >= GRAPHIC_MIN_CONTRAST)
assert.ok(relativeLuminance(sand.accent) >= relativeLuminance(sand.ink), "icons stay lighter than text")

// --- Every colour a studio could pick ends up readable ------------------------------------------
for (const colour of ["#ffffff", "#fff8e1", "#ffd400", "#00e5ff", "#ff69b4", "#e3120b", "#2f6f5e", "#7a3e9d", "#000000"]) {
  const palette = resolveBrandPalette(colour)
  assert.ok(
    contrastRatio(palette.onPrimary, palette.primary) >= ON_BRAND_MIN_CONTRAST,
    `text on a ${colour} fill must be readable`
  )
  assert.ok(contrastRatio(palette.ink, SURFACE) >= TEXT_MIN_CONTRAST, `${colour} as text must be readable`)
  assert.ok(contrastRatio(palette.accent, SURFACE) >= GRAPHIC_MIN_CONTRAST, `${colour} icons must be visible`)
}

// --- Missing or broken colours fall back to the default, never to something unreadable --------
for (const broken of [null, undefined, "", "red", "#12", "javascript:alert(1)", "#e3120b;} body{display:none"]) {
  const palette = resolveBrandPalette(broken)
  assert.match(palette.primary, /^#[0-9a-f]{6}$/)
  assert.match(palette.onPrimary, /^#[0-9a-f]{6}$/)
}

// --- darkenToContrast keeps a colour that already passes --------------------------------------
assert.equal(darkenToContrast("#111111", SURFACE, 4.5), "#111111")
assert.ok(contrastRatio(darkenToContrast("#ffffff", SURFACE, 4.5), SURFACE) >= 4.5)

// --- CSS variables -------------------------------------------------------------------------------
const sandVariables = buildBrandContrastCssVariables("#e7c9a9")
assert.equal(sandVariables["--studio-on-primary"], sand.onPrimary)
assert.equal(sandVariables["--studio-ink"], sand.ink)
assert.ok(sandVariables["--ring"], "a pale brand gets a visible focus ring colour")
assert.equal(buildBrandContrastCssVariables("#111111")["--ring"], undefined, "a dark brand keeps its own ring")
const allVariables = buildBookingBrandVariables("#7e8b6a")
assert.equal(allVariables["--studio-600"], "#7e8b6a", "the shared studio variables are still there")
assert.equal(allVariables["--studio-ink"], sage.ink)

// --- The style sheet -------------------------------------------------------------------------------
const blackCss = buildBookingBrandCss("#111111")
const sageCss = buildBookingBrandCss("#7e8b6a")
const sandCss = buildBookingBrandCss("#e7c9a9")
// Fixes only (Nov 2026): the layer is rendered by the booking layout, adds no font link of its own and
// no second set of page-wide pop-up rules.
{
  const layout = readFileSync(join(process.cwd(), "src/app/(booking)/[subdomain]/layout.tsx"), "utf8")
  assert.ok(layout.includes("<BookingBrandStyle primaryColor={studio?.primaryColor} />"), "the booking layout renders the brand layer")
  assert.ok(layout.includes("buildBookingBrandVariables(studio?.primaryColor)"), "the booking layout uses the contrast-safe variables")
  assert.ok(!layout.includes("fonts.googleapis.com"), "no extra font link")
}
for (const css of [blackCss, sageCss, sandCss]) {
  assert.ok(!css.includes("body >"), "no second pop-up rule set")
  assert.ok(css.includes("font-size:16px"), "phone fields do not zoom")
  assert.ok(css.includes("prefers-reduced-motion"), "reduced motion is respected")
  assert.ok(css.includes(":focus-visible"), "keyboard focus is visible")
  assert.ok(!css.includes("<"), "nothing that could close the style tag")
}
// A dark brand gets no text overrides inside the page: nothing changes for it.
assert.ok(!blackCss.includes(".studio-brand-scope.studio-brand-scope"))
// A mid-tone brand only gets the darker text colour, not dark-on-fill text.
assert.ok(sageCss.includes(".studio-brand-scope.studio-brand-scope :is(.text-violet-500"))
assert.ok(!sageCss.includes('[role="switch"][data-state="checked"]'))
// A pale brand gets both.
assert.ok(sandCss.includes(".studio-brand-scope.studio-brand-scope :is(.bg-violet-500"))
assert.ok(sandCss.includes('[role="switch"][data-state="checked"]'))
// A hostile colour value never reaches the style sheet.
assert.ok(!buildBookingBrandCss("#e3120b;} body{display:none").includes("display:none"))

console.log("booking brand contrast logic: ok")

// Fixes only (Nov 2026): CURRENT's default red and dark studio colours get no override at all, so
// those booking pages look exactly as before; only hard-to-read colours (Riverflow's sage) change.
{
  const redCss = buildBookingBrandCss("#e3120b")
  assert.ok(!redCss.includes(".studio-brand-scope.studio-brand-scope"), "the default red is left alone")
  assert.ok(!buildBookingBrandCss(null).includes(".studio-brand-scope.studio-brand-scope"), "no colour set: left alone")
  assert.ok(!("--primary-foreground" in buildBookingBrandVariables("#111111")), "a dark colour keeps the theme's button text")
  assert.ok(!("--primary-foreground" in buildBookingBrandVariables("#e3120b")), "the default red keeps the theme's button text")
  assert.ok("--primary-foreground" in buildBookingBrandVariables("#e7c9a9"), "a pale colour gets dark button text")
}
