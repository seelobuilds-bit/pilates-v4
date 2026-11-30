// The studio's full look on customer web pages (switch `booking.studioBranding`, off by default):
// background colour, a second brand colour, heading and body fonts. It sits on top of the
// one-colour brand layer (./booking-brand-css.ts), which stays exactly as it is, and only adds CSS
// under `.studio-brand-full`, a class the layout puts on the page only while the switch is on.
//
// Every colour is checked before it is used, so text stays readable whatever the studio picks:
//   - The background must keep dark text and grey helper text readable (at least 4.5:1 for grey
//     text). A darker or very strong background is lightened until it passes.
//   - The second colour is used as text (links, prices, small labels) and icons. It is darkened
//     until it reads at 4.5:1 on both the background and the white cards.
// Presentation only. Pure functions (no React, no database), so they can be unit tested.

import { normalizeHexColor } from "../../lib/brand-color"
import { resolveEmbedFontFamily, resolveEmbedFontGoogleHref, isEmbedFontKey } from "../../lib/embed-fonts"
import { TEXT_MIN_CONTRAST, contrastRatio, darkenToContrast, resolveBrandPalette } from "./brand-contrast"

/** Grey helper text used all over the booking pages (Tailwind gray-500). */
const HELPER_TEXT = "#6b7280"
/** Main text (Tailwind gray-900). */
const MAIN_TEXT = "#111827"
/** Today's page background behind the cards, kept when the studio sets none. */
export const DEFAULT_PAGE_BACKGROUND = "#f2f2f2"

export type StudioPageBrandingInput = {
  primaryColor: string | null | undefined
  /** The second brand colour (stored as the "strong" brand colour). */
  secondaryColor?: string | null
  /** The page background colour (stored as the brand "canvas" colour). */
  backgroundColor?: string | null
  /** Card colour; white when the studio sets a background and no card colour. */
  surfaceColor?: string | null
  headingFontKey?: string | null
  bodyFontKey?: string | null
}

export type StudioPageBranding = {
  /** CSS variables for the studio scope element (merged over the one-colour variables). */
  variables: Record<string, string>
  /** Extra CSS rules, all scoped under `.studio-brand-full`. Safe to print: built from checked values. */
  css: string
  /** Google Fonts style sheets to load for this studio only (none for system fonts). */
  fontHrefs: string[]
  /** The checked colours, for components that colour things inline. */
  palette: {
    primary: string
    onPrimary: string
    /** Brand colour as text/icons on the page and on cards: the second colour when set, readable. */
    ink: string
    background: string
    surface: string
    border: string
  }
}

type Rgb = { r: number; g: number; b: number }

function toRgb(hex: string): Rgb {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  }
}

function toHex({ r, g, b }: Rgb) {
  return `#${[r, g, b].map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")).join("")}`
}

/** `weight` of `to` mixed into `from` (0 = from, 1 = to). */
export function mixHex(from: string, to: string, weight: number) {
  const a = toRgb(from)
  const b = toRgb(to)
  const w = Math.max(0, Math.min(1, weight))
  return toHex({ r: a.r + (b.r - a.r) * w, g: a.g + (b.g - a.g) * w, b: a.b + (b.b - a.b) * w })
}

/** True when grey helper text and main text are both readable on `hex`. */
export function isReadableLightSurface(hex: string) {
  return contrastRatio(HELPER_TEXT, hex) >= TEXT_MIN_CONTRAST && contrastRatio(MAIN_TEXT, hex) >= 7
}

/** The same colour, mixed with white one step at a time until text on it is readable. */
export function lightenUntilReadable(hex: string) {
  if (isReadableLightSurface(hex)) return hex
  for (let weight = 0.05; weight <= 1; weight += 0.05) {
    const candidate = mixHex(hex, "#ffffff", weight)
    if (isReadableLightSurface(candidate)) return candidate
  }
  return "#ffffff"
}

function hslTriple(hex: string) {
  const { r, g, b } = toRgb(hex)
  const red = r / 255
  const green = g / 255
  const blue = b / 255
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const delta = max - min
  const l = (max + min) / 2
  let h = 0
  if (delta !== 0) {
    if (max === red) h = ((green - blue) / delta) % 6
    else if (max === green) h = (blue - red) / delta + 2
    else h = (red - green) / delta + 4
  }
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1))
  return `${Math.round(((h * 60) + 360) % 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`
}

/** Darkened until it reads at `minimum` on every one of `surfaces`. */
function darkenForAll(hex: string, surfaces: string[], minimum: number) {
  let colour = hex
  for (const surface of surfaces) colour = darkenToContrast(colour, surface, minimum)
  // Darkening for a later surface never makes an earlier one worse, but check once more anyway.
  return surfaces.every((surface) => contrastRatio(colour, surface) >= minimum) ? colour : "#1a1a1a"
}

function fontStack(key: string | null | undefined) {
  if (!isEmbedFontKey(key)) return null
  return { family: resolveEmbedFontFamily(key), href: resolveEmbedFontGoogleHref(key) }
}

// Brand-coloured text classes on light surfaces (the same list the one-colour layer remaps).
const BRAND_TEXT =
  ".text-violet-500,.text-violet-600,.text-violet-700,.text-purple-500,.text-purple-600,.text-purple-700,.text-primary"

export function buildStudioPageBranding(input: StudioPageBrandingInput): StudioPageBranding {
  const brand = resolveBrandPalette(input.primaryColor)
  const requestedBackground = normalizeHexColor(input.backgroundColor)
  const background = requestedBackground ? lightenUntilReadable(requestedBackground) : DEFAULT_PAGE_BACKGROUND
  const requestedSurface = normalizeHexColor(input.surfaceColor)
  const surface = requestedSurface
    ? lightenUntilReadable(requestedSurface)
    : requestedBackground
      ? "#ffffff"
      : "#f9f9f9"
  const border = mixHex(background, "#000000", 0.1)
  const secondary = normalizeHexColor(input.secondaryColor)
  // Checked against this studio's own page and card colours, not just white.
  const ink = darkenForAll(secondary || brand.primary, [background, surface], TEXT_MIN_CONTRAST)

  const heading = fontStack(input.headingFontKey)
  const body = fontStack(input.bodyFontKey)

  const variables: Record<string, string> = {
    "--studio-shell": background,
    "--studio-surface": surface,
    "--studio-surface-muted": border,
    "--studio-ink": ink,
    "--background": hslTriple(background),
    "--card": hslTriple(surface),
    "--popover": hslTriple(surface),
    "--border": hslTriple(border),
    "--input": hslTriple(border),
  }
  if (heading) variables["--studio-font-heading"] = heading.family
  if (body) variables["--studio-font-body"] = body.family

  const scope = ".studio-brand-full.studio-brand-full"
  const css: string[] = []
  if (body) {
    css.push(
      `${scope}{font-family:var(--studio-font-body);}`,
      // Booking pages set their own font on an inner wrapper; the studio's body font wins there too.
      `${scope} .booking-font-scope{--booking-font-family:var(--studio-font-body) !important;}`
    )
  }
  if (heading) {
    css.push(`${scope} :is(h1,h2,h3){font-family:var(--studio-font-heading) !important;letter-spacing:0;}`)
  }
  const inkForText = Boolean(secondary) || ink !== brand.primary
  if (inkForText) {
    // Brand-coloured words and icons use the readable brand colour (the second colour when set).
    css.push(`${scope} :is(${BRAND_TEXT}){color:var(--studio-ink) !important;}`)
  }

  // Many customer pages colour things inline with the studio colour (style="color: …" and
  // style="background-color: …"), which the class-based rules above can't reach. These rules match
  // the studio's exact colour in those inline styles, both as the server writes it (#a3c1ad) and as
  // the browser rewrites it (rgb(163, 193, 173)), so the whole account area, shop, vault and
  // checkout stay readable without touching each page.
  const { r, g, b } = toRgb(brand.primary)
  const hex = brand.primary
  const rgb = `rgb(${r}, ${g}, ${b})`
  if (brand.isPale) {
    const fills = [
      `[style*="background-color:${hex}"]`,
      `[style*="background-color: ${rgb}"]`,
      `[style*="background:${hex}"]`,
      `[style*="background: ${rgb}"]`,
      `[style*="gradient(135deg, ${hex} 0%"]`,
      `[style*="gradient(135deg, ${rgb} 0%"]`,
    ].join(",")
    css.push(
      `${scope} :is(${fills}){color:var(--studio-on-primary) !important;}`,
      // Any white or see-through white text on the fill (text-white, text-white/85, hover:text-white…).
      `${scope} :is(${fills}) [class*="text-white"]{color:var(--studio-on-primary) !important;}`
    )
  }
  if (inkForText) {
    const texts = [
      `[style^="color:${hex}"]`,
      `[style*=";color:${hex}"]`,
      `[style^="color: ${rgb}"]`,
      `[style*="; color: ${rgb}"]`,
    ].join(",")
    css.push(`${scope} :is(${texts}){color:var(--studio-ink) !important;}`)
  }

  // Pages that paint their own light-grey backdrop get the studio's background instead.
  css.push(`${scope} :is(.bg-gradient-to-br.from-gray-50,.bg-gradient-to-b.from-gray-50,.bg-gradient-to-br.from-slate-50){background:var(--studio-shell) !important;}`)
  // The account page's own studio-name bar: the logo header above already shows who this is.
  css.push(`${scope} .studio-page-namebar{display:none !important;}`, `${scope} .studio-page-name{display:none !important;}`)

  return {
    variables,
    css: css.join("\n"),
    fontHrefs: [heading?.href, body?.href].filter((href, index, all): href is string => Boolean(href) && all.indexOf(href) === index),
    palette: { primary: brand.primary, onPrimary: brand.onPrimary, ink, background, surface, border },
  }
}
