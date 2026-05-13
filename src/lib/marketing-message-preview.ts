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

const PREVIEW_VARIABLES: Record<string, string> = {
  firstName: "Ava",
  lastName: "Murphy",
  studioName: "Current Studio",
  bookingLink: "https://studio.example/book",
  className: "Reformer Flow",
  date: "Thursday",
  time: "9:30 AM",
  location: "Main Studio",
  locationName: "Main Studio",
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function normalizeHexColor(value: string | null | undefined, fallback: string) {
  if (!value) return fallback
  const trimmed = value.trim()
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : fallback
}

function fontStack(value: string | null | undefined, fallback: string) {
  const normalized = value?.trim()
  return normalized ? `${normalized}, ${fallback}` : fallback
}

export function renderMarketingPreviewVariables(value: string) {
  return value.replace(/\{\{?([a-zA-Z][a-zA-Z0-9]*)\}?\}/g, (match, key: string) => PREVIEW_VARIABLES[key] || match)
}

export function buildMarketingEmailHtml(params: {
  subject?: string | null
  preheader?: string | null
  body: string
  branding?: MarketingPreviewBranding | null
}) {
  const branding = params.branding || {}
  const primaryColor = normalizeHexColor(branding.primaryColor, "#7c3aed")
  const textColor = normalizeHexColor(branding.textColor, "#111827")
  const mutedColor = normalizeHexColor(branding.mutedColor, "#6b7280")
  const canvasColor = normalizeHexColor(branding.canvasColor, "#f9fafb")
  const surfaceColor = normalizeHexColor(branding.surfaceColor, "#ffffff")
  const bodyFont = fontStack(branding.bodyFontFamily, "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif")
  const displayFont = fontStack(branding.displayFontFamily, bodyFont)
  const studioName = escapeHtml(branding.studioName || PREVIEW_VARIABLES.studioName)
  const subject = escapeHtml(renderMarketingPreviewVariables(params.subject || "A note from your studio"))
  const preheader = renderMarketingPreviewVariables(params.preheader || "")
  const logo = branding.logoUrl
    ? `<img src="${escapeHtml(branding.logoUrl)}" alt="${studioName}" style="max-height:48px;max-width:180px;margin-bottom:20px;" />`
    : `<div style="font-family:${displayFont};font-size:22px;font-weight:700;color:${textColor};margin-bottom:20px;">${studioName}</div>`

  const paragraphs = renderMarketingPreviewVariables(params.body || "")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p style="margin:0 0 16px;line-height:1.6;color:${textColor};">${escapeHtml(block).replace(/\n/g, "<br />")}</p>`)
    .join("")

  return `<!doctype html>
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
                ${logo}
                <h1 style="font-family:${displayFont};font-size:30px;line-height:1.15;margin:0 0 18px;color:${textColor};">${subject}</h1>
                ${paragraphs || `<p style="margin:0;color:${mutedColor};">Your email preview will appear here.</p>`}
                <div style="height:1px;background:rgba(17,24,39,0.08);margin:28px 0 18px;"></div>
                <p style="margin:0;color:${mutedColor};font-size:13px;">Sent by ${studioName}</p>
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
</html>`
}
