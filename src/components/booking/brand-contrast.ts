// Customer pages wear the studio's own colour. A studio can pick any colour, so nothing on these
// pages may assume it is dark: white text on a pale brand colour, or pale brand-coloured text on a
// white card, cannot be read. This file turns one studio colour into a small palette that is safe
// to use for fills, for text on those fills, and for brand-coloured text and icons on light surfaces.
//
// Presentation only: no data, no rules. Pure functions, safe on the server and in the browser.

import { resolveStudioPrimaryColor } from "../../lib/brand-color"

/** The darkest light surface customer text sits on (`--studio-shell`). */
const PAGE_SURFACE = "#f2f2f2"
/** Near-black used for text on pale brand fills. */
const DARK_INK = "#1a1a1a"

/**
 * White text stays on a brand-coloured fill while it clears this ratio (WCAG's floor for large text
 * and controls). Below it the text turns dark. Raising this to 4.5 would turn button text dark on
 * mid-tone brands as well.
 */
export const ON_BRAND_MIN_CONTRAST = 3
/** WCAG AA for normal-size text. */
export const TEXT_MIN_CONTRAST = 4.5
/** WCAG AA for icons, borders and large headings. */
export const GRAPHIC_MIN_CONTRAST = 3

type Rgb = { r: number; g: number; b: number }

function hexToRgb(hex: string): Rgb {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  }
}

function rgbToHex({ r, g, b }: Rgb) {
  return `#${[r, g, b]
    .map((channel) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, "0"))
    .join("")}`
}

function channelLuminance(channel: number) {
  const value = channel / 255
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

export function relativeLuminance(hex: string) {
  const { r, g, b } = hexToRgb(hex)
  return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b)
}

/** WCAG contrast ratio between two `#rrggbb` colours (1 to 21). */
export function contrastRatio(a: string, b: string) {
  const first = relativeLuminance(a)
  const second = relativeLuminance(b)
  const lighter = Math.max(first, second)
  const darker = Math.min(first, second)
  return (lighter + 0.05) / (darker + 0.05)
}

function rgbToHsl({ r, g, b }: Rgb) {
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
  return { h: ((h * 60) + 360) % 360, s, l }
}

function hslToRgb({ h, s, l }: { h: number; s: number; l: number }): Rgb {
  const chroma = (1 - Math.abs(2 * l - 1)) * s
  const segment = h / 60
  const x = chroma * (1 - Math.abs((segment % 2) - 1))
  let rgb: [number, number, number] = [0, 0, 0]
  if (segment >= 0 && segment < 1) rgb = [chroma, x, 0]
  else if (segment < 2) rgb = [x, chroma, 0]
  else if (segment < 3) rgb = [0, chroma, x]
  else if (segment < 4) rgb = [0, x, chroma]
  else if (segment < 5) rgb = [x, 0, chroma]
  else rgb = [chroma, 0, x]
  const match = l - chroma / 2
  return { r: (rgb[0] + match) * 255, g: (rgb[1] + match) * 255, b: (rgb[2] + match) * 255 }
}

/**
 * The same hue, made darker one step at a time until it reaches `minimum` contrast against
 * `against`. A colour that already passes is returned unchanged.
 */
export function darkenToContrast(hex: string, against: string, minimum: number) {
  if (contrastRatio(hex, against) >= minimum) return hex
  const hsl = rgbToHsl(hexToRgb(hex))
  let candidate = hex
  for (let lightness = hsl.l; lightness >= 0; lightness -= 0.01) {
    candidate = rgbToHex(hslToRgb({ h: hsl.h, s: hsl.s, l: Math.max(0, lightness) }))
    if (contrastRatio(candidate, against) >= minimum) return candidate
  }
  return DARK_INK
}

function hexToHslTriple(hex: string) {
  const { h, s, l } = rgbToHsl(hexToRgb(hex))
  return `${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`
}

export type StudioBrandPalette = {
  /** The studio's colour, untouched. Use it for FILLS: buttons, badges, the active step, chips. */
  primary: string
  /** Text and icons placed ON a `primary` fill: white, or near-black when the brand is pale. */
  onPrimary: string
  /** The brand colour as TEXT on white/grey surfaces (links, prices, small labels): at least 4.5:1. */
  ink: string
  /** The brand colour for ICONS, borders and large headings on white/grey surfaces: at least 3:1. */
  accent: string
  /** True when white text cannot be read on the brand colour. */
  isPale: boolean
  /** True when the brand colour itself is too light to be read as small text on white. */
  inkAdjusted: boolean
}

/**
 * One studio colour in, a readable palette out.
 *
 *   const brand = resolveBrandPalette(studio.primaryColor)
 *   <button style={{ backgroundColor: brand.primary, color: brand.onPrimary }}>Book</button>
 *   <a style={{ color: brand.ink }}>Forgot password?</a>
 *   <Calendar style={{ color: brand.accent }} />
 */
export function resolveBrandPalette(primaryColor: string | null | undefined): StudioBrandPalette {
  const primary = resolveStudioPrimaryColor(primaryColor)
  const onPrimary = contrastRatio("#ffffff", primary) >= ON_BRAND_MIN_CONTRAST ? "#ffffff" : DARK_INK
  const ink = darkenToContrast(primary, PAGE_SURFACE, TEXT_MIN_CONTRAST)
  const accent = darkenToContrast(primary, PAGE_SURFACE, GRAPHIC_MIN_CONTRAST)
  return {
    primary,
    onPrimary,
    ink,
    accent,
    isPale: onPrimary !== "#ffffff",
    inkAdjusted: ink !== primary,
  }
}

/**
 * Extra CSS variables for the studio scope, on top of `buildStudioBrandCssVariables`:
 * `--studio-on-primary`, `--studio-ink`, `--studio-accent`, and a readable `--primary-foreground`.
 */
export function buildBrandContrastCssVariables(primaryColor: string | null | undefined) {
  const brand = resolveBrandPalette(primaryColor)
  const variables: Record<string, string> = {
    "--studio-on-primary": brand.onPrimary,
    "--studio-ink": brand.ink,
    "--studio-accent": brand.accent,
  }
  // Only a pale colour needs dark text on its buttons; otherwise keep the theme's own value.
  if (brand.isPale) variables["--primary-foreground"] = hexToHslTriple(brand.onPrimary)
  // The focus ring is drawn in the brand colour: a pale one cannot be seen on white.
  if (brand.accent !== brand.primary) variables["--ring"] = hexToHslTriple(brand.accent)
  return variables
}
