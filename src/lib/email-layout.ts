// One look for every email the platform sends.
//
// The shell is the same card the marketing builder produces (studio logo or
// name, studio colour, one footer), so a booking confirmation, a gift email and
// a campaign all read as the same studio. Pure functions only: the settings
// preview (browser) and the senders (server) share this file.

export type EmailBranding = {
  studioName?: string | null
  logoUrl?: string | null
  primaryColor?: string | null
  textColor?: string | null
  mutedColor?: string | null
  canvasColor?: string | null
  surfaceColor?: string | null
  displayFontFamily?: string | null
  bodyFontFamily?: string | null
}

/** Emails that come from the platform itself (owner, teacher and HQ mail). */
export const PLATFORM_EMAIL_BRANDING: EmailBranding = {
  studioName: "Current",
  primaryColor: "#e3120b",
  textColor: "#0c0c0c",
  mutedColor: "#666666",
  canvasColor: "#f5f5f5",
  surfaceColor: "#ffffff",
}

const DEFAULT_FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif"

export function escapeEmailHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function hexColor(value: string | null | undefined, fallback: string) {
  const candidate = (value || "").trim()
  return /^#[0-9a-fA-F]{6}$/.test(candidate) ? candidate : fallback
}

function fontStack(value: string | null | undefined, fallback: string) {
  const family = (value || "").replace(/[^a-zA-Z0-9 ,'_-]/g, "").trim()
  return family ? `${family}, ${fallback}` : fallback
}

function safeHref(value: string | null | undefined) {
  const url = (value || "").trim()
  if (/^(https?:|mailto:|tel:)/i.test(url)) return escapeEmailHtml(url)
  // Template variables ({{manageUrl}}, {bookingLink}) are filled in later.
  if (/^(?:\{\{[a-zA-Z][a-zA-Z0-9]*\}\}|\{[a-zA-Z][a-zA-Z0-9]*\})$/.test(url)) return escapeEmailHtml(url)
  return "#"
}

export type ResolvedEmailTheme = {
  studioName: string
  logoUrl: string | null
  primary: string
  text: string
  muted: string
  canvas: string
  surface: string
  bodyFont: string
  displayFont: string
}

export function resolveEmailTheme(branding: EmailBranding | null | undefined): ResolvedEmailTheme {
  const bodyFont = fontStack(branding?.bodyFontFamily, DEFAULT_FONT)
  const logo = (branding?.logoUrl || "").trim()
  return {
    studioName: (branding?.studioName || "").trim() || "Your studio",
    logoUrl: /^https?:\/\//i.test(logo) ? logo : null,
    primary: hexColor(branding?.primaryColor, "#111827"),
    text: hexColor(branding?.textColor, "#111827"),
    muted: hexColor(branding?.mutedColor, "#6b7280"),
    canvas: hexColor(branding?.canvasColor, "#f5f5f4"),
    surface: hexColor(branding?.surfaceColor, "#ffffff"),
    bodyFont,
    displayFont: fontStack(branding?.displayFontFamily, bodyFont),
  }
}

// ---------------------------------------------------------------------------
// Content pieces. Each returns an HTML fragment that sits inside the shell.
// Text arguments are escaped; use the *Html variants only for trusted markup.
// ---------------------------------------------------------------------------

export function emailHeading(text: string, theme: ResolvedEmailTheme) {
  return `<h1 style="margin:0 0 18px;font-family:${theme.displayFont};font-size:28px;line-height:1.2;font-weight:700;color:${theme.text};">${escapeEmailHtml(text)}</h1>`
}

export function emailEyebrow(text: string, theme: ResolvedEmailTheme) {
  return `<p style="margin:0 0 10px;font-size:11px;line-height:1.4;letter-spacing:0.16em;text-transform:uppercase;font-weight:700;color:${theme.primary};">${escapeEmailHtml(text)}</p>`
}

export function emailParagraphHtml(html: string, theme: ResolvedEmailTheme) {
  return `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:${theme.text};">${html}</p>`
}

export function emailParagraph(text: string, theme: ResolvedEmailTheme) {
  return emailParagraphHtml(escapeEmailHtml(text).replace(/\n/g, "<br />"), theme)
}

export function emailMuted(text: string, theme: ResolvedEmailTheme) {
  return `<p style="margin:0 0 12px;font-size:14px;line-height:1.55;color:${theme.muted};">${escapeEmailHtml(text).replace(/\n/g, "<br />")}</p>`
}

/** A boxed summary (class, date, time …). Rows with an empty value are dropped. */
export function emailDetails(
  rows: ReadonlyArray<{ label: string; value: string | null | undefined; valueIsHtml?: boolean }>,
  theme: ResolvedEmailTheme,
  options: { title?: string | null; struck?: boolean } = {}
) {
  const visible = rows.filter((row) => (row.value ?? "").toString().trim())
  if (visible.length === 0 && !options.title) return ""
  const title = options.title
    ? `<p style="margin:0 0 12px;font-family:${theme.displayFont};font-size:19px;line-height:1.3;font-weight:700;color:${theme.text};${options.struck ? "text-decoration:line-through;" : ""}">${escapeEmailHtml(options.title)}</p>`
    : ""
  const body = visible
    .map(
      (row) =>
        `<tr><td style="padding:6px 16px 6px 0;font-size:13px;line-height:1.5;color:${theme.muted};white-space:nowrap;vertical-align:top;">${escapeEmailHtml(row.label)}</td><td style="padding:6px 0;font-size:15px;line-height:1.5;font-weight:600;color:${theme.text};">${row.valueIsHtml ? row.value : escapeEmailHtml(row.value)}</td></tr>`
    )
    .join("")
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:4px 0 22px;border:1px solid rgba(17,24,39,0.10);border-radius:14px;"><tr><td style="padding:18px 20px;"><div style="width:28px;height:3px;background:${theme.primary};border-radius:2px;margin-bottom:14px;font-size:0;line-height:0;">&nbsp;</div>${title}<table role="presentation" cellspacing="0" cellpadding="0">${body}</table></td></tr></table>`
}

export function emailButton(label: string, url: string, theme: ResolvedEmailTheme) {
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:6px 0 22px;"><tr><td style="border-radius:999px;background:${theme.primary};"><a href="${safeHref(url)}" style="display:inline-block;padding:14px 26px;font-size:15px;line-height:1.2;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">${escapeEmailHtml(label)}</a></td></tr></table>`
}

export type EmailNoticeTone = "info" | "success" | "warning"

export function emailNotice(text: string, theme: ResolvedEmailTheme, tone: EmailNoticeTone = "info") {
  const palette = {
    info: { background: "#f3f4f6", color: theme.text },
    success: { background: "#ecfdf5", color: "#065f46" },
    warning: { background: "#fffbeb", color: "#92400e" },
  }[tone]
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 20px;"><tr><td style="padding:14px 16px;border-radius:12px;background:${palette.background};font-size:14px;line-height:1.55;color:${palette.color};">${escapeEmailHtml(text).replace(/\n/g, "<br />")}</td></tr></table>`
}

/** "Can't click the button?" with the raw link underneath. */
export function emailLinkFallback(url: string, theme: ResolvedEmailTheme) {
  return `<p style="margin:18px 0 4px;font-size:12px;line-height:1.5;color:${theme.muted};">Can&#39;t click the button? Copy this link into your browser:</p><p style="margin:0 0 8px;font-size:12px;line-height:1.5;word-break:break-all;"><a href="${safeHref(url)}" style="color:${theme.primary};">${escapeEmailHtml(url)}</a></p>`
}

export function emailQuote(title: string, text: string, theme: ResolvedEmailTheme) {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 20px;"><tr><td style="padding:16px 18px;border-radius:12px;background:#f7f7f5;border-left:3px solid ${theme.primary};"><p style="margin:0 0 6px;font-size:13px;font-weight:700;color:${theme.text};">${escapeEmailHtml(title)}</p><p style="margin:0;font-size:15px;line-height:1.6;color:${theme.text};white-space:pre-wrap;">${escapeEmailHtml(text)}</p></td></tr></table>`
}

/** Plain text (a typed message) as email paragraphs. */
export function emailTextBlock(text: string, theme: ResolvedEmailTheme) {
  return (text || "")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => emailParagraph(block, theme))
    .join("")
}

// ---------------------------------------------------------------------------
// The shell
// ---------------------------------------------------------------------------

export function isFullHtmlDocument(html: string | null | undefined) {
  return /<html[\s>]|<body[\s>]|<!doctype/i.test(html || "")
}

export function renderEmailShell(params: {
  branding: EmailBranding | null | undefined
  contentHtml: string
  preheader?: string | null
  title?: string | null
  /** Small grey line under the divider, e.g. why the person is getting this. */
  footerNote?: string | null
}) {
  const theme = resolveEmailTheme(params.branding)
  const studioName = escapeEmailHtml(theme.studioName)
  const header = theme.logoUrl
    ? `<img src="${escapeEmailHtml(theme.logoUrl)}" alt="${studioName}" style="display:inline-block;max-height:48px;max-width:180px;border:0;" />`
    : `<span style="font-family:${theme.displayFont};font-size:22px;line-height:1.2;font-weight:700;color:${theme.text};">${studioName}</span>`
  const preheader = (params.preheader || "").trim()
  const footerNote = (params.footerNote || "").trim()

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeEmailHtml(params.title || theme.studioName)}</title>
  </head>
  <body style="margin:0;background:${theme.canvas};font-family:${theme.bodyFont};">
    ${preheader ? `<div style="display:none;max-height:0;overflow:hidden;color:transparent;">${escapeEmailHtml(preheader)}</div>` : ""}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${theme.canvas};padding:28px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:${theme.surface};border-radius:18px;overflow:hidden;border:1px solid rgba(17,24,39,0.08);">
            <tr>
              <td style="padding:32px 32px 8px;">
                <div style="margin-bottom:22px;">${header}</div>
                ${params.contentHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:0 32px 26px;">
                <div style="height:1px;background:rgba(17,24,39,0.08);margin:8px 0 16px;font-size:0;line-height:0;">&nbsp;</div>
                <p style="margin:0;font-size:13px;line-height:1.5;color:${theme.muted};">Sent by ${studioName}</p>
                ${footerNote ? `<p style="margin:6px 0 0;font-size:12px;line-height:1.5;color:${theme.muted};">${escapeEmailHtml(footerNote)}</p>` : ""}
              </td>
            </tr>
            <tr>
              <td style="height:6px;background:${theme.primary};font-size:0;line-height:0;">&nbsp;</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
}

/**
 * Anything that is not already a complete HTML document gets the shell. A
 * complete document (a studio's own custom template, a builder campaign) is
 * left exactly as written.
 */
export function ensureBrandedEmailHtml(
  html: string,
  branding: EmailBranding | null | undefined,
  options: { preheader?: string | null; title?: string | null; footerNote?: string | null } = {}
) {
  if (isFullHtmlDocument(html)) return html
  return renderEmailShell({ branding, contentHtml: html, ...options })
}

/** Readable plain-text alternative for an HTML email. */
export function emailHtmlToText(html: string) {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(head|style|script|title)[\s\S]*?<\/\1>/gi, "")
    .replace(/<div style="display:none[\s\S]*?<\/div>/gi, "")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_match, href: string, label: string) => {
      const text = label.replace(/<[^>]*>/g, "").trim()
      return !text || text === href ? href : `${text}: ${href}`
    })
    .replace(/<\/(p|div|h1|h2|h3|tr|li|table)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}
