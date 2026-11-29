export type MarketingPreviewBranding = {
  studioName?: string | null
  primaryColor?: string | null
  textColor?: string | null
  mutedColor?: string | null
  canvasColor?: string | null
  surfaceColor?: string | null
  bodyFontFamily?: string | null
  displayFontFamily?: string | null
  logoUrl?: string | null
}

export type MarketingEmailBlockType = "heading" | "text" | "button" | "divider" | "spacer" | "image" | "footer"
export type MarketingEmailTextAlign = "left" | "center" | "right"

export type MarketingEmailBuilderBlock = {
  id: string
  type: MarketingEmailBlockType
  content?: string
  label?: string
  url?: string
  imageUrl?: string
  altText?: string
  align?: MarketingEmailTextAlign
  backgroundColor?: string
  buttonColor?: string
  dividerColor?: string
  spacingY?: number
  height?: number
  width?: number
}

export type MarketingEmailBuilderDocument = {
  version: 1
  settings: {
    showHeader: boolean
    showLogo: boolean
    showFooter: boolean
    headerAlign: MarketingEmailTextAlign
  }
  blocks: MarketingEmailBuilderBlock[]
}

export type MarketingEmailPresetKey = "announcement" | "winBack" | "classReminder" | "promotion" | "newsletter"

export type MarketingEmailGeneratedMetadata = {
  version: 1
  generated: true
  preheader: string
}

export type MarketingEmailHtmlRenderMode = "template" | "preview"

export const MARKETING_PREVIEW_VARIABLES: Readonly<Record<string, string>> = {
  firstName: "Ava",
  lastName: "Murphy",
  studioName: "Current Studio",
  bookingLink: "https://studio.example/book",
  promoCode: "WELCOME20",
  promoBookingLink: "https://studio.example/book?promo=WELCOME20",
  reviewLink: "https://studio.example/review/abc123",
  className: "Reformer Flow",
  date: "Thursday",
  time: "9:30 AM",
  location: "Main Studio",
  locationName: "Main Studio",
  locationAddress: "1 Studio Street, Dublin, Ireland",
  teacherName: "Sarah Kelly",
  creditsLeft: "1 credit",
  packName: "5 Class Pack",
  packExpiryDate: "Friday, 30 October 2026",
  // A made-up sample: previews never show or make a real member's refer a friend link.
  referralLink: "https://studio.example/r/AVA7K2Q",
  // Older class names, still filled in by class automations.
  classDate: "Thursday",
  classTime: "9:30 AM",
  // "Fill quiet classes": a made-up regular's usual Thursday class, which has room
  // (the same samples the automation test send uses).
  classWeekday: "Thursday",
  classDay: "Thursday",
  spotsLeft: "3 spots",
  timesBooked: "5",
  classBookingLink: "https://studio.example/book",
}

const BUILDER_METADATA_PREFIX = "current-email-builder:"
const GENERATED_METADATA_PREFIX = "current-email-generated:"
const DEFAULT_BUILDER_SETTINGS: MarketingEmailBuilderDocument["settings"] = {
  showHeader: true,
  showLogo: true,
  showFooter: true,
  headerAlign: "left",
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function escapeAttribute(value: string) {
  return escapeHtml(value).replace(/`/g, "&#96;")
}

function normalizeHexColor(value: string | null | undefined, fallback: string) {
  if (!value) return fallback
  const trimmed = value.trim()
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : fallback
}

function normalizeNumber(value: unknown, fallback: number, min: number, max: number) {
  const parsed = Math.round(Number(value))
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function normalizeAlign(value: unknown): MarketingEmailTextAlign {
  return value === "center" || value === "right" ? value : "left"
}

function fontStack(value: string | null | undefined, fallback: string) {
  const normalized = value?.trim()
  return normalized ? `${normalized}, ${fallback}` : fallback
}

function makeBlockId(type: MarketingEmailBlockType) {
  return `${type}-${Math.random().toString(36).slice(2, 9)}`
}

/** True when a Button block's URL will survive rendering (otherwise the button links nowhere). */
export function isUsableMarketingButtonUrl(value: string | null | undefined) {
  const template = (value || "").trim()
  if (!template) return true
  return safeUrl(template, "") !== ""
}

function safeUrl(value: string | null | undefined, fallback = "#") {
  const template = (value || "").trim()
  if (!template) return fallback

  if (/^(?:\{\{[a-zA-Z][a-zA-Z0-9]*\}\}|\{[a-zA-Z][a-zA-Z0-9]*\})$/.test(template)) {
    return escapeAttribute(template)
  }

  if (/^(https?:|mailto:|tel:)/i.test(template)) {
    return escapeAttribute(template)
  }

  if (template.startsWith("/") || template.startsWith("#")) {
    return escapeAttribute(template)
  }

  return fallback
}

function serializeBuilderDocument(builder: MarketingEmailBuilderDocument) {
  return `<!-- ${BUILDER_METADATA_PREFIX}${encodeURIComponent(JSON.stringify(builder))} -->`
}

function serializeGeneratedMetadata(metadata: MarketingEmailGeneratedMetadata) {
  return `<!-- ${GENERATED_METADATA_PREFIX}${encodeURIComponent(JSON.stringify(metadata))} -->`
}

function sanitizeBuilderBlock(input: unknown, fallbackIndex: number): MarketingEmailBuilderBlock | null {
  if (!input || typeof input !== "object") return null
  const record = input as Record<string, unknown>
  const type = record.type
  if (
    type !== "heading" &&
    type !== "text" &&
    type !== "button" &&
    type !== "divider" &&
    type !== "spacer" &&
    type !== "image" &&
    type !== "footer"
  ) {
    return null
  }

  return {
    id: typeof record.id === "string" && record.id ? record.id : `${type}-${fallbackIndex + 1}`,
    type,
    content: typeof record.content === "string" ? record.content : "",
    label: typeof record.label === "string" ? record.label : "",
    url: typeof record.url === "string" ? record.url : "",
    imageUrl: typeof record.imageUrl === "string" ? record.imageUrl : "",
    altText: typeof record.altText === "string" ? record.altText : "",
    align: normalizeAlign(record.align),
    backgroundColor:
      typeof record.backgroundColor === "string" && /^#[0-9a-fA-F]{6}$/.test(record.backgroundColor)
        ? record.backgroundColor
        : undefined,
    buttonColor:
      typeof record.buttonColor === "string" && /^#[0-9a-fA-F]{6}$/.test(record.buttonColor)
        ? record.buttonColor
        : undefined,
    dividerColor:
      typeof record.dividerColor === "string" && /^#[0-9a-fA-F]{6}$/.test(record.dividerColor)
        ? record.dividerColor
        : undefined,
    spacingY: normalizeNumber(record.spacingY, 20, 0, 56),
    height: normalizeNumber(record.height, 24, 8, 96),
    width: normalizeNumber(record.width, 520, 96, 640),
  }
}

/** Previews show the studio's own name, not the sample "Current Studio". */
export function marketingPreviewOverridesForBranding(
  branding: MarketingPreviewBranding | null | undefined
): Record<string, string> {
  const studioName = branding?.studioName?.trim()
  return studioName ? { studioName } : {}
}

export function renderMarketingPreviewVariables(
  value: string,
  overrides: Readonly<Record<string, string>> = {}
) {
  const variables = { ...MARKETING_PREVIEW_VARIABLES, ...overrides }
  return value.replace(
    /\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}|\{([a-zA-Z][a-zA-Z0-9]*)\}/g,
    (match, doubleBraceKey: string | undefined, singleBraceKey: string | undefined) =>
      variables[doubleBraceKey || singleBraceKey || ""] || match
  )
}

export function parseMarketingEmailGeneratedMetadata(
  htmlBody: string | null | undefined
): MarketingEmailGeneratedMetadata | null {
  if (!htmlBody) return null
  const match = htmlBody.match(/<!--\s*current-email-generated:([^>]*)-->/)
  if (!match?.[1]) return null

  try {
    const parsed = JSON.parse(decodeURIComponent(match[1].trim())) as Partial<MarketingEmailGeneratedMetadata>
    if (parsed.version !== 1 || parsed.generated !== true || typeof parsed.preheader !== "string") return null
    return {
      version: 1,
      generated: true,
      preheader: parsed.preheader,
    }
  } catch {
    return null
  }
}

export function parseMarketingEmailBuilderDocument(htmlBody: string | null | undefined): MarketingEmailBuilderDocument | null {
  if (!htmlBody) return null
  const match = htmlBody.match(/<!--\s*current-email-builder:([^>]*)-->/)
  if (!match?.[1]) return null

  try {
    const parsed = JSON.parse(decodeURIComponent(match[1].trim())) as Partial<MarketingEmailBuilderDocument>
    const blocks = Array.isArray(parsed.blocks)
      ? parsed.blocks
          .map((block, index) => sanitizeBuilderBlock(block, index))
          .filter((block): block is MarketingEmailBuilderBlock => Boolean(block))
      : []

    return {
      version: 1,
      settings: {
        showHeader: parsed.settings?.showHeader !== false,
        showLogo: parsed.settings?.showLogo !== false,
        showFooter: parsed.settings?.showFooter !== false,
        headerAlign: normalizeAlign(parsed.settings?.headerAlign),
      },
      blocks: blocks.length ? blocks : createMarketingEmailBuilderDocument({ body: "" }).blocks,
    }
  } catch {
    return null
  }
}

export function createMarketingEmailBuilderDocument(params: { body?: string | null } = {}): MarketingEmailBuilderDocument {
  const body = params.body?.trim()

  return {
    version: 1,
    settings: { ...DEFAULT_BUILDER_SETTINGS },
    blocks: body
      ? body.split(/\n{2,}/).map((content, index) => ({
          id: `text-${index + 1}`,
          type: "text",
          content: content.trim(),
          align: "left",
          spacingY: 18,
        }))
      : [
          {
            id: "heading-1",
            type: "heading",
            content: "A fresh update from {studioName}",
            align: "left",
            spacingY: 18,
          },
          {
            id: "text-1",
            type: "text",
            content: "Hi {firstName},\n\nAdd your message here and make it feel unmistakably like your studio.",
            align: "left",
            spacingY: 18,
          },
          {
            id: "button-1",
            type: "button",
            label: "Book your next class",
            url: "{bookingLink}",
            align: "left",
            spacingY: 22,
          },
        ],
  }
}

export function createMarketingEmailBuilderBlock(type: MarketingEmailBlockType): MarketingEmailBuilderBlock {
  const base = { id: makeBlockId(type), type, align: "left" as MarketingEmailTextAlign, spacingY: 18 }

  switch (type) {
    case "heading":
      return { ...base, content: "New section heading" }
    case "text":
      return { ...base, content: "Write a short, useful paragraph for your clients." }
    case "button":
      return { ...base, label: "Book now", url: "{bookingLink}", spacingY: 22 }
    case "divider":
      return { ...base, dividerColor: "#e5e7eb", spacingY: 18 }
    case "spacer":
      return { ...base, height: 24, spacingY: 0 }
    case "image":
      return { ...base, imageUrl: "", altText: "Studio image", align: "center", width: 520, spacingY: 18 }
    case "footer":
      return { ...base, content: "Questions? Reply to this email and we will help.", align: "center", spacingY: 18 }
  }
}

export function getMarketingEmailBuilderPreset(key: MarketingEmailPresetKey): MarketingEmailBuilderDocument {
  const preset = createMarketingEmailBuilderDocument({ body: "" })

  const presets: Record<MarketingEmailPresetKey, MarketingEmailBuilderBlock[]> = {
    announcement: [
      { ...createMarketingEmailBuilderBlock("heading"), id: "announcement-heading", content: "Something new is waiting" },
      {
        ...createMarketingEmailBuilderBlock("text"),
        id: "announcement-text",
        content: "Hi {firstName},\n\nWe have a studio update to share with you. Here is what is changing and why it matters.",
      },
      { ...createMarketingEmailBuilderBlock("button"), id: "announcement-button", label: "View the update", url: "{bookingLink}" },
    ],
    winBack: [
      { ...createMarketingEmailBuilderBlock("heading"), id: "winback-heading", content: "We saved you a spot, {firstName}" },
      {
        ...createMarketingEmailBuilderBlock("text"),
        id: "winback-text",
        content: "It has been a little while since we saw you in the studio. Come back for a class and ease back in.",
      },
      { ...createMarketingEmailBuilderBlock("button"), id: "winback-button", label: "Find a class", url: "{bookingLink}" },
    ],
    classReminder: [
      { ...createMarketingEmailBuilderBlock("heading"), id: "reminder-heading", content: "Your {className} class is coming up" },
      {
        ...createMarketingEmailBuilderBlock("text"),
        id: "reminder-text",
        content: "Hi {firstName},\n\nA quick reminder that you are booked for {className} on {date} at {time}.",
      },
      { ...createMarketingEmailBuilderBlock("divider"), id: "reminder-divider" },
      { ...createMarketingEmailBuilderBlock("footer"), id: "reminder-footer", content: "Need to make a change? Manage your booking before the cancellation window closes." },
    ],
    promotion: [
      { ...createMarketingEmailBuilderBlock("heading"), id: "promo-heading", content: "A little extra motivation" },
      {
        ...createMarketingEmailBuilderBlock("text"),
        id: "promo-text",
        content: "Hi {firstName},\n\nFor a limited time, you can claim this studio offer and put your next class on the calendar.",
      },
      { ...createMarketingEmailBuilderBlock("button"), id: "promo-button", label: "Claim the offer", url: "{bookingLink}" },
    ],
    newsletter: [
      { ...createMarketingEmailBuilderBlock("heading"), id: "newsletter-heading", content: "This month at {studioName}" },
      {
        ...createMarketingEmailBuilderBlock("text"),
        id: "newsletter-intro",
        content: "Hi {firstName},\n\nHere is what is happening in the studio this month.",
      },
      { ...createMarketingEmailBuilderBlock("divider"), id: "newsletter-divider" },
      {
        ...createMarketingEmailBuilderBlock("text"),
        id: "newsletter-story",
        content: "Add a teacher spotlight, schedule note, member story, or seasonal class recommendation.",
      },
      { ...createMarketingEmailBuilderBlock("button"), id: "newsletter-button", label: "See the schedule", url: "{bookingLink}" },
    ],
  }

  return {
    ...preset,
    blocks: presets[key],
  }
}

export function buildPlainTextFromMarketingEmailBuilder(builder: MarketingEmailBuilderDocument) {
  return builder.blocks
    .map((block) => {
      if (block.type === "heading" || block.type === "text" || block.type === "footer") return block.content?.trim() || ""
      if (block.type === "button") return [block.label, block.url].filter(Boolean).join(": ")
      if (block.type === "image") return block.altText?.trim() || ""
      return ""
    })
    .filter(Boolean)
    .join("\n\n")
}

function renderBuilderBlock(block: MarketingEmailBuilderBlock, colors: { textColor: string; mutedColor: string; primaryColor: string }) {
  const align = normalizeAlign(block.align)
  const backgroundColor = block.backgroundColor ? normalizeHexColor(block.backgroundColor, "#ffffff") : "transparent"
  const spacingY = normalizeNumber(block.spacingY, 18, 0, 56)
  const tdStyle = `padding:${spacingY}px 0;background:${backgroundColor};text-align:${align};`

  if (block.type === "heading") {
    const content = escapeHtml(block.content || "")
    return `<tr><td style="${tdStyle}"><h2 style="margin:0;color:${colors.textColor};font-size:24px;line-height:1.2;font-weight:700;">${content}</h2></td></tr>`
  }

  if (block.type === "text") {
    const paragraphs = (block.content || "")
      .split(/\n{2,}/)
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => `<p style="margin:0 0 12px;color:${colors.textColor};font-size:16px;line-height:1.65;">${escapeHtml(item).replace(/\n/g, "<br />")}</p>`)
      .join("")
    return `<tr><td style="${tdStyle}">${paragraphs || `<p style="margin:0;color:${colors.mutedColor};font-size:16px;line-height:1.6;">Add your message text.</p>`}</td></tr>`
  }

  if (block.type === "button") {
    const label = escapeHtml(block.label || "Book now")
    const href = safeUrl(block.url, "#")
    const buttonColor = normalizeHexColor(block.buttonColor, colors.primaryColor)
    return `<tr><td style="${tdStyle}"><a href="${href}" style="display:inline-block;background:${buttonColor};color:#ffffff;text-decoration:none;border-radius:999px;padding:13px 22px;font-size:15px;font-weight:700;line-height:1.2;">${label}</a></td></tr>`
  }

  if (block.type === "divider") {
    const color = normalizeHexColor(block.dividerColor, "#e5e7eb")
    return `<tr><td style="${tdStyle}"><div style="height:1px;background:${color};font-size:0;line-height:0;">&nbsp;</div></td></tr>`
  }

  if (block.type === "spacer") {
    const height = normalizeNumber(block.height, 24, 8, 96)
    return `<tr><td style="height:${height}px;background:${backgroundColor};font-size:0;line-height:0;">&nbsp;</td></tr>`
  }

  if (block.type === "image") {
    const src = safeUrl(block.imageUrl, "")
    if (!src) return `<tr><td style="${tdStyle}"><p style="margin:0;color:${colors.mutedColor};font-size:14px;">Add an image URL or use your studio logo.</p></td></tr>`
    const width = normalizeNumber(block.width, 520, 96, 640)
    const alt = escapeAttribute(block.altText || "Studio image")
    return `<tr><td style="${tdStyle}"><img src="${src}" alt="${alt}" width="${width}" style="display:inline-block;width:100%;max-width:${width}px;height:auto;border:0;border-radius:12px;" /></td></tr>`
  }

  const content = escapeHtml(block.content || "")
  return `<tr><td style="${tdStyle}"><p style="margin:0;color:${colors.mutedColor};font-size:13px;line-height:1.6;">${content}</p></td></tr>`
}

export function buildMarketingEmailHtml(params: {
  subject?: string | null
  preheader?: string | null
  body: string
  branding?: MarketingPreviewBranding | null
  builder?: MarketingEmailBuilderDocument | null
  renderMode?: MarketingEmailHtmlRenderMode
}) {
  const branding = params.branding || {}
  const primaryColor = normalizeHexColor(branding.primaryColor, "#7c3aed")
  const textColor = normalizeHexColor(branding.textColor, "#111827")
  const mutedColor = normalizeHexColor(branding.mutedColor, "#6b7280")
  const canvasColor = normalizeHexColor(branding.canvasColor, "#f9fafb")
  const surfaceColor = normalizeHexColor(branding.surfaceColor, "#ffffff")
  const bodyFont = fontStack(branding.bodyFontFamily, "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif")
  const displayFont = fontStack(branding.displayFontFamily, bodyFont)
  const studioName = escapeHtml(branding.studioName || "{studioName}")
  const subject = escapeHtml(params.subject || "A note from your studio")
  const preheader = params.preheader || ""
  const builder = params.builder
  const headerAlign = builder ? normalizeAlign(builder.settings.headerAlign) : "left"
  const logo = branding.logoUrl && (!builder || builder.settings.showLogo)
    ? `<div style="text-align:${headerAlign};"><img src="${escapeHtml(branding.logoUrl)}" alt="${studioName}" style="display:inline-block;max-height:48px;max-width:180px;margin-bottom:20px;border:0;" /></div>`
    : `<div style="font-family:${displayFont};font-size:22px;font-weight:700;color:${textColor};margin-bottom:20px;text-align:${headerAlign};">${studioName}</div>`

  const builderBlocks = builder
    ? builder.blocks.map((block) => renderBuilderBlock(block, { textColor, mutedColor, primaryColor })).join("")
    : ""

  const paragraphs = (params.body || "")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p style="margin:0 0 16px;line-height:1.6;color:${textColor};">${escapeHtml(block).replace(/\n/g, "<br />")}</p>`)
    .join("")

  const templateHtml = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${subject}</title>
  </head>
  <body style="margin:0;background:${canvasColor};font-family:${bodyFont};">
    ${preheader ? `<div style="display:none;max-height:0;overflow:hidden;color:transparent;">${escapeHtml(preheader)}</div>` : ""}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${canvasColor};padding:28px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:${surfaceColor};border-radius:18px;overflow:hidden;border:1px solid rgba(17,24,39,0.08);">
            <tr>
              <td style="padding:32px;">
                ${!builder || builder.settings.showHeader ? logo : ""}
                <h1 style="font-family:${displayFont};font-size:30px;line-height:1.15;margin:0 0 18px;color:${textColor};">${subject}</h1>
                ${builder ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${builderBlocks}</table>` : paragraphs || `<p style="margin:0;color:${mutedColor};">Your email preview will appear here.</p>`}
                ${!builder || builder.settings.showFooter ? `<div style="height:1px;background:rgba(17,24,39,0.08);margin:28px 0 18px;"></div>
                <p style="margin:0;color:${mutedColor};font-size:13px;">Sent by ${studioName}</p>` : ""}
              </td>
            </tr>
            <tr>
              <td style="height:6px;background:${primaryColor};font-size:0;line-height:0;">&nbsp;</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>${serializeGeneratedMetadata({
    version: 1,
    generated: true,
    preheader,
  })}${builder ? serializeBuilderDocument(builder) : ""}`

  return params.renderMode === "preview"
    ? renderMarketingPreviewVariables(templateHtml, marketingPreviewOverridesForBranding(branding))
    : templateHtml
}
