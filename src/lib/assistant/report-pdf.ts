import fontkit from "@pdf-lib/fontkit"
import sharp from "sharp"
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib"
import { resolveDashboardDeepColor } from "@/lib/dashboard-brand"
import { db } from "@/lib/db"
import { buildStoryFonts, contrastRatio, mixColors, parseHexColor } from "@/lib/instagram-stories/design"
import { loadBrandFontData, prepareStoryLogo } from "@/lib/instagram-stories/render"
import { periodLabel, type AssistantPeriodDays, type StudioReportPayload } from "./figures"
import type { ReportSection, ReportSpec } from "./report-spec"

// The assistant's PDF reports, drawn in the studio's own look: its logo, its colours and its
// two fonts. Built on request from the Reports figures; nothing is stored. If a font or the
// logo can't be fetched the report still comes out, in a built-in font with the studio's name.

const PAGE_W = 595.28
const PAGE_H = 841.89
const MARGIN = 44
const CONTENT_W = PAGE_W - MARGIN * 2

type Brand = {
  studioName: string
  accent: string
  canvas: string
  ink: string
  muted: string
  line: string
  logoPng: Uint8Array | null
  logoSize: { width: number; height: number } | null
  displayFont: ArrayBuffer | null
  bodyFont: ArrayBuffer | null
  bodyBoldFont: ArrayBuffer | null
}

export async function loadReportBrand(studioId: string): Promise<Brand | null> {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      name: true,
      primaryColor: true,
      logoUrl: true,
      brandingConfig: { select: { primaryColor: true, primaryColorStrong: true, canvasColor: true, textPrimary: true, logoUrl: true } },
      typographyConfig: {
        select: { displayFontKey: true, bodyFontKey: true, displayFontFamily: true, bodyFontFamily: true, displayFontSourceUrl: true, bodyFontSourceUrl: true },
      },
    },
  })
  if (!studio) return null

  // Deepened until it reads on white, the same rule the dashboard uses for a pale studio colour.
  const accent = resolveDashboardDeepColor(studio.brandingConfig?.primaryColorStrong || studio.brandingConfig?.primaryColor || studio.primaryColor)
  const canvasChoice = parseHexColor(studio.brandingConfig?.canvasColor) ? studio.brandingConfig!.canvasColor! : mixColors(accent, "#ffffff", 0.92)
  // The header band has to stay light enough for the dark title on it.
  const canvas = contrastRatio(canvasChoice, "#1f2421") >= 7 ? canvasChoice : mixColors(accent, "#ffffff", 0.92)
  const inkChoice = studio.brandingConfig?.textPrimary
  const ink = inkChoice && parseHexColor(inkChoice) && contrastRatio(inkChoice, "#ffffff") >= 7 ? inkChoice : "#1f2421"

  const fonts = buildStoryFonts(studio)
  const [logo, displayFont, bodyFont, bodyBoldFont] = await Promise.all([
    loadReportLogo(studio.brandingConfig?.logoUrl || studio.logoUrl, canvas, accent),
    loadBrandFontData(fonts.display, 400),
    loadBrandFontData(fonts.body, 400),
    loadBrandFontData(fonts.body, 700),
  ])

  return {
    studioName: studio.name,
    accent,
    canvas,
    ink,
    muted: mixColors(ink, "#ffffff", 0.42),
    line: mixColors(ink, "#ffffff", 0.86),
    logoPng: logo ? logo.png : null,
    logoSize: logo ? { width: logo.width, height: logo.height } : null,
    displayFont,
    bodyFont,
    bodyBoldFont,
  }
}

/** The studio's logo as a PNG. Handles a web address and a logo saved inline (as the demo studios have). */
async function loadReportLogo(logoUrl: string | null | undefined, background: string, recolorTo: string) {
  if (!logoUrl) return null
  const inline = logoUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/)
  if (!inline) {
    const logo = await prepareStoryLogo(logoUrl, background, recolorTo)
    return logo ? { png: Uint8Array.from(Buffer.from(logo.src.split(",")[1] || "", "base64")), width: logo.width, height: logo.height } : null
  }
  try {
    const input = Buffer.from(inline[2], "base64")
    if (input.byteLength > 8_000_000) return null
    const { data, info } = await sharp(input).resize({ width: 560, height: 230, fit: "inside", withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true })
    return { png: Uint8Array.from(data), width: info.width, height: info.height }
  } catch {
    return null
  }
}

function color(hex: string): RGB {
  const parts = parseHexColor(hex) || [31, 36, 33]
  return rgb(parts[0] / 255, parts[1] / 255, parts[2] / 255)
}

type Fonts = { display: PDFFont; body: PDFFont; bold: PDFFont }

async function embedFonts(pdf: PDFDocument, brand: Brand): Promise<Fonts> {
  const embed = async (data: ArrayBuffer | null, fallback: StandardFonts) => {
    if (data) {
      try {
        return await pdf.embedFont(data, { subset: true, features: { lnum: true } })
      } catch {
        // An odd font file: fall through to the built-in font.
      }
    }
    return pdf.embedFont(fallback)
  }
  const body = await embed(brand.bodyFont, StandardFonts.Helvetica)
  const bold = await embed(brand.bodyBoldFont, StandardFonts.HelveticaBold)
  const display = await embed(brand.displayFont, StandardFonts.TimesRoman)
  return { display, body, bold }
}

const charSets = new WeakMap<PDFFont, Set<number>>()

/** Leaves out any character the font can't draw (it would otherwise stop the whole report). */
function safeText(font: PDFFont, text: string) {
  let set = charSets.get(font)
  if (!set) {
    set = new Set(font.getCharacterSet())
    charSets.set(font, set)
  }
  let out = ""
  for (const char of text.replace(/\s+/g, " ")) {
    const code = char.codePointAt(0) ?? 0
    out += set.has(code) ? char : code === 0x2019 || code === 0x2018 ? "'" : code === 0x2013 || code === 0x2014 ? "-" : ""
  }
  return out
}

function wrapText(font: PDFFont, text: string, size: number, maxWidth: number) {
  const words = safeText(font, text).split(" ")
  const lines: string[] = []
  let line = ""
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (line && font.widthOfTextAtSize(next, size) > maxWidth) {
      lines.push(line)
      line = word
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

function fitText(font: PDFFont, text: string, size: number, maxWidth: number) {
  let out = safeText(font, text)
  if (font.widthOfTextAtSize(out, size) <= maxWidth) return out
  while (out.length > 1 && font.widthOfTextAtSize(`${out}...`, size) > maxWidth) out = out.slice(0, -1)
  return `${out.trimEnd()}...`
}

class Sheet {
  page!: PDFPage
  /** Distance from the top of the page to where the next thing goes. */
  y = 0
  pages: PDFPage[] = []

  constructor(readonly pdf: PDFDocument, readonly fonts: Fonts, readonly brand: Brand) {
    this.addPage()
  }

  addPage() {
    this.page = this.pdf.addPage([PAGE_W, PAGE_H])
    this.pages.push(this.page)
    this.y = MARGIN
  }

  /** Starts a new page when the next block (of this height) wouldn't fit above the footer. */
  need(height: number) {
    if (this.y + height > PAGE_H - 58) this.addPage()
  }

  text(text: string, x: number, size: number, font: PDFFont, hex: string, options: { right?: boolean; top?: number } = {}) {
    const value = safeText(font, text)
    const top = options.top ?? this.y
    const drawX = options.right ? x - font.widthOfTextAtSize(value, size) : x
    this.page.drawText(value, { x: drawX, y: PAGE_H - top - size * 0.8, size, font, color: color(hex) })
  }

  paragraph(text: string, size: number, font: PDFFont, hex: string, width = CONTENT_W, x = MARGIN) {
    for (const line of wrapText(font, text, size, width)) {
      this.text(line, x, size, font, hex)
      this.y += size * 1.45
    }
  }

  rect(x: number, top: number, width: number, height: number, hex: string, radius = 0) {
    if (width <= 0 || height <= 0) return
    if (!radius) {
      this.page.drawRectangle({ x, y: PAGE_H - top - height, width, height, color: color(hex) })
      return
    }
    const r = Math.min(radius, width / 2, height / 2)
    const path = `M ${r} 0 H ${width - r} A ${r} ${r} 0 0 1 ${width} ${r} V ${height - r} A ${r} ${r} 0 0 1 ${width - r} ${height} H ${r} A ${r} ${r} 0 0 1 0 ${height - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`
    this.page.drawSvgPath(path, { x, y: PAGE_H - top, color: color(hex) })
  }

  rule(top: number, hex: string, x = MARGIN, width = CONTENT_W) {
    this.rect(x, top, width, 0.75, hex)
  }

  heading(text: string) {
    this.text(text, MARGIN, 15, this.fonts.display, this.brand.ink)
    this.y += 24
  }

  /** Labelled bars drawn to one scale: `max` is the value a full-width bar stands for. */
  bars(rows: Array<{ label: string; value: number; valueText: string }>, x: number, width: number, max: number) {
    const { fonts, brand } = this
    for (const row of rows) {
      const valueW = fonts.bold.widthOfTextAtSize(safeText(fonts.bold, row.valueText), 9.5)
      this.text(fitText(fonts.body, row.label, 9.5, width - valueW - 10), x, 9.5, fonts.body, brand.ink)
      this.text(row.valueText, x + width, 9.5, fonts.bold, brand.ink, { right: true })
      this.rect(x, this.y + 13, width, 5, brand.line, 2.5)
      const share = max > 0 ? Math.max(0, Math.min(1, row.value / max)) : 0
      if (share > 0) this.rect(x, this.y + 13, Math.max(5, width * share), 5, brand.accent, 2.5)
      this.y += 27
    }
  }
}

function formatDay(iso: string | undefined, timeZone: string) {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone }).format(date)
}

const whole = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.round(value).toLocaleString("en-GB") : "0")
const percent = (value: unknown) => `${typeof value === "number" && Number.isFinite(value) ? (Math.round(value * 10) / 10).toString() : "0"}%`

export async function buildChurnRetentionPdf(input: {
  brand: Brand
  payload: StudioReportPayload
  days: AssistantPeriodDays
  timeZone: string
  now?: Date
}): Promise<Uint8Array> {
  const { brand, payload, days, timeZone } = input
  const clients = payload.clients ?? {}
  const retention = payload.retention ?? {}
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  pdf.setTitle(`Churn and retention - ${brand.studioName}`)
  pdf.setAuthor(brand.studioName)
  pdf.setCreator("CURRENT")
  const fonts = await embedFonts(pdf, brand)
  const sheet = new Sheet(pdf, fonts, brand)

  // Header band in the studio's own background colour, with its logo (or its name).
  const bandH = 154
  sheet.rect(0, 0, PAGE_W, bandH, brand.canvas)
  sheet.rect(0, bandH, PAGE_W, 3, brand.accent)
  let logo: PDFImage | null = null
  if (brand.logoPng && brand.logoSize) {
    try {
      logo = await pdf.embedPng(brand.logoPng)
    } catch {
      logo = null
    }
  }
  if (logo && brand.logoSize) {
    const scale = Math.min(40 / brand.logoSize.height, 170 / brand.logoSize.width)
    const width = brand.logoSize.width * scale
    const height = brand.logoSize.height * scale
    sheet.page.drawImage(logo, { x: MARGIN, y: PAGE_H - 34 - height, width, height })
  } else {
    sheet.text(fitText(fonts.display, brand.studioName, 20, 300), MARGIN, 20, fonts.display, brand.accent, { top: 40 })
  }
  const prepared = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone }).format(input.now ?? new Date())
  sheet.text(`Prepared ${prepared}`, PAGE_W - MARGIN, 9, fonts.body, brand.muted, { right: true, top: 44 })
  sheet.text("Churn and retention", MARGIN, 27, fonts.display, brand.ink, { top: 92 })
  const from = formatDay(payload.range?.startDate, timeZone)
  // The period ends at midnight, so its last day is the day before.
  const endsAt = payload.range?.endDate ? new Date(payload.range.endDate) : null
  const to = endsAt && !Number.isNaN(endsAt.getTime()) ? formatDay(new Date(endsAt.getTime() - 1).toISOString(), timeZone) : ""
  sheet.text([periodLabel(days), from && to ? `${from} to ${to}` : "", "All locations"].filter(Boolean).join("  ·  "), MARGIN, 10, fonts.body, brand.muted, { top: 127 })
  sheet.y = bandH + 26

  // The story in two sentences, using the report's own definition of churn.
  sheet.paragraph(
    `${whole(clients.churned)} of ${brand.studioName}'s ${whole(clients.total)} clients are inactive, a churn rate of ${percent(retention.churnRate)}. ` +
      `${whole(retention.atRiskClients)} more are at risk of leaving, and ${whole(clients.new)} new clients joined in this period.`,
    11.5,
    fonts.body,
    brand.ink
  )
  sheet.y += 12

  // Four headline figures.
  const tiles = [
    { label: "Churn rate", value: percent(retention.churnRate), note: "of all clients" },
    { label: "Clients at risk", value: whole(retention.atRiskClients), note: "visits have dropped off" },
    { label: "Active clients", value: whole(clients.active), note: `of ${whole(clients.total)} in total` },
    { label: "New clients", value: whole(clients.new), note: "joined in this period" },
  ]
  const gap = 10
  const tileW = (CONTENT_W - gap * 3) / 4
  tiles.forEach((tile, index) => {
    const x = MARGIN + index * (tileW + gap)
    sheet.rect(x, sheet.y, tileW, 74, brand.canvas, 8)
    sheet.text(tile.label, x + 12, 9, fonts.bold, brand.muted, { top: sheet.y + 12 })
    sheet.text(tile.value, x + 12, 24, fonts.display, index === 0 ? brand.accent : brand.ink, { top: sheet.y + 27 })
    sheet.text(fitText(fonts.body, tile.note, 8, tileW - 20), x + 12, 8, fonts.body, brand.muted, { top: sheet.y + 57 })
  })
  sheet.y += 74 + 28

  // Two charts side by side, each on its own scale.
  const columnW = (CONTENT_W - 28) / 2
  const cohorts = (retention.cohortRetention ?? []).filter((row) => row.cohort)
  const reasons = (retention.churnReasons ?? []).filter((row) => row.reason)
  const chartsTop = sheet.y
  sheet.text("Who keeps coming", MARGIN, 15, fonts.display, brand.ink)
  sheet.text("Why bookings were cancelled", MARGIN + columnW + 28, 15, fonts.display, brand.ink)
  sheet.y += 22
  const captionTop = sheet.y
  sheet.paragraph("Share of active clients who visited recently, by how long ago they joined.", 8.5, fonts.body, brand.muted, columnW)
  const leftAfterCaption = sheet.y
  sheet.y = captionTop
  sheet.paragraph(`${whole(payload.bookings?.cancelled)} bookings were cancelled in this period. The most common reasons:`, 8.5, fonts.body, brand.muted, columnW, MARGIN + columnW + 28)
  const barsTop = Math.max(leftAfterCaption, sheet.y) + 6
  sheet.y = barsTop
  if (cohorts.length) {
    sheet.bars(cohorts.map((row) => ({ label: `Joined ${row.cohort} ago`, value: row.retained ?? 0, valueText: percent(row.retained) })), MARGIN, columnW, 100)
  } else {
    sheet.text("Not enough history yet.", MARGIN, 9.5, fonts.body, brand.muted)
    sheet.y += 19
  }
  const leftBottom = sheet.y
  sheet.y = barsTop
  if (reasons.length) {
    const most = Math.max(...reasons.map((row) => row.count ?? 0), 1)
    sheet.bars(reasons.map((row) => ({ label: row.reason ?? "", value: row.count ?? 0, valueText: whole(row.count) })), MARGIN + columnW + 28, columnW, most)
  } else {
    sheet.text("No cancellations in this period.", MARGIN + columnW + 28, 9.5, fonts.body, brand.muted)
    sheet.y += 19
  }
  sheet.y = Math.max(leftBottom, sheet.y, chartsTop) + 20

  // Second row: credits left, and the first names to get in touch with.
  const credits = (retention.membershipBreakdown ?? []).filter((row) => row.type)
  const atRisk = (retention.atRiskList ?? []).slice(0, 8)
  const rightX = MARGIN + columnW + 28
  sheet.need(40 + Math.max(credits.length * 27, atRisk.length * 19 + 34))
  const rowTop = sheet.y
  sheet.text("Credits clients have left", MARGIN, 15, fonts.display, brand.ink)
  sheet.text("Clients at risk", rightX, 15, fonts.display, brand.ink)
  sheet.y += 26
  const rowBodyTop = sheet.y
  if (credits.length) {
    sheet.bars(credits.map((row) => ({ label: row.type ?? "", value: row.percent ?? 0, valueText: `${whole(row.count)}  (${percent(row.percent)})` })), MARGIN, columnW, 100)
  } else {
    sheet.text("No active clients yet.", MARGIN, 9.5, fonts.body, brand.muted)
    sheet.y += 19
  }
  const creditsBottom = sheet.y
  sheet.y = rowBodyTop
  if (!atRisk.length) {
    sheet.text("Nobody is at risk right now.", rightX, 9.5, fonts.body, brand.muted)
    sheet.y += 19
  } else {
    const visitsX = rightX + columnW
    const lastVisitX = rightX + columnW - 118
    sheet.text("Client", rightX, 8.5, fonts.bold, brand.muted)
    sheet.text("Last visit", lastVisitX, 8.5, fonts.bold, brand.muted)
    sheet.text("Visits", visitsX, 8.5, fonts.bold, brand.muted, { right: true })
    sheet.y += 14
    sheet.rule(sheet.y - 2, brand.line, rightX, columnW)
    sheet.y += 4
    for (const row of atRisk) {
      sheet.text(fitText(fonts.body, row.name || "Client", 9.5, lastVisitX - rightX - 8), rightX, 9.5, fonts.body, brand.ink)
      sheet.text(fitText(fonts.body, row.lastVisit || "Never", 9.5, 84), lastVisitX, 9.5, fonts.body, brand.ink)
      sheet.text(whole(row.visits), visitsX, 9.5, fonts.body, brand.ink, { right: true })
      sheet.y += 15
      sheet.rule(sheet.y - 2, brand.line, rightX, columnW)
      sheet.y += 4
    }
    const more = (retention.atRiskClients ?? 0) - atRisk.length
    if (more > 0) {
      sheet.y += 3
      sheet.text(`and ${whole(more)} more on the Reports page.`, rightX, 8.5, fonts.body, brand.muted)
      sheet.y += 13
    }
  }
  sheet.y = Math.max(creditsBottom, sheet.y, rowTop) + 16

  // Footer on every page.
  sheet.pages.forEach((page, index) => {
    sheet.page = page
    sheet.rule(PAGE_H - 46, brand.line)
    sheet.text(
      fitText(fonts.body, `${brand.studioName}  ·  Churn and retention  ·  ${periodLabel(days)}  ·  Same figures as Reports. Churn rate = inactive clients divided by all clients.`, 7.5, CONTENT_W - 60),
      MARGIN,
      7.5,
      fonts.body,
      brand.muted,
      { top: PAGE_H - 38 }
    )
    sheet.text(`Page ${index + 1} of ${sheet.pages.length}`, PAGE_W - MARGIN, 7.5, fonts.body, brand.muted, { right: true, top: PAGE_H - 38 })
  })

  return pdf.save()
}

// ---------------------------------------------------------------------------------------------
// A report on any topic, from the outline Breeze writes (report-spec.ts).

const FOOT = 58

function looksNumeric(value: string) {
  return /^[\s€£$+\-−]*[\d][\d,.\s]*\s*(%|k|m|hrs?|h|days?|classes|clients|x)?$/i.test(value.trim())
}

function niceCeiling(value: number) {
  if (value <= 0) return 1
  const power = Math.pow(10, Math.floor(Math.log10(value)))
  for (const step of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (value <= step * power) return step * power
  return 10 * power
}

function formatPoint(value: number, prefix = "", suffix = "") {
  const rounded = Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 10) / 10
  return `${prefix}${rounded.toLocaleString("en-GB")}${suffix}`
}

function drawHighlights(sheet: Sheet, highlights: NonNullable<ReportSpec["highlights"]>) {
  const { fonts, brand } = sheet
  const perRow = highlights.length <= 4 ? highlights.length : highlights.length <= 6 ? 3 : 4
  const gap = 10
  const width = (CONTENT_W - gap * (perRow - 1)) / perRow
  for (let start = 0; start < highlights.length; start += perRow) {
    sheet.need(84)
    highlights.slice(start, start + perRow).forEach((tile, index) => {
      const x = MARGIN + index * (width + gap)
      sheet.rect(x, sheet.y, width, 72, brand.canvas, 8)
      sheet.text(fitText(fonts.bold, tile.label, 9, width - 22), x + 12, 9, fonts.bold, brand.muted, { top: sheet.y + 12 })
      const valueSize = fonts.display.widthOfTextAtSize(safeText(fonts.display, tile.value), 23) > width - 22 ? 17 : 23
      sheet.text(fitText(fonts.display, tile.value, valueSize, width - 22), x + 12, valueSize, fonts.display, start === 0 && index === 0 ? brand.accent : brand.ink, { top: sheet.y + (valueSize === 23 ? 27 : 31) })
      if (tile.note) sheet.text(fitText(fonts.body, tile.note, 8, width - 22), x + 12, 8, fonts.body, brand.muted, { top: sheet.y + 56 })
    })
    sheet.y += 72 + gap
  }
  sheet.y += 12
}

function drawInsights(sheet: Sheet, insights: string[]) {
  const { fonts, brand } = sheet
  const width = CONTENT_W - 40
  const wrapped = insights.map((insight) => wrapText(fonts.body, insight, 10, width))
  const height = wrapped.reduce((sum, lines) => sum + lines.length * 14.5 + 5, 0) + 17
  sheet.need(Math.min(height, 260))
  const top = sheet.y
  sheet.rect(MARGIN, top, CONTENT_W, height, brand.canvas, 8)
  sheet.rect(MARGIN, top, 3, height, brand.accent)
  sheet.y = top + 12
  for (const lines of wrapped) {
    sheet.rect(MARGIN + 16, sheet.y + 3.5, 4, 4, brand.accent, 2)
    for (const line of lines) {
      sheet.text(line, MARGIN + 28, 10, fonts.body, brand.ink)
      sheet.y += 14.5
    }
    sheet.y += 5
  }
  sheet.y = top + height + 14
}

function drawBarChart(sheet: Sheet, chart: NonNullable<ReportSection["chart"]>) {
  // A bar chart shows up to 24 bars (two columns of 12), so it always fits one page; the table carries the rest.
  const points = chart.points.slice(0, 24)
  const max = niceCeiling(Math.max(...points.map((point) => Math.abs(point.value)), 0))
  const columns = points.length > 12 ? 2 : 1
  const columnW = columns === 2 ? (CONTENT_W - 28) / 2 : CONTENT_W * 0.78
  const perColumn = Math.ceil(points.length / columns)
  sheet.need(perColumn * 27 + 6)
  const top = sheet.y
  let bottom = top
  for (let column = 0; column < columns; column += 1) {
    sheet.y = top
    sheet.bars(
      points.slice(column * perColumn, (column + 1) * perColumn).map((point) => ({ label: point.label, value: Math.abs(point.value), valueText: formatPoint(point.value, chart.prefix, chart.suffix) })),
      MARGIN + column * (columnW + 28),
      columnW,
      max
    )
    bottom = Math.max(bottom, sheet.y)
  }
  sheet.y = bottom + 4
}

function drawLineChart(sheet: Sheet, chart: NonNullable<ReportSection["chart"]>) {
  const { fonts, brand } = sheet
  const plotH = 132
  sheet.need(plotH + 40)
  const values = chart.points.map((point) => point.value)
  const max = niceCeiling(Math.max(...values, 0))
  const labelW = Math.max(...[0, max / 2, max].map((tick) => fonts.body.widthOfTextAtSize(formatPoint(tick, chart.prefix, chart.suffix), 8))) + 8
  const left = MARGIN + labelW
  const width = CONTENT_W - labelW - 6
  const top = sheet.y + 6
  const yFor = (value: number) => top + plotH - (Math.max(0, value) / max) * plotH
  for (const tick of [0, max / 2, max]) {
    sheet.rect(left, yFor(tick), width, 0.6, brand.line)
    sheet.text(formatPoint(tick, chart.prefix, chart.suffix), left - 6, 8, fonts.body, brand.muted, { right: true, top: yFor(tick) - 3 })
  }
  const xFor = (index: number) => left + (chart.points.length === 1 ? width / 2 : (index / (chart.points.length - 1)) * width)
  for (let index = 1; index < chart.points.length; index += 1) {
    sheet.page.drawLine({
      start: { x: xFor(index - 1), y: PAGE_H - yFor(values[index - 1]) },
      end: { x: xFor(index), y: PAGE_H - yFor(values[index]) },
      thickness: 1.8,
      color: color(brand.accent),
    })
  }
  const last = chart.points.length - 1
  sheet.page.drawCircle({ x: xFor(last), y: PAGE_H - yFor(values[last]), size: 3.2, color: color(brand.accent) })
  sheet.text(formatPoint(values[last], chart.prefix, chart.suffix), xFor(last) - 6, 8.5, fonts.bold, brand.ink, { right: true, top: Math.max(top, yFor(values[last]) - 14) })
  // First, middle and last labels: enough to read the dates without crowding.
  const marks = [...new Set([0, Math.floor(last / 2), last])]
  marks.forEach((index) => {
    const label = fitText(fonts.body, chart.points[index].label, 8, 90)
    const labelWidth = fonts.body.widthOfTextAtSize(label, 8)
    const x = index === 0 ? left : index === last ? left + width - labelWidth : xFor(index) - labelWidth / 2
    sheet.text(label, x, 8, fonts.body, brand.muted, { top: top + plotH + 7 })
  })
  sheet.y = top + plotH + 24
}

function drawTable(sheet: Sheet, table: NonNullable<ReportSection["table"]>) {
  const { fonts, brand } = sheet
  const count = table.columns.length
  const rows = table.rows.map((row) => Array.from({ length: count }, (_, index) => row[index] ?? ""))
  const size = count > 6 ? 8.5 : 9.5
  const rightAligned = table.columns.map((_, index) => index > 0 && rows.every((row) => !row[index] || looksNumeric(row[index])))
  // Each column asks for the width of its widest cell (capped); the first column takes what is left over.
  const natural = table.columns.map((title, index) =>
    Math.min(index === 0 ? 220 : 130, Math.max(fonts.bold.widthOfTextAtSize(safeText(fonts.bold, title), 8.5), ...rows.slice(0, 120).map((row) => fonts.body.widthOfTextAtSize(safeText(fonts.body, row[index]), size))) + 22)
  )
  const total = natural.reduce((sum, width) => sum + width, 0)
  const widths = total > CONTENT_W ? natural.map((width) => (width / total) * CONTENT_W) : natural.map((width, index) => (index === 0 ? width + (CONTENT_W - total) : width))
  const starts = widths.map((_, index) => MARGIN + widths.slice(0, index).reduce((sum, width) => sum + width, 0))
  const cell = (text: string, index: number, font: PDFFont, textSize: number, hex: string) => {
    const fitted = fitText(font, text, textSize, widths[index] - (index > 0 ? 16 : 10))
    if (rightAligned[index]) sheet.text(fitted, starts[index] + widths[index] - 4, textSize, font, hex, { right: true })
    else sheet.text(fitted, starts[index] + (index > 0 ? 10 : 0), textSize, font, hex)
  }
  const head = () => {
    table.columns.forEach((title, index) => cell(title, index, fonts.bold, 8.5, brand.muted))
    sheet.y += 14
    sheet.rule(sheet.y - 2, brand.muted)
    sheet.y += 5
  }
  sheet.need(19 + Math.min(rows.length, 4) * 18)
  head()
  rows.forEach((row, rowIndex) => {
    if (sheet.y + 18 > PAGE_H - FOOT) {
      sheet.addPage()
      head()
    }
    if (rowIndex % 2 === 1) sheet.rect(MARGIN - 4, sheet.y - 3.5, CONTENT_W + 8, 17, brand.canvas)
    row.forEach((value, index) => cell(value, index, index === 0 ? fonts.bold : fonts.body, size, brand.ink))
    sheet.y += 17
  })
  sheet.y += 6
  if (table.note) {
    sheet.paragraph(table.note, 8.5, fonts.body, brand.muted)
    sheet.y += 2
  }
}

export async function buildCustomReportPdf(input: { brand: Brand; spec: ReportSpec; timeZone: string; now?: Date }): Promise<Uint8Array> {
  const { brand, spec, timeZone } = input
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  pdf.setTitle(`${spec.title} - ${brand.studioName}`)
  pdf.setAuthor(brand.studioName)
  pdf.setCreator("CURRENT")
  const fonts = await embedFonts(pdf, brand)
  const sheet = new Sheet(pdf, fonts, brand)

  // Header band in the studio's own background colour, with its logo (or its name).
  const titleLines = wrapText(fonts.display, spec.title, 26, CONTENT_W).slice(0, 2)
  const bandH = 142 + (titleLines.length - 1) * 31
  sheet.rect(0, 0, PAGE_W, bandH, brand.canvas)
  sheet.rect(0, bandH, PAGE_W, 3, brand.accent)
  let logo: PDFImage | null = null
  if (brand.logoPng && brand.logoSize) {
    try {
      logo = await pdf.embedPng(brand.logoPng)
    } catch {
      logo = null
    }
  }
  if (logo && brand.logoSize) {
    const scale = Math.min(40 / brand.logoSize.height, 170 / brand.logoSize.width)
    sheet.page.drawImage(logo, { x: MARGIN, y: PAGE_H - 34 - brand.logoSize.height * scale, width: brand.logoSize.width * scale, height: brand.logoSize.height * scale })
  } else {
    sheet.text(fitText(fonts.display, brand.studioName, 20, 300), MARGIN, 20, fonts.display, brand.accent, { top: 40 })
  }
  const prepared = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone }).format(input.now ?? new Date())
  sheet.text(`Prepared ${prepared}`, PAGE_W - MARGIN, 9, fonts.body, brand.muted, { right: true, top: 44 })
  titleLines.forEach((line, index) => sheet.text(line, MARGIN, 26, fonts.display, brand.ink, { top: 88 + index * 31 }))
  sheet.text(fitText(fonts.body, spec.period, 10, CONTENT_W), MARGIN, 10, fonts.body, brand.muted, { top: 118 + (titleLines.length - 1) * 31 })
  sheet.y = bandH + 26

  sheet.paragraph(spec.summary, 11.5, fonts.body, brand.ink)
  sheet.y += 14
  if (spec.highlights?.length) drawHighlights(sheet, spec.highlights)

  for (const section of spec.sections) {
    // A heading never sits alone at the foot of a page: it moves over with the first thing under it.
    const chartHeight = section.chart
      ? section.chart.kind === "line" && section.chart.points.length > 1
        ? 190
        : Math.ceil(Math.min(section.chart.points.length, 24) / (section.chart.points.length > 12 ? 2 : 1)) * 27 + 16
      : 0
    const textHeight = section.text ? Math.min(90, wrapText(fonts.body, section.text, 10.5, CONTENT_W).length * 15.5 + 8) : 0
    const firstBlock = section.chart
      ? textHeight + chartHeight
      : section.table
        ? textHeight + 100
        : section.insights?.length
          ? textHeight + Math.min(260, section.insights.reduce((sum, insight) => sum + wrapText(fonts.body, insight, 10, CONTENT_W - 40).length * 14.5 + 5, 17))
          : Math.max(textHeight, 40)
    sheet.need(46 + firstBlock)
    sheet.rect(MARGIN, sheet.y + 2, 18, 2.5, brand.accent)
    sheet.y += 12
    for (const line of wrapText(fonts.display, section.heading, 16, CONTENT_W)) {
      sheet.text(line, MARGIN, 16, fonts.display, brand.ink)
      sheet.y += 22
    }
    sheet.y += 4
    if (section.text) {
      for (const line of wrapText(fonts.body, section.text, 10.5, CONTENT_W)) {
        if (sheet.y + 16 > PAGE_H - FOOT) sheet.addPage()
        sheet.text(line, MARGIN, 10.5, fonts.body, brand.ink)
        sheet.y += 15.5
      }
      sheet.y += 8
    }
    if (section.chart) {
      if (section.chart.kind === "line" && section.chart.points.length > 1) drawLineChart(sheet, section.chart)
      else drawBarChart(sheet, section.chart)
      if (section.chart.caption) {
        sheet.paragraph(section.chart.caption, 8.5, fonts.body, brand.muted)
      }
      sheet.y += 10
    }
    if (section.table) drawTable(sheet, section.table)
    if (section.insights?.length) drawInsights(sheet, section.insights)
    sheet.y += 10
  }

  sheet.pages.forEach((page, index) => {
    sheet.page = page
    sheet.rule(PAGE_H - 46, brand.line)
    sheet.text(fitText(fonts.body, `${brand.studioName}  ·  ${spec.title}  ·  ${spec.period}`, 7.5, CONTENT_W - 70), MARGIN, 7.5, fonts.body, brand.muted, { top: PAGE_H - 38 })
    sheet.text(`Page ${index + 1} of ${sheet.pages.length}`, PAGE_W - MARGIN, 7.5, fonts.body, brand.muted, { right: true, top: PAGE_H - 38 })
  })
  return pdf.save()
}

