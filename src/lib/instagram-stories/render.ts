import { ImageResponse } from "next/og"
import type { ReactElement } from "react"
import sharp from "sharp"
import { classNameFontSize, contrastRatio, parseHexColor, type StoryDesign, type StoryFont } from "./design"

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

function fitLogo(logo: PreparedLogo) {
  const scale = Math.min(460 / logo.width, 190 / logo.height, 1.6)
  return { width: Math.round(logo.width * scale), height: Math.round(logo.height * scale) }
}

export function buildStoryElement(design: StoryDesign, logo: PreparedLogo | null): Element {
  const { colors } = design
  const display = "StoryDisplay"
  const body = "StoryBody"
  const detailLine = [design.timeLabel, design.teacherName ? `with ${design.teacherName}` : null].filter(Boolean).join("  ·  ")

  const decorations = [
    h("div", { position: "absolute", top: -320, right: -360, width: 980, height: 980, borderRadius: 9999, backgroundColor: colors.decoration }),
    h("div", { position: "absolute", bottom: -260, left: -300, width: 720, height: 720, borderRadius: 9999, backgroundColor: colors.decoration }),
  ]

  const header = logo
    ? h("img", { ...fitLogo(logo), objectFit: "contain" }, undefined, { src: logo.src, ...fitLogo(logo) })
    : h("div", { fontFamily: display, fontSize: 64, color: colors.text, letterSpacing: 1 }, design.studioName)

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

  const cta = h(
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

  return h(
    "div",
    {
      display: "flex",
      position: "relative",
      width: STORY_WIDTH,
      height: STORY_HEIGHT,
      backgroundColor: colors.background,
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

/** The finished JPEG for a saved design. Offline (for the regression test) skips fonts and logo downloads. */
export async function renderStoryJpeg(design: StoryDesign, options: { offline?: boolean } = {}): Promise<Buffer> {
  const [displayFonts, bodyFonts, logo] = options.offline
    ? [[], [], null]
    : await Promise.all([
        loadStoryFont(design.fonts.display, "StoryDisplay"),
        loadStoryFont(design.fonts.body, "StoryBody"),
        prepareStoryLogo(design.logoUrl, design.colors.background, design.colors.text),
      ])
  // Without a studio font the renderer's own sans-serif is used for that line.
  const fonts = [...displayFonts, ...bodyFonts]
  const image = new ImageResponse(buildStoryElement(design, logo) as unknown as ReactElement, {
    width: STORY_WIDTH,
    height: STORY_HEIGHT,
    ...(fonts.length > 0 ? { fonts } : {}),
  })
  const png = Buffer.from(await image.arrayBuffer())
  return sharp(png).flatten({ background: design.colors.background }).toColourspace("srgb").jpeg({ quality: 90, progressive: false, chromaSubsampling: "4:2:0" }).toBuffer()
}
