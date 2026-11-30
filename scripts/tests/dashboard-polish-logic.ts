import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { contrastRatio } from "../../src/components/booking/brand-contrast"
import { buildStudioBrandCssVariables } from "../../src/lib/brand-color"
import { fitStudioLogo } from "../../src/components/layout/studio-logo"
import {
  DASHBOARD_BRAND_MIN_CONTRAST,
  buildDashboardBrandCssVariables,
  resolveDashboardDeepColor,
} from "../../src/lib/dashboard-brand"

// Polish round 1 (29 Nov 2026), from Charlie's first look at Kelly's studio.

// --- A pale studio colour no longer washes the dashboard out ---------------------------------------
// Strong colours are left exactly as they are: nothing changes for Reformed (black) or for any
// studio on CURRENT's red.
for (const strong of ["#000000", "#111111", "#e3120b", "#40644c"]) {
  assert.equal(resolveDashboardDeepColor(strong), strong, `${strong} is not touched`)
  const dashboard = buildDashboardBrandCssVariables(strong)
  for (const [name, value] of Object.entries(buildStudioBrandCssVariables(strong))) {
    assert.equal(dashboard[name], value, `${strong}: ${name} is what it was before`)
  }
}
// Pale colours (balance's and Riverflow-like sages, a sand, a mid blue) are deepened just enough.
for (const pale of ["#a3c1ad", "#9caf88", "#c8a27a", "#3b82f6", "#f4d9d0"]) {
  const deep = resolveDashboardDeepColor(pale)
  assert.notEqual(deep, pale, `${pale} is deepened`)
  const ratio = contrastRatio(deep, "#ffffff")
  assert.ok(ratio >= DASHBOARD_BRAND_MIN_CONTRAST, `${pale}: white text on ${deep} is readable (${ratio.toFixed(2)})`)
  assert.ok(ratio < DASHBOARD_BRAND_MIN_CONTRAST + 0.6, `${pale}: no darker than it needs to be (${ratio.toFixed(2)})`)
  const variables = buildDashboardBrandCssVariables(pale)
  assert.equal(variables["--studio-brand"], pale, "the studio's own colour is kept as a token")
  assert.equal(variables["--studio-deep"], deep)
  assert.equal(variables["--studio-600"], deep, "the violet classes (buttons, links, icons) draw with the deep shade")
  assert.ok(contrastRatio(variables["--studio-deep"], variables["--studio-tint"]) >= 4, `${pale}: deep text on its own tint stays readable`)
  for (const token of ["--studio-deep-strong", "--studio-tint", "--studio-tint-strong", "--studio-line"]) {
    assert.match(variables[token], /^#[0-9a-f]{6}$/, `${token} is set`)
  }
}
assert.equal(resolveDashboardDeepColor(null), "#e3120b", "no colour chosen = CURRENT's red, untouched")
assert.equal(resolveDashboardDeepColor("not-a-colour"), "#e3120b")

const layout = readFileSync("src/app/(dashboard)/layout.tsx", "utf8")
assert.match(layout, /buildDashboardBrandCssVariables\(studioPrimaryColor\)/, "the dashboard frame uses the deepened colour")
assert.match(layout, /resolveDashboardDeepColor\(studioPrimaryColor\)/, "so does the help button")
// Customers' booking pages keep their own colour rules.
assert.doesNotMatch(readFileSync("src/components/booking/booking-brand-css.ts", "utf8"), /dashboard-brand/)
assert.doesNotMatch(readFileSync("src/app/(booking)/[subdomain]/layout.tsx", "utf8"), /dashboard-brand/)

const tailwind = readFileSync("tailwind.config.js", "utf8")
for (const name of ["brand", "deep", '"deep-strong"', "tint", '"tint-strong"', "line"]) {
  assert.ok(tailwind.includes(`${name}: "var(--studio-`), `tailwind knows studio ${name}`)
}
const css = readFileSync("src/app/globals.css", "utf8")
for (const token of ["--studio-brand", "--studio-deep", "--studio-deep-strong", "--studio-tint", "--studio-tint-strong", "--studio-line"]) {
  assert.match(css, new RegExp(`${token}: #[0-9a-f]{6};`), `${token} has a value outside a studio too`)
}

// --- Motion is gentle and can be switched off ------------------------------------------------------
assert.match(css, /\.dash-card \{/)
assert.match(css, /\.dash-enter \{/)
const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce) {\n    .dash-card"))
assert.match(reduced, /\.dash-enter,\s*\.dash-bar-grow \{\s*animation: none;/, "no entry motion for people who ask for less")
assert.match(reduced, /transform: none;/, "and no lift on hover")

// --- The shared pieces other pages build on ---------------------------------------------------------
const segmented = readFileSync("src/components/ui/segmented-control.tsx", "utf8")
assert.match(segmented, /role="radiogroup"/, "one choice out of several, announced as such")
assert.match(segmented, /aria-checked=\{selected\}/)
assert.match(segmented, /event\.key === "ArrowRight"/, "arrow keys move between options")
assert.doesNotMatch(segmented, /type="radio"/, "no radio buttons")
// Polish round 2: tabs and chips are readable in every studio's colours, the chosen one is
// obvious without a pale tint, and none look like radio buttons (no outlined round pills).
assert.match(segmented, /look\?: "segmented" \| "tabs" \| "chips"/, "three looks: switcher, page tabs, filter chips")
assert.doesNotMatch(segmented, /rounded-full border/, "chips are not outlined pills")
assert.doesNotMatch(segmented, /bg-studio-tint|text-studio-deep/, "no pale tint, no studio-coloured words")
assert.match(segmented, /"bg-studio-deep text-white shadow-sm"/, "a chosen chip is solid")
assert.match(segmented, /"border-studio-deep text-gray-900"/, "a chosen tab: dark words and a solid line under it")
assert.match(segmented, /border-transparent text-gray-500/, "tabs keep their size: the line is always there, see-through when not chosen")
// Reformed black, the two sages, a very light and a very dark colour: white words on the chosen
// chip always reach 4.5:1, and the line under a tab always stands out from the page.
for (const colour of ["#000000", "#9caf88", "#a3c1ad", "#fdf6e3", "#fff59d", "#0b0b0f", "#e3120b"]) {
  const deep = resolveDashboardDeepColor(colour)
  assert.ok(contrastRatio(deep, "#ffffff") >= DASHBOARD_BRAND_MIN_CONTRAST, `${colour}: chosen chip is readable`)
}
const toolbar = readFileSync("src/components/ui/page-toolbar.tsx", "utf8")
assert.match(toolbar, /w-\[11\.5rem\]/, "the date label has a fixed width")
assert.match(toolbar, /<p className="h-4 truncate/, "the second line keeps its height when empty")
const formShell = readFileSync("src/components/ui/form-shell.tsx", "utf8")
assert.match(formShell, /sticky bottom-\[calc\(-1\*var\(--dash-pad-b,0px\)\)\]/, "the main button stays in view, on the real bottom edge")
assert.match(formShell, /mb-\[calc\(-1\*var\(--dash-pad-b,0px\)\)\]/, "the form reaches through the content area's bottom space")
assert.match(formShell, /min-h-\[calc\(100%\+var\(--dash-pad-b,0px\)\)\]/, "and a short form still reaches the bottom edge")
assert.match(formShell, /pr-\[4\.75rem\]/, "and the footer keeps clear of the help button")
// The dashboard frame says how much bottom space it adds; the demo's frame adds none (value 0).
assert.match(layout, /pb-\[calc\(env\(safe-area-inset-bottom\)\+5\.5rem\)\] \[--dash-pad-b:calc\(env\(safe-area-inset-bottom\)\+5\.5rem\)\]/)
assert.match(layout, /lg:pb-8 lg:\[--dash-pad-b:2rem\]/)
assert.doesNotMatch(readFileSync("src/app/demo/layout-client.tsx", "utf8"), /--dash-pad-b/)
assert.match(formShell, /grid-cols-1 items-start gap-6 lg:grid-cols-2/, "two columns on a computer, one on a phone")

// --- New look: nothing pinned at the foot of the menu but your name ---------------------------------
const sidebar = readFileSync("src/components/layout/sidebar.tsx", "utf8")
const profile = sidebar.slice(sidebar.indexOf("{useNewMenu ? (\n        <div className={cn(\"flex-shrink-0 border-t"), sidebar.indexOf(") : (\n      <div className={cn(\"flex-shrink-0 border-t"))
assert.ok(profile.length > 500, "the new look has its own foot of the menu")
assert.match(profile, /<DropdownMenuTrigger asChild>/)
assert.match(profile, /\{footerLinks\.map\(\(link\) => \{/, "Settings and Task tracker are inside the menu")
assert.match(profile, /<DropdownMenuItem onSelect=\{\(\) => void handleSignOut\(\)\}/, "and so is Sign out")
assert.doesNotMatch(sidebar, /\{footerLinks\.map\(renderLink\)\}/, "they are no longer pinned above the name")
// Today's look keeps its Sign out button where it was.
assert.match(sidebar, /\{!isCompact && "Sign out"\}/)

// --- New look: the logo box is the size of the picture ----------------------------------------------
assert.match(sidebar, /\{headerLogoUrl && useNewMenu \? \(/, "new look only")
const logo = readFileSync("src/components/layout/studio-logo.tsx", "utf8")
assert.match(logo, /readable\.crossOrigin = "anonymous"/, "tries to read the picture so padding can be trimmed")
assert.match(logo, /readable\.onerror = \(\) => \{/, "and shows it as it is when it may not be read")
// Polish round 2: the logo sits in the middle of the column; a square or stacked logo (balance's
// circle over its name) may be half as tall again, so it is not a small mark beside empty space.
assert.deepEqual(fitStudioLogo({ width: 298, height: 246 }, 44, 176), { width: 80, height: 66 }, "balance's stacked logo")
assert.deepEqual(fitStudioLogo({ width: 800, height: 200 }, 44, 176), { width: 176, height: 44 }, "a wide logo fills the width")
assert.deepEqual(fitStudioLogo({ width: 1200, height: 150 }, 44, 176), { width: 176, height: 22 }, "a very wide one is fitted to it")
assert.deepEqual(fitStudioLogo({ width: 100, height: 100 }, 68, 176), { width: 84, height: 84 }, "never taller than 84px")
assert.equal(fitStudioLogo({ width: 0, height: 10 }, 44, 176), null)
// Third look: back at the left, in line with the menu (centred "looks off"), still the larger size.
assert.match(logo, /className="flex w-full justify-start"/, "at the left like the rest of the column")
assert.match(sidebar, /const logoOnOwnLine = Boolean\(headerLogoUrl\) && useNewMenu && !isCompact/, "new look only")
assert.match(sidebar, /logoOnOwnLine && "absolute right-2 top-1\/2 -translate-y-1\/2"/, "the fold-away arrow is level with the middle of the logo")

console.log("PASS: pale studio colours deepened for the dashboards only, strong ones untouched; shared pieces, profile menu and logo box in place")

// --- Pop-ups take the studio's colour too ----------------------------------------------------------
// They open outside the dashboard frame, so their buttons used to fall back to CURRENT's red.
const popup = readFileSync("src/components/layout/dashboard-popup-brand.tsx", "utf8")
for (const name of ["--brand-accent", "--brand-accent-strong", "--brand-accent-soft"]) {
  assert.ok(popup.includes(`"${name}"`), `${name} is handed to the page`)
}
assert.match(popup, /body\.style\.removeProperty\(name\)/, "and taken away again when you leave the dashboard")
assert.match(layout, /brandRecord\["--studio-deep"\] !== DEFAULT_DASHBOARD_BRAND/, "a studio on CURRENT's red is skipped: nothing changes for it")
assert.match(layout, /\{popupBrand \? <DashboardPopupBrand /)
console.log("PASS: pop-up buttons use the studio's colour (red studios unchanged)")
