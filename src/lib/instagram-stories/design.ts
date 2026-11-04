import { EMBED_FONT_OPTIONS } from "../embed-fonts"
import type { StoryBackground, StoryPhotoOverlay } from "./backgrounds"
import {
  printedShortLink,
  spotsLeftLabel,
  storyCallToActionCopy,
  storyDateLabel,
  storyShortDateLabel,
  storyTimeLabel,
  usesUsDateStyle,
  type StoryCallToAction,
  type StoryDesignStyle,
} from "./logic"

// Everything one story picture needs, worked out once and saved with the post, so the picture
// Instagram fetched can be drawn again later exactly as it was (the log shows it).

export type StoryFont = { family: string; sourceUrl: string | null }

/** One class on a story. A story with several classes lists them soonest first. */
export type StoryDesignClass = {
  classSessionId: string
  className: string
  dateLabel: string
  shortDateLabel: string
  timeLabel: string
  startTime: string
  teacherName: string | null
  locationName: string | null
  spotsLeft: number
  spotsLabel: string
}

export type StoryDesign = {
  /** 1: one class (saved before stories could hold several). 2: adds `classes`. */
  version: 1 | 2
  style: StoryDesignStyle
  studioName: string
  logoUrl: string | null
  colors: { background: string; text: string; muted: string; accent: string; accentText: string; decoration: string }
  fonts: { display: StoryFont; body: StoryFont }
  headline: string
  className: string
  dateLabel: string
  timeLabel: string
  teacherName: string | null
  locationName: string | null
  spotsLeft: number
  spotsLabel: string
  callToAction: StoryCallToAction
  cta: { lead: string; link: string | null; linkLead: string | null }
  /** Every class on the story (version 2). The single-class fields above repeat the first one. */
  classes?: StoryDesignClass[]
  /**
   * The background the story was drawn on. Missing on stories saved before photo backgrounds
   * (they are plain). With a photo, `colors` are the photo colours (`colors.background` is the wash).
   */
  background?: StoryBackground
}

/** The classes on a saved story, also for version 1 designs (one class, start time from the post). */
export function storyDesignClasses(design: StoryDesign, fallback: { classSessionId: string; startTime: Date }): StoryDesignClass[] {
  if (Array.isArray(design?.classes) && design.classes.length > 0) return design.classes
  return [
    {
      classSessionId: fallback.classSessionId,
      className: design?.className ?? "Class",
      dateLabel: design?.dateLabel ?? "",
      shortDateLabel: design?.dateLabel ?? "",
      timeLabel: design?.timeLabel ?? "",
      startTime: fallback.startTime.toISOString(),
      teacherName: design?.teacherName ?? null,
      locationName: design?.locationName ?? null,
      spotsLeft: design?.spotsLeft ?? 0,
      spotsLabel: design?.spotsLabel ?? "",
    },
  ]
}

export type StoryBrandSource = {
  name: string
  country?: string | null
  primaryColor?: string | null
  logoUrl?: string | null
  brandingConfig?: {
    primaryColor?: string | null
    canvasColor?: string | null
    textPrimary?: string | null
    logoUrl?: string | null
  } | null
  typographyConfig?: {
    displayFontKey?: string | null
    bodyFontKey?: string | null
    displayFontFamily?: string | null
    bodyFontFamily?: string | null
    displayFontSourceUrl?: string | null
    bodyFontSourceUrl?: string | null
  } | null
}

const DEFAULT_PRIMARY = "#e3120b"
const WHITE = "#ffffff"
const INK = "#141414"

type Rgb = [number, number, number]

export function parseHexColor(value: string | null | undefined): Rgb | null {
  const hex = String(value || "").trim().replace(/^#/, "")
  const full = /^[0-9a-f]{3}$/i.test(hex) ? hex.split("").map((c) => c + c).join("") : hex
  if (!/^[0-9a-f]{6}$/i.test(full)) return null
  return [0, 2, 4].map((index) => parseInt(full.slice(index, index + 2), 16)) as Rgb
}

function toHex(rgb: Rgb) {
  return `#${rgb.map((part) => Math.round(Math.min(255, Math.max(0, part))).toString(16).padStart(2, "0")).join("")}`
}

/** Blend two colours: amount 0 = a, 1 = b. */
export function mixColors(a: string, b: string, amount: number) {
  const left = parseHexColor(a) || [0, 0, 0]
  const right = parseHexColor(b) || [0, 0, 0]
  return toHex(left.map((part, index) => part + (right[index] - part) * amount) as Rgb)
}

export function relativeLuminance(color: string) {
  const rgb = parseHexColor(color) || [0, 0, 0]
  const [r, g, b] = rgb.map((part) => {
    const value = part / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(a: string, b: string) {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

/** White or near-black, whichever reads better on the background. */
export function readableTextOn(background: string) {
  return contrastRatio(WHITE, background) >= contrastRatio(INK, background) ? WHITE : INK
}

/** Darken (or lighten) a colour until it reads on the background, for accents on light designs. */
function ensureContrast(color: string, background: string, minimum: number) {
  let result = color
  const target = relativeLuminance(background) > 0.4 ? INK : WHITE
  for (let step = 0; step < 10 && contrastRatio(result, background) < minimum; step += 1) {
    result = mixColors(result, target, 0.2)
  }
  return result
}

export function buildStoryColors(style: StoryDesignStyle, brand: StoryBrandSource) {
  const primary = parseHexColor(brand.brandingConfig?.primaryColor) ? brand.brandingConfig!.primaryColor! : parseHexColor(brand.primaryColor) ? brand.primaryColor! : DEFAULT_PRIMARY
  if (style === "BRAND") {
    const background = primary
    // Story text is large, so white is kept on mid-tone brand colours (a sage green) down to a 3.2 contrast.
    const text = contrastRatio(WHITE, background) >= 3.2 ? WHITE : readableTextOn(background)
    return {
      background,
      text,
      muted: mixColors(text, background, 0.28),
      accent: text,
      accentText: background,
      decoration: mixColors(background, text, 0.07),
    }
  }
  const canvas = brand.brandingConfig?.canvasColor
  const background = parseHexColor(canvas) && relativeLuminance(canvas!) > 0.6 ? canvas! : mixColors(primary, WHITE, 0.92)
  const storedText = brand.brandingConfig?.textPrimary
  const text = parseHexColor(storedText) && contrastRatio(storedText!, background) >= 7 ? storedText! : INK
  const accent = ensureContrast(primary, background, 3)
  return {
    background,
    text,
    muted: mixColors(text, background, 0.35),
    accent,
    accentText: readableTextOn(accent),
    decoration: mixColors(background, accent, 0.09),
  }
}

/**
 * Colours for a story on a photo. The photo is washed with `background` (dark and tinted with the
 * brand colour, or light) until the text reads; the accent stays the brand colour where it can.
 */
export function buildPhotoStoryColors(overlay: StoryPhotoOverlay, brand: StoryBrandSource) {
  const primary = parseHexColor(brand.brandingConfig?.primaryColor) ? brand.brandingConfig!.primaryColor! : parseHexColor(brand.primaryColor) ? brand.primaryColor! : DEFAULT_PRIMARY
  if (overlay === "LIGHT") {
    const background = mixColors(primary, WHITE, 0.93)
    const accent = ensureContrast(primary, background, 3)
    return { background, text: INK, muted: mixColors(INK, background, 0.3), accent, accentText: readableTextOn(accent), decoration: background }
  }
  const background = mixColors(primary, "#000000", 0.84)
  const accent = contrastRatio(primary, background) >= 3 ? primary : WHITE
  return { background, text: WHITE, muted: mixColors(WHITE, background, 0.22), accent, accentText: readableTextOn(accent), decoration: background }
}

// Fonts that are not on Google Fonts get the closest Google font, so every studio has a real typeface.
const NON_GOOGLE_FONT_FALLBACK: Record<string, string> = {
  inter: "Inter",
  system: "Inter",
  clean: "Inter",
  classic: "Gelasio",
  mono: "Inconsolata",
}

export function googleFamilyForFontKey(key: string | null | undefined) {
  const option = EMBED_FONT_OPTIONS.find((item) => item.key === key)
  if (!option) return null
  if ("googleHref" in option && option.googleHref) {
    const match = option.googleHref.match(/family=([^:&]+)/)
    if (match) return decodeURIComponent(match[1].replace(/\+/g, " "))
  }
  return NON_GOOGLE_FONT_FALLBACK[option.key] || null
}

function resolveStoryFont(key: string | null | undefined, family: string | null | undefined, sourceUrl: string | null | undefined, fallback: string): StoryFont {
  const customSource = sourceUrl && /\.(ttf|otf|woff)(\?|$)/i.test(sourceUrl) ? sourceUrl : null
  if (customSource && family?.trim()) return { family: family.trim(), sourceUrl: customSource }
  return { family: googleFamilyForFontKey(key) || family?.trim() || fallback, sourceUrl: null }
}

export function buildStoryFonts(brand: StoryBrandSource) {
  const typography = brand.typographyConfig
  return {
    display: resolveStoryFont(typography?.displayFontKey || "instrument-serif", typography?.displayFontFamily, typography?.displayFontSourceUrl, "Instrument Serif"),
    body: resolveStoryFont(typography?.bodyFontKey || "dm-sans", typography?.bodyFontFamily, typography?.bodyFontSourceUrl, "DM Sans"),
  }
}

export type StoryDesignClassInput = {
  id?: string
  name: string
  startTime: Date
  /** The class's own time zone (falls back to the design's). */
  timeZone?: string
  capacity: number
  booked: number
  teacherFirstName: string | null
  locationName: string | null
  showLocation: boolean
}

export function buildStoryDesign(params: {
  style: StoryDesignStyle
  callToAction: StoryCallToAction
  headline: string
  brand: StoryBrandSource
  timeZone: string
  appBaseUrl: string
  shortCode: string
  /** One class (the original story)... */
  classInfo?: StoryDesignClassInput
  /** ...or several, which are listed soonest first. */
  classes?: StoryDesignClassInput[]
  /** Plain (the design colour) when left out. */
  background?: StoryBackground
}): StoryDesign {
  const usStyle = usesUsDateStyle(params.brand.country)
  const inputs = (params.classes?.length ? params.classes : params.classInfo ? [params.classInfo] : []).slice().sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
  if (inputs.length === 0) throw new Error("A story needs at least one class.")
  const classes: StoryDesignClass[] = inputs.map((input) => {
    const timeZone = input.timeZone || params.timeZone
    const spotsLeft = Math.max(0, input.capacity - input.booked)
    return {
      classSessionId: input.id ?? "",
      className: input.name.replace(/\s+/g, " ").trim().slice(0, 60),
      dateLabel: storyDateLabel(input.startTime, timeZone, usStyle),
      shortDateLabel: storyShortDateLabel(input.startTime, timeZone, usStyle),
      timeLabel: storyTimeLabel(input.startTime, timeZone),
      startTime: input.startTime.toISOString(),
      teacherName: input.teacherFirstName?.trim() || null,
      locationName: input.showLocation ? input.locationName?.trim() || null : null,
      spotsLeft,
      spotsLabel: spotsLeftLabel(spotsLeft),
    }
  })
  const first = classes[0]
  return {
    version: 2,
    style: params.style,
    studioName: params.brand.name,
    logoUrl: params.brand.brandingConfig?.logoUrl || params.brand.logoUrl || null,
    colors: params.background?.kind === "PHOTO" ? buildPhotoStoryColors(params.background.overlay, params.brand) : buildStoryColors(params.style, params.brand),
    fonts: buildStoryFonts(params.brand),
    headline: params.headline,
    className: first.className,
    dateLabel: first.dateLabel,
    timeLabel: first.timeLabel,
    teacherName: first.teacherName,
    locationName: first.locationName,
    spotsLeft: first.spotsLeft,
    spotsLabel: first.spotsLabel,
    callToAction: params.callToAction,
    cta: storyCallToActionCopy(params.callToAction, printedShortLink(params.appBaseUrl, params.shortCode)),
    classes,
    background: params.background ?? { kind: "PLAIN" },
  }
}

/** Class names come in every length: pick a size that keeps them to about three lines. */
export function classNameFontSize(name: string) {
  const length = name.length
  if (length <= 10) return 150
  if (length <= 16) return 128
  if (length <= 24) return 108
  if (length <= 36) return 92
  return 78
}
