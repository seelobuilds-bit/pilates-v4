// Trims what a look-up returns before the assistant reads it: contact details come out,
// long lists are cut short (and say so), and the whole thing has a size limit.
// Pure: safe to test.

const CONTACT_KEY = /(e-?mail|phone|mobile|address|postcode|password|token|secret|stripe|cardlast|iban)/i
const EMAIL_VALUE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi

export type TrimOptions = { maxItems: number; maxDepth: number; maxString: number }

export const DEFAULT_TRIM: TrimOptions = { maxItems: 30, maxDepth: 6, maxString: 400 }

export function trimForAssistant(value: unknown, options: TrimOptions = DEFAULT_TRIM, depth = 0): unknown {
  if (value === null || value === undefined) return null
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value === "boolean") return value
  if (typeof value === "string") {
    const cleaned = value.replace(EMAIL_VALUE, "[email hidden]")
    return cleaned.length > options.maxString ? `${cleaned.slice(0, options.maxString)}…` : cleaned
  }
  if (depth >= options.maxDepth) return "[more detail not shown]"
  if (Array.isArray(value)) {
    const items = value.slice(0, options.maxItems).map((item) => trimForAssistant(item, options, depth + 1))
    if (value.length > options.maxItems) items.push(`[${value.length - options.maxItems} more rows not shown]`)
    return items
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (CONTACT_KEY.test(key)) continue
      out[key] = trimForAssistant(item, options, depth + 1)
    }
    return out
  }
  return null
}

/** Only the plain numbers and words at the top of a section: a one-glance summary. */
export function headlineFields(section: unknown): Record<string, unknown> {
  if (!section || typeof section !== "object" || Array.isArray(section)) return {}
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(section as Record<string, unknown>)) {
    if (CONTACT_KEY.test(key)) continue
    if (typeof item === "number" || typeof item === "boolean") out[key] = item
    else if (typeof item === "string" && item.length <= 120) out[key] = item
  }
  return out
}

/** JSON for the assistant, cut down in steps until it fits. */
export function toAssistantJson(value: unknown, maxChars = 60_000) {
  // Whole lists first (every instructor, every class): a list is only cut when it truly won't fit.
  for (const maxItems of [250, 120, 60, 30, 15, 8, 4]) {
    const json = JSON.stringify(trimForAssistant(value, { ...DEFAULT_TRIM, maxItems }))
    if (json.length <= maxChars) return json
  }
  return JSON.stringify({ note: "Too much to show at once. Ask for a shorter period or one part of it." })
}

/** Links the assistant may show: pages inside the studio dashboard, nothing else. */
export function isSafeAssistantLink(href: string) {
  return /^\/studio(\/[A-Za-z0-9\-_/]*)?(\?[A-Za-z0-9\-_=&%.]*)?(#[A-Za-z0-9\-_]*)?$/.test(href) && !href.includes("//")
}
