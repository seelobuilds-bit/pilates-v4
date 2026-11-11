// The studio brand layer for customer pages, as plain CSS text. It sits on top of the shared
// `.studio-brand-scope` rules in globals.css (which stay as they are) and adds what those rules
// cannot know:
//
//   1. Readable text for any studio colour (pale brands get dark text on brand fills, and a darker
//      "ink" version of the colour wherever it is used as text on white).
//      Only for colours that really are hard to read: a normal or dark studio colour (and CURRENT's
//      default red) gets no override, so those pages look exactly as before. Pop-ups are drawn
//      outside the page and are not covered (left for later).
//   2. (Removed: pop-ups in the studio colour was part of the parked restyle.)
//   3. Phone and accessibility basics for every customer page: no zoom-on-focus in form fields, a
//      visible keyboard focus ring, and respect for "reduce motion".
//
// Presentation only. Pure functions (no React), so they can be unit tested.

import { buildShades, buildStudioBrandCssVariables } from "../../lib/brand-color"
import {
  TEXT_MIN_CONTRAST,
  buildBrandContrastCssVariables,
  contrastRatio,
  resolveBrandPalette,
} from "./brand-contrast"

/** Every CSS variable the studio scope needs: the shared set plus the contrast-safe extras. */
export function buildBookingBrandVariables(primaryColor: string | null | undefined) {
  return {
    ...buildStudioBrandCssVariables(primaryColor),
    ...buildBrandContrastCssVariables(primaryColor),
  } as Record<string, string>
}

// Brand fills: the studio colour used as a background.
const BRAND_FILLS =
  ".bg-violet-500,.bg-violet-600,.bg-violet-700,.bg-purple-500,.bg-purple-600,.bg-purple-700,.bg-primary,.from-violet-500,.from-violet-600,.from-purple-500,.from-purple-600"
// Light text classes that sit on those fills.
const TEXT_ON_FILLS =
  ".text-white,.text-violet-50,.text-violet-100,.text-violet-200,.text-purple-50,.text-purple-100,.text-purple-200,.text-primary-foreground"
// The studio colour used as text on a light surface.
const BRAND_TEXT = ".text-violet-500,.text-violet-600,.text-purple-500,.text-purple-600,.text-primary"
const BRAND_TEXT_STRONG =
  ".text-violet-700,.text-violet-800,.text-violet-900,.text-purple-700,.text-purple-800,.text-purple-900"

export function buildBookingBrandCss(primaryColor: string | null | undefined) {
  // Every value below comes from a validated `#rrggbb` colour, so it is safe to print into CSS.
  const brand = resolveBrandPalette(primaryColor)
  const shades = buildShades(brand.primary)
  const scope = ".studio-brand-scope.studio-brand-scope"
  const css: string[] = []

  // --- 1. Readable text for any studio colour ----------------------------------------------
  if (brand.isPale) {
    css.push(
      // Not on buttons painted with their own colour (e.g. the shop's accent colour set inline).
      `${scope} :is(${BRAND_FILLS}):not([style*="background"]){color:var(--studio-on-primary) !important;}`,
      `${scope} :is(${BRAND_FILLS}):not([style*="background"]) :is(${TEXT_ON_FILLS}){color:var(--studio-on-primary) !important;}`,
      // A switched-on toggle in a pale colour looks the same as a switched-off one.
      `${scope} [role="switch"][data-state="checked"]{background-color:var(--studio-accent) !important;}`
    )
  }
  // Text in the brand colour on white must reach 4.5:1 on white itself (sage #7e8b6a is 3.6:1).
  const needsInk = brand.inkAdjusted && contrastRatio(brand.primary, "#ffffff") < TEXT_MIN_CONTRAST
  if (needsInk) {
    css.push(
      `${scope} :is(${BRAND_TEXT}){color:var(--studio-ink) !important;}`,
      `${scope} :is(.hover\\:text-violet-600,.hover\\:text-violet-700,.hover\\:text-purple-600):hover{color:var(--studio-ink) !important;}`,
      `${scope} .group:hover .group-hover\\:text-violet-600{color:var(--studio-ink) !important;}`
    )
  }
  if (needsInk && contrastRatio(shades[700], "#f2f2f2") < TEXT_MIN_CONTRAST) {
    css.push(`${scope} :is(${BRAND_TEXT_STRONG}){color:var(--studio-ink) !important;}`)
  }

  // --- 3. Phone and accessibility basics ---------------------------------------------------
  css.push(
    // Long names and email addresses wrap instead of pushing the page sideways.
    `.studio-brand-scope{overflow-wrap:break-word;}`,
    // iPhones zoom the whole page when a field's text is smaller than 16px.
    `@media (max-width:640px){.studio-brand-scope :is(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]),select,textarea){font-size:16px;}}`,
    // Keyboard focus is always visible, in the studio's colour. Low specificity on purpose: anything
    // that already draws its own ring keeps it.
    `:where(.studio-brand-scope) :where(a,button,summary,[role="button"],[role="tab"],[role="switch"],[role="checkbox"],[role="radio"],[tabindex]:not([tabindex="-1"])):where(:focus-visible){outline:2px solid var(--studio-accent,currentColor);outline-offset:2px;}`,
    // "Reduce motion": no slides, fades or smooth scrolling. Spinners keep turning so a wait never
    // looks frozen.
    `@media (prefers-reduced-motion:reduce){.studio-brand-scope *:not(.animate-spin),.studio-brand-scope *:not(.animate-spin)::before,.studio-brand-scope *:not(.animate-spin)::after{animation-duration:0.01ms !important;animation-iteration-count:1 !important;transition-duration:0.01ms !important;scroll-behavior:auto !important;}}`
  )

  return css.join("\n")
}
