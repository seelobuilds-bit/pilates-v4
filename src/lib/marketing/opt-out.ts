import { createHmac } from "node:crypto"
import { sign, verify } from "jsonwebtoken"
import { cleanAppBaseUrl, getAppBaseUrl } from "../studio-links"

export type MarketingOptOutChannel = "EMAIL" | "SMS" | "ALL"

type MarketingOptOutPayload = {
  purpose: "marketing-opt-out"
  studioId: string
  clientId: string
  channel: MarketingOptOutChannel
  email?: string
  iat?: number
  exp?: number
}

function baseSecret() {
  return process.env.JWT_SECRET || process.env.NEXTAUTH_SECRET || ""
}

// Opt-out links are signed with a key of their own (derived from the main secret), so they can never
// be mistaken for a member login. Links sent before 19 Oct 2026 were signed with the main secret
// itself; they are still accepted here (opt-out only) until they expire.
function tokenSecret() {
  const base = baseSecret()
  return base ? createHmac("sha256", base).update("marketing-opt-out:v2").digest("hex") : ""
}

function verifyWithSecrets(token: string) {
  for (const secret of [tokenSecret(), baseSecret()]) {
    if (!secret) continue
    try {
      return verify(token, secret) as MarketingOptOutPayload
    } catch {
      // try the next key
    }
  }
  return null
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

export function insertMarketingFooterIntoHtml(html: string, footerHtml: string) {
  const closingBodyIndex = html.search(/<\/body\s*>/i)
  if (closingBodyIndex >= 0) {
    return `${html.slice(0, closingBodyIndex)}${footerHtml}${html.slice(closingBodyIndex)}`
  }

  const closingHtmlIndex = html.search(/<\/html\s*>/i)
  if (closingHtmlIndex >= 0) {
    return `${html.slice(0, closingHtmlIndex)}${footerHtml}${html.slice(closingHtmlIndex)}`
  }

  return `${html}${footerHtml}`
}

export function createMarketingOptOutToken(payload: Omit<MarketingOptOutPayload, "purpose" | "iat" | "exp">) {
  const secret = tokenSecret()
  if (!secret) return null

  return sign({ ...payload, purpose: "marketing-opt-out" }, secret, { expiresIn: "365d" })
}

export function verifyMarketingOptOutToken(token: string | null | undefined): MarketingOptOutPayload | null {
  if (!token) return null

  const decoded = verifyWithSecrets(token)
  if (!decoded || typeof decoded !== "object") return null
  if (decoded.purpose !== "marketing-opt-out") return null
  if (!decoded.studioId || !decoded.clientId) return null
  if (!["EMAIL", "SMS", "ALL"].includes(decoded.channel)) return null
  return decoded
}

export function buildMarketingOptOutUrl(params: {
  baseUrl?: string | null
  studioId: string
  clientId: string
  channel: MarketingOptOutChannel
  email?: string | null
}) {
  const token = createMarketingOptOutToken({
    studioId: params.studioId,
    clientId: params.clientId,
    channel: params.channel,
    email: params.email || undefined,
  })
  if (!token) return null

  const baseUrl = cleanAppBaseUrl(params.baseUrl) || getAppBaseUrl()

  return `${baseUrl}/api/marketing/opt-out?token=${encodeURIComponent(token)}`
}

export function appendMarketingOptOut(params: {
  body: string
  htmlBody?: string | null
  optOutUrl: string | null
  channel: "EMAIL" | "SMS"
  /** The studio's own last line for marketing texts (src/lib/texts), e.g. "Reply STOP to opt out". */
  smsFooter?: string | null
}) {
  if (params.channel === "SMS" && typeof params.smsFooter === "string") {
    const body = params.body.trim()
    return {
      body: params.smsFooter && !body.endsWith(params.smsFooter) ? `${body}\n${params.smsFooter}` : body,
      htmlBody: params.htmlBody || null,
    }
  }

  if (!params.optOutUrl) {
    return {
      body: params.body,
      htmlBody: params.htmlBody || null,
    }
  }

  if (params.channel === "SMS") {
    return {
      body: `${params.body}\n\nOpt out: ${params.optOutUrl}`.trim(),
      htmlBody: params.htmlBody || null,
    }
  }

  const textFooter = `\n\nYou can opt out of marketing messages here: ${params.optOutUrl}`
  // Centred under the email card, in the same quiet grey as the rest of the footer.
  const htmlFooter = `<p style="margin:16px auto 24px;max-width:600px;padding:0 16px;text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#6b7280;font-size:12px;line-height:1.5">You can <a href="${escapeHtml(params.optOutUrl)}" style="color:#6b7280;text-decoration:underline;">opt out of marketing messages</a> at any time.</p>`

  return {
    body: `${params.body}${textFooter}`,
    htmlBody: params.htmlBody
      ? insertMarketingFooterIntoHtml(params.htmlBody, htmlFooter)
      : `<p>${escapeHtml(params.body).replace(/\n/g, "<br>")}</p>${htmlFooter}`,
  }
}
