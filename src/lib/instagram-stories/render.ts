import { ImageResponse } from "next/og"
import type { ReactElement } from "react"
import sharp from "sharp"
import { PUBLIC_STORAGE_BUCKET } from "../storage"
import { isAllowedStoryPhotoUrl, storyDesignBackground, storyPhotoOverlayAlpha } from "./backgrounds"
import { classNameFontSize, contrastRatio, mixColors, parseHexColor, relativeLuminance, type StoryDesign, type StoryDesignClass, type StoryFont } from "./design"

// Draws one story picture: 1080 x 1920 JPEG (Instagram takes JPEG only, 9:16, up to 8 MB).
// Instagram covers roughly the top 250 and bottom 330 pixels with its own bar and reply box,
// so everything that matters sits between them.

export const STORY_WIDTH = 1080
export const STORY_HEIGHT = 1920

type Element = { type: string; props: Record<string, unknown> }
type Style = Record<string, string | number>

function h(type: string, style: Style, children?: unknown, extra: Record<string, unknown> = {}): Element {
  return { type, props: { style, children, ...extra } }
}

type LoadedFont = { name: string; data: ArrayBuffer; weight: 400 | 700; style: "normal" }

const fontCache = new Map<string, Promise<ArrayBuffer | null>>()

async function fetchWithTimeout(url: string, timeoutMs: number) {
  return fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" })
}

async function downloadFont(url: string) {
  const response = await fetchWithTimeout(url, 6000)
  if (!response.ok) return null
  const data = await response.arrayBuffer()
  return data.byteLength > 0 && data.byteLength < 5_000_000 ? data : null
}

// Google Fonts sends TrueType files to clients that don't ask for woff2, which is what the
// picture renderer can read.
async function loadGoogleFont(family: string, weight: 400 | 700) {
  const cssUrl = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, "+")}:wght@${weight}`
  const response = await fetchWithTimeout(cssUrl, 6000)
  if (!response.ok) return null
  const css = await response.text()
  const match = css.match(/src:\s*url\(([^)]+)\)\s*format\(['"](?:truetype|opentype)['"]\)/)
  return match ? downloadFont(match[1]) : null
}

function cachedFont(key: string, load: () => Promise<ArrayBuffer | null>) {
  let pending = fontCache.get(key)
  if (!pending) {
    pending = load().catch(() => null)
    fontCache.set(key, pending)
    // A failed download is retried on the next picture rather than remembered.
    void pending.then((data) => {
      if (!data) fontCache.delete(key)
    })
  }
  return pending
}

async function loadStoryFont(font: StoryFont, alias: string): Promise<LoadedFont[]> {
  const weights = [400, 700] as const
  const loaded = await Promise.all(
    weights.map(async (weight) => {
      const data = font.sourceUrl
        ? await cachedFont(`url:${font.sourceUrl}`, () => downloadFont(font.sourceUrl!))
        : await cachedFont(`google:${font.family}:${weight}`, () => loadGoogleFont(font.family, weight))
      return data ? ({ name: alias, data, weight, style: "normal" } as LoadedFont) : null
    })
  )
  return loaded.filter((item): item is LoadedFont => Boolean(item))
}

/** One weight of a studio font, for other renderers (the assistant's PDF reports). Null when it can't be fetched. */
export async function loadBrandFontData(font: StoryFont, weight: 400 | 700): Promise<ArrayBuffer | null> {
  return font.sourceUrl
    ? cachedFont(`url:${font.sourceUrl}`, () => downloadFont(font.sourceUrl!))
    : cachedFont(`google:${font.family}:${weight}`, () => loadGoogleFont(font.family, weight))
}

type PreparedLogo = { src: string; width: number; height: number }

/**
 * The studio logo, sized for the story. A see-through logo that would not show on the background
 * (a black logo on a black story) is redrawn in the story's text colour. A logo with a solid
 * background is used as it is.
 */
export async function prepareStoryLogo(logoUrl: string | null, background: string, recolorTo: string): Promise<PreparedLogo | null> {
  if (!logoUrl || !/^https:\/\//i.test(logoUrl)) return null
  try {
    const response = await fetchWithTimeout(logoUrl, 6000)
    if (!response.ok) return null
    const input = Buffer.from(await response.arrayBuffer())
    if (input.byteLength > 8_000_000) return null
    const { data, info } = await sharp(input)
      .ensureAlpha()
      .resize({ width: 560, height: 230, fit: "inside", withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true })

    let opaque = 0
    let transparent = 0
    let sum = [0, 0, 0]
    for (let index = 0; index < data.length; index += 4) {
      const alpha = data[index + 3]
      // Near-invisible pixels (a faint box some logo exports carry) become fully see-through.
      if (alpha < 16) {
        data[index + 3] = 0
        transparent += 1
      }
      if (alpha > 200) {
        opaque += 1
        sum = [sum[0] + data[index], sum[1] + data[index + 1], sum[2] + data[index + 2]]
      }
    }
    const pixels = data.length / 4
    const seeThrough = transparent / pixels > 0.08
    if (seeThrough && opaque > 0) {
      const average = `#${sum.map((part) => Math.round(part / opaque).toString(16).padStart(2, "0")).join("")}`
      if (contrastRatio(average, background) < 2.2) {
        const target = parseHexColor(recolorTo) || [255, 255, 255]
        for (let index = 0; index < data.length; index += 4) {
          data[index] = target[0]
          data[index + 1] = target[1]
          data[index + 2] = target[2]
        }
      }
    }
    const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer()
    return { src: `data:image/png;base64,${png.toString("base64")}`, width: info.width, height: info.height }
  } catch (error) {
    console.warn("[instagram-stories] Could not use the studio logo", error instanceof Error ? error.message : error)
    return null
  }
}

function fitLogo(logo: PreparedLogo, maxHeight = 190) {
  const scale = Math.min(460 / logo.width, maxHeight / logo.height, 1.6)
  return { width: Math.round(logo.width * scale), height: Math.round(logo.height * scale) }
}

function storyLogoOrName(design: StoryDesign, logo: PreparedLogo | null, maxHeight: number) {
  if (!logo) return h("div", { fontFamily: "StoryDisplay", fontSize: 64, color: design.colors.text, letterSpacing: 1 }, design.studioName)
  const size = fitLogo(logo, maxHeight)
  return h("img", { ...size, objectFit: "contain" }, undefined, { src: logo.src, ...size })
}

function storyCallToAction(design: StoryDesign): Element {
  const { colors } = design
  const body = "StoryBody"
  return h(
    "div",
    { display: "flex", flexDirection: "column", alignItems: "center", width: "100%" },
    [
      h("div", { fontFamily: body, fontWeight: 700, fontSize: 50, color: colors.text, textAlign: "center" }, design.cta.lead),
      ...(design.cta.link
        ? [
            h(
              "div",
              { display: "flex", alignItems: "center", marginTop: 26 },
              [
                ...(design.cta.linkLead ? [h("div", { fontFamily: body, fontSize: 38, color: colors.muted, marginRight: 18 }, design.cta.linkLead)] : []),
                h(
                  "div",
                  {
                    display: "flex",
                    paddingTop: 16,
                    paddingBottom: 18,
                    paddingLeft: 34,
                    paddingRight: 34,
                    borderRadius: 22,
                    borderWidth: 3,
                    borderStyle: "solid",
                    borderColor: colors.muted,
                    fontFamily: body,
                    fontWeight: 700,
                    fontSize: 40,
                    color: colors.text,
                  },
                  design.cta.link
                ),
              ]
            ),
          ]
        : []),
    ]
  )
}

function storyDecorations(design: StoryDesign) {
  return [
    h("div", { position: "absolute", top: -320, right: -360, width: 980, height: 980, borderRadius: 9999, backgroundColor: design.colors.decoration }),
    h("div", { position: "absolute", bottom: -260, left: -300, width: 720, height: 720, borderRadius: 9999, backgroundColor: design.colors.decoration }),
  ]
}

// A story with several classes has to fit between the logo and the booking line whatever the
// studio's logo, top line and class names are. Every line is one line high (long text is cut short
// with "..."), so the height is known in advance; text widths are estimated to pick type sizes (the
// studio's own fonts are only known when drawing), and the whole list is scaled down until it fits.
const MULTI_LEFT = 84
const MULTI_WIDTH = STORY_WIDTH - 2 * MULTI_LEFT
const ROW_PADDING_X = 34
/** Average character width as a share of the type size, on the wide side for the studio fonts in use. */
const CHAR_WIDTH = 0.5

type MultiLayout = {
  scale: number
  headlineSize: number
  rows: { nameSize: number; pillOwnLine: boolean; details: string }[]
}

const estimateWidth = (text: string, size: number) => text.length * size * CHAR_WIDTH
/** The biggest size up to `max` at which the text should fit the width, but never below `min`. */
const sizeToFit = (text: string, width: number, max: number, min: number) => Math.round(Math.max(min, Math.min(max, width / Math.max(1, text.length * CHAR_WIDTH))))

function rowDetails(item: StoryDesignClass) {
  return [item.teacherName ? `with ${item.teacherName}` : null, item.locationName].filter(Boolean).join("  ·  ")
}

/** Sizes at one scale, and how tall the headline and cards come out. */
function measureMultiLayout(design: StoryDesign, classes: StoryDesignClass[], scale: number) {
  const headlineSize = sizeToFit(design.headline, MULTI_WIDTH, 104 * scale, 52)
  const leftWidth = Math.round(236 * scale)
  const rightWidth = MULTI_WIDTH - 2 * ROW_PADDING_X - leftWidth - 22
  const pillWidth = (text: string) => estimateWidth(text, 30 * scale) + 40 * scale
  const pillHeight = (30 * 1.2 + 16) * scale
  const detailsHeight = 32 * 1.25 * scale
  // The pill goes under the details when they won't share a line (the details would be cut short
  // otherwise), and then on every card, so the cards match.
  const pillOwnLine = classes.some((item) => {
    const details = rowDetails(item)
    return Boolean(details) && estimateWidth(details, 32 * scale) + 18 + pillWidth(item.spotsLabel) > rightWidth
  })
  let height = headlineSize * 1.08 + (34 + 40) * scale + 8
  const rows = classes.map((item, index) => {
    const nameSize = sizeToFit(item.className, rightWidth, 56 * scale, 34 * scale)
    const details = rowDetails(item)
    const right = nameSize * 1.12 + 12 * scale + (pillOwnLine && details ? detailsHeight + 8 * scale + pillHeight : Math.max(details ? detailsHeight : 0, pillHeight))
    const left = (28 * 1.2 + 4 + 58 * 1.08) * scale
    height += Math.max(left, right) + (26 + 28) * scale + (index === 0 ? 0 : 20 * scale)
    return { nameSize, pillOwnLine: pillOwnLine && Boolean(details), details }
  })
  return { layout: { scale, headlineSize, rows } as MultiLayout, height }
}

/** The biggest scale (fewer classes start bigger) at which everything fits the space. */
export function fitMultiClassLayout(design: StoryDesign, classes: StoryDesignClass[], available: number) {
  const start = classes.length <= 2 ? 1.3 : classes.length === 3 ? 1.12 : 1
  let measured = measureMultiLayout(design, classes, start)
  for (let scale = start - 0.02; measured.height > available && scale >= 0.6; scale -= 0.02) measured = measureMultiLayout(design, classes, scale)
  return measured
}

const ONE_LINE = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } as const

/** The card for one class on a story with several: date and time on the left, the class on the right. */
function classRow(design: StoryDesign, item: StoryDesignClass, layout: MultiLayout, row: MultiLayout["rows"][number], panel: string): Element {
  const { colors } = design
  const body = "StoryBody"
  const display = "StoryDisplay"
  const scale = layout.scale
  const pill = h(
    "div",
    {
      display: "flex",
      flexShrink: 0,
      paddingTop: Math.round(7 * scale),
      paddingBottom: Math.round(9 * scale),
      paddingLeft: Math.round(20 * scale),
      paddingRight: Math.round(20 * scale),
      borderRadius: 9999,
      backgroundColor: colors.accent,
      color: colors.accentText,
      fontFamily: body,
      fontWeight: 700,
      fontSize: Math.round(30 * scale),
    },
    item.spotsLabel
  )
  const details = row.details
    ? h(
        "div",
        {
          ...ONE_LINE,
          fontFamily: body,
          fontSize: Math.round(32 * scale),
          lineHeight: 1.25,
          color: colors.muted,
          flexShrink: 1,
          minWidth: 0,
          maxWidth: "100%",
          marginRight: row.pillOwnLine ? 0 : 18,
        },
        row.details
      )
    : null
  return h(
    "div",
    {
      display: "flex",
      alignItems: "center",
      width: "100%",
      backgroundColor: panel,
      borderRadius: 30,
      paddingTop: Math.round(26 * scale),
      paddingBottom: Math.round(28 * scale),
      paddingLeft: ROW_PADDING_X,
      paddingRight: ROW_PADDING_X,
    },
    [
      h("div", { display: "flex", flexDirection: "column", width: Math.round(236 * scale), flexShrink: 0 }, [
        h(
          "div",
          { fontFamily: body, fontWeight: 700, fontSize: Math.round(28 * scale), letterSpacing: 3, textTransform: "uppercase", color: colors.muted },
          item.shortDateLabel
        ),
        h("div", { fontFamily: body, fontWeight: 700, fontSize: Math.round(58 * scale), lineHeight: 1.08, color: colors.text, marginTop: 4 }, item.timeLabel),
      ]),
      h("div", { display: "flex", flexDirection: "column", flexGrow: 1, flexShrink: 1, minWidth: 0, marginLeft: 22 }, [
        h(
          "div",
          { ...ONE_LINE, fontFamily: display, fontWeight: 700, fontSize: row.nameSize, lineHeight: 1.12, color: colors.text, maxWidth: "100%" },
          item.className
        ),
        row.pillOwnLine
          ? h("div", { display: "flex", flexDirection: "column", alignItems: "flex-start", width: "100%", marginTop: Math.round(12 * scale) }, [
              details!,
              h("div", { display: "flex", marginTop: Math.round(8 * scale) }, pill),
            ])
          : h("div", { display: "flex", alignItems: "center", width: "100%", marginTop: Math.round(12 * scale) }, [...(details ? [details] : []), pill]),
      ]),
    ]
  )
}

/**
 * A story with two to four classes: the top line large, then one card per class (soonest first),
 * then the same booking line as a one-class story. Laid out for the same safe area.
 */
export function buildMultiClassStoryElement(design: StoryDesign, classes: StoryDesignClass[], logo: PreparedLogo | null, options: StoryElementOptions = {}): Element {
  const { colors } = design
  const panel = options.onPhoto
    ? photoPanelColor(design)
    : design.style === "BRAND"
      ? mixColors(colors.background, colors.text, 0.1)
      : mixColors(colors.background, "#ffffff", 0.78)
  const logoHeight = logo ? fitLogo(logo, 130).height : 80
  const top = 250 + logoHeight + 48
  const ctaHeight = design.cta.link ? 170 : 64
  const bottom = 340 + ctaHeight + 44
  const available = STORY_HEIGHT - top - bottom
  const { layout } = fitMultiClassLayout(design, classes, available)
  const scale = layout.scale

  const main = h(
    "div",
    { display: "flex", flexDirection: "column", alignItems: "flex-start", width: "100%" },
    [
      h(
        "div",
        { ...ONE_LINE, fontFamily: "StoryDisplay", fontWeight: 700, fontSize: layout.headlineSize, lineHeight: 1.08, color: colors.text, maxWidth: MULTI_WIDTH },
        design.headline
      ),
      h("div", { width: 132, height: 8, borderRadius: 8, backgroundColor: colors.accent, marginTop: Math.round(34 * scale), marginBottom: Math.round(40 * scale) }),
      ...classes.map((item, index) =>
        h("div", { display: "flex", width: "100%", marginTop: index === 0 ? 0 : Math.round(20 * scale) }, classRow(design, item, layout, layout.rows[index], panel))
      ),
    ]
  )

  return h(
    "div",
    { display: "flex", position: "relative", width: STORY_WIDTH, height: STORY_HEIGHT, ...(options.onPhoto ? {} : { backgroundColor: colors.background }), overflow: "hidden" },
    [
      ...(options.onPhoto ? [] : storyDecorations(design)),
      h("div", { position: "absolute", top: 250, left: 0, width: STORY_WIDTH, display: "flex", justifyContent: "center" }, storyLogoOrName(design, logo, 130)),
      h(
        "div",
        { position: "absolute", top, left: MULTI_LEFT, width: MULTI_WIDTH, height: available, display: "flex", flexDirection: "column", justifyContent: "center" },
        main
      ),
      h("div", { position: "absolute", bottom: 340, left: 60, width: STORY_WIDTH - 120, display: "flex" }, storyCallToAction(design)),
    ]
  )
}

export type StoryElementOptions = {
  /** Drawn over a photo: the picture itself stays see-through and has no circles. */
  onPhoto?: boolean
}

/** The see-through card behind each class on a photo story. */
function photoPanelColor(design: StoryDesign) {
  return relativeLuminance(design.colors.text) > 0.5 ? "rgba(0, 0, 0, 0.32)" : "rgba(255, 255, 255, 0.62)"
}

export function buildStoryElement(design: StoryDesign, logo: PreparedLogo | null, options: StoryElementOptions = {}): Element {
  if (Array.isArray(design.classes) && design.classes.length > 1) return buildMultiClassStoryElement(design, design.classes, logo, options)
  const { colors } = design
  const display = "StoryDisplay"
  const body = "StoryBody"
  const detailLine = [design.timeLabel, design.teacherName ? `with ${design.teacherName}` : null].filter(Boolean).join("  ·  ")

  const decorations = options.onPhoto ? [] : storyDecorations(design)
  const header = storyLogoOrName(design, logo, 190)

  const main = h(
    "div",
    { display: "flex", flexDirection: "column", alignItems: "flex-start", width: "100%" },
    [
      h("div", { fontFamily: body, fontWeight: 700, fontSize: 34, letterSpacing: 7, textTransform: "uppercase", color: colors.muted }, design.headline),
      h(
        "div",
        { fontFamily: display, fontWeight: 700, fontSize: classNameFontSize(design.className), lineHeight: 1.02, color: colors.text, marginTop: 26, maxWidth: 900 },
        design.className
      ),
      h("div", { width: 132, height: 8, borderRadius: 8, backgroundColor: colors.accent, marginTop: 44, marginBottom: 44 }),
      h("div", { fontFamily: body, fontSize: 52, color: colors.text }, design.dateLabel),
      h("div", { fontFamily: body, fontWeight: 700, fontSize: 52, color: colors.text, marginTop: 10 }, detailLine),
      ...(design.locationName ? [h("div", { fontFamily: body, fontSize: 40, color: colors.muted, marginTop: 14 }, design.locationName)] : []),
      h(
        "div",
        {
          display: "flex",
          marginTop: 52,
          paddingTop: 22,
          paddingBottom: 24,
          paddingLeft: 46,
          paddingRight: 46,
          borderRadius: 9999,
          backgroundColor: colors.accent,
          color: colors.accentText,
          fontFamily: body,
          fontWeight: 700,
          fontSize: 44,
        },
        design.spotsLabel
      ),
    ]
  )

  const cta = storyCallToAction(design)

  return h(
    "div",
    {
      display: "flex",
      position: "relative",
      width: STORY_WIDTH,
      height: STORY_HEIGHT,
      ...(options.onPhoto ? {} : { backgroundColor: colors.background }),
      overflow: "hidden",
    },
    [
      ...decorations,
      h("div", { position: "absolute", top: 250, left: 0, width: STORY_WIDTH, display: "flex", justifyContent: "center" }, header),
      h("div", { position: "absolute", top: 560, left: 96, width: STORY_WIDTH - 192, display: "flex" }, main),
      h("div", { position: "absolute", bottom: 340, left: 60, width: STORY_WIDTH - 120, display: "flex" }, cta),
    ]
  )
}

/** Instagram refuses story pictures over 8 MB; stay well under it. */
export const STORY_MAX_JPEG_BYTES = 7_500_000
/** A story photo bigger than this is not drawn (the stored copies are about 1 MB). */
const MAX_PHOTO_DOWNLOAD_BYTES = 15_000_000
const PHOTO_TIMEOUT_MS = 8000

async function readCapped(response: Response, maxBytes: number) {
  const declared = Number(response.headers.get("content-length") || 0)
  if (declared > maxBytes || !response.body) return null
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

/**
 * Downloads a story photo: only from the story photo folder in our own storage, with a time limit
 * and a size cap. Null (the story is then drawn plain) when it can't be had.
 */
export async function loadStoryPhoto(url: string): Promise<Buffer | null> {
  if (!isAllowedStoryPhotoUrl(url, { supabaseUrl: process.env.SUPABASE_URL, bucket: PUBLIC_STORAGE_BUCKET })) {
    console.warn("[instagram-stories] Story photo address refused; drawing the plain background")
    return null
  }
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS), redirect: "error", cache: "no-store" })
    if (!response.ok) return null
    return await readCapped(response, MAX_PHOTO_DOWNLOAD_BYTES)
  } catch (error) {
    console.warn("[instagram-stories] Could not load the story photo; drawing the plain background", error instanceof Error ? error.message : error)
    return null
  }
}

function hexOf(r: number, g: number, b: number) {
  return `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`
}

/**
 * The photo cut to fill the story (the middle is kept), washed until the text reads. The wash is
 * worked out from the part of the photo the text sits on, and is a little stronger at the top and
 * bottom, where the logo and the booking line are.
 */
export async function preparePhotoBackdrop(photo: Buffer, wash: string, text: string, muted?: string) {
  const cover = await sharp(photo, { limitInputPixels: 80_000_000 })
    .rotate()
    .resize(STORY_WIDTH, STORY_HEIGHT, { fit: "cover", position: "centre" })
    .removeAlpha()
    .toColourspace("srgb")
    .png()
    .toBuffer()
  // Squares of about 60 pixels over the part of the story with text on it.
  const { data, info } = await sharp(cover)
    .extract({ left: 0, top: 230, width: STORY_WIDTH, height: 1370 })
    .resize(18, 23, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const samples: string[] = []
  for (let index = 0; index + 2 < data.length; index += info.channels) samples.push(hexOf(data[index], data[index + 1], data[index + 2]))
  const alpha = storyPhotoOverlayAlpha(samples, wash, text, muted)
  const at = (extra: number) => Math.min(1, alpha + extra).toFixed(3)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${STORY_WIDTH}" height="${STORY_HEIGHT}">
<defs><linearGradient id="wash" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="${wash}" stop-opacity="${at(0.18)}"/>
<stop offset="0.24" stop-color="${wash}" stop-opacity="${at(0)}"/>
<stop offset="0.68" stop-color="${wash}" stop-opacity="${at(0)}"/>
<stop offset="1" stop-color="${wash}" stop-opacity="${at(0.24)}"/>
</linearGradient></defs>
<rect width="100%" height="100%" fill="url(#wash)"/>
</svg>`
  const backdrop = await sharp(cover).composite([{ input: Buffer.from(svg) }]).png().toBuffer()
  return { backdrop, alpha }
}

async function encodeStoryJpeg(input: Buffer, flattenOn: string) {
  let jpeg: Buffer = Buffer.alloc(0)
  for (const quality of [90, 82, 74, 64, 54]) {
    jpeg = await sharp(input).flatten({ background: flattenOn }).toColourspace("srgb").jpeg({ quality, progressive: false, chromaSubsampling: "4:2:0" }).toBuffer()
    if (jpeg.byteLength <= STORY_MAX_JPEG_BYTES) break
  }
  return jpeg
}

export type StoryRenderOptions = {
  /** Offline (for the regression test) skips fonts, logo and photo downloads. */
  offline?: boolean
  /** Supplies the photo instead of downloading it (the regression test's sample photo). */
  loadPhoto?: (url: string) => Promise<Buffer | null>
}

export type StoryPictureBackground = "plain" | "photo" | "photo_unavailable"

/**
 * The finished JPEG for a saved design, and what it was drawn on. A photo that can't be loaded
 * never stops the story: it is drawn on the plain background instead ("photo_unavailable").
 */
export async function renderStoryPicture(design: StoryDesign, options: StoryRenderOptions = {}): Promise<{ jpeg: Buffer; background: StoryPictureBackground; overlay: number | null }> {
  const wanted = storyDesignBackground(design)
  const photoLoader = options.loadPhoto ?? (options.offline ? null : loadStoryPhoto)
  const [displayFonts, bodyFonts, logo, photo] = await Promise.all([
    options.offline ? [] : loadStoryFont(design.fonts.display, "StoryDisplay"),
    options.offline ? [] : loadStoryFont(design.fonts.body, "StoryBody"),
    options.offline ? null : prepareStoryLogo(design.logoUrl, design.colors.background, design.colors.text),
    wanted.kind === "PHOTO" && photoLoader ? photoLoader(wanted.url).catch(() => null) : null,
  ])
  // Without a studio font the renderer's own sans-serif is used for that line.
  const fonts = [...displayFonts, ...bodyFonts]
  const backdrop = photo
    ? await preparePhotoBackdrop(photo, design.colors.background, design.colors.text, design.colors.muted).catch((error) => {
        console.warn("[instagram-stories] Could not use the story photo; drawing the plain background", error instanceof Error ? error.message : error)
        return null
      })
    : null
  const image = new ImageResponse(buildStoryElement(design, logo, { onPhoto: Boolean(backdrop) }) as unknown as ReactElement, {
    width: STORY_WIDTH,
    height: STORY_HEIGHT,
    ...(fonts.length > 0 ? { fonts } : {}),
  })
  const png = Buffer.from(await image.arrayBuffer())
  if (!backdrop) {
    return { jpeg: await encodeStoryJpeg(png, design.colors.background), background: wanted.kind === "PHOTO" ? "photo_unavailable" : "plain", overlay: null }
  }
  try {
    const layered = await sharp(backdrop.backdrop).composite([{ input: png }]).png().toBuffer()
    return { jpeg: await encodeStoryJpeg(layered, design.colors.background), background: "photo", overlay: backdrop.alpha }
  } catch (error) {
    // Never lose the story over the photo: the text alone on the wash colour still reads.
    console.warn("[instagram-stories] Could not lay the story over its photo; drawing the plain background", error instanceof Error ? error.message : error)
    return { jpeg: await encodeStoryJpeg(png, design.colors.background), background: "photo_unavailable", overlay: null }
  }
}

/** The finished JPEG for a saved design. Offline (for the regression test) skips fonts and logo downloads. */
export async function renderStoryJpeg(design: StoryDesign, options: StoryRenderOptions = {}): Promise<Buffer> {
  return (await renderStoryPicture(design, options)).jpeg
}
