import { isSafeAssistantLink } from "./shape"

// The assistant writes simple markdown. This turns it into a small tree the chat panel draws
// itself, so no HTML from the model is ever put on the page, and only links to pages inside the
// studio dashboard become clickable. Pure: safe to test.

export type AssistantInline =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; href: string; text: string }

export type AssistantBlock =
  | { type: "paragraph"; inlines: AssistantInline[] }
  | { type: "heading"; inlines: AssistantInline[] }
  | { type: "list"; ordered: boolean; items: AssistantInline[][] }
  | { type: "table"; head: AssistantInline[][]; rows: AssistantInline[][][] }

const INLINE = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`/g

export function parseAssistantInline(source: string): AssistantInline[] {
  const out: AssistantInline[] = []
  let last = 0
  for (const match of source.matchAll(INLINE)) {
    const index = match.index ?? 0
    if (index > last) out.push({ type: "text", text: source.slice(last, index) })
    if (match[1] !== undefined) out.push({ type: "bold", text: match[1] })
    else if (match[2] !== undefined) {
      const href = match[3]
      out.push(isSafeAssistantLink(href) ? { type: "link", href, text: match[2] } : { type: "text", text: match[2] })
    } else if (match[4] !== undefined) out.push({ type: "code", text: match[4] })
    last = index + match[0].length
  }
  if (last < source.length) out.push({ type: "text", text: source.slice(last) })
  return out
}

function tableCells(line: string) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim())
}

const isTableLine = (line: string) => /^\s*\|.*\|\s*$/.test(line)
const isDividerLine = (line: string) => /^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.includes("-")
const bullet = (line: string) => line.match(/^\s*[-*•]\s+(.*)$/)
const numbered = (line: string) => line.match(/^\s*\d+[.)]\s+(.*)$/)

export function parseAssistantMarkdown(source: string): AssistantBlock[] {
  const lines = source.replace(/\r/g, "").split("\n")
  const blocks: AssistantBlock[] = []
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", inlines: parseAssistantInline(paragraph.join(" ")) })
    paragraph = []
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line.trim()) {
      flush()
      continue
    }
    if (isTableLine(line) && i + 1 < lines.length && isDividerLine(lines[i + 1])) {
      flush()
      const head = tableCells(line).map(parseAssistantInline)
      const rows: AssistantInline[][][] = []
      i += 2
      while (i < lines.length && isTableLine(lines[i])) {
        rows.push(tableCells(lines[i]).map(parseAssistantInline))
        i += 1
      }
      i -= 1
      blocks.push({ type: "table", head, rows })
      continue
    }
    const heading = line.match(/^\s*#{1,4}\s+(.*)$/)
    if (heading) {
      flush()
      blocks.push({ type: "heading", inlines: parseAssistantInline(heading[1]) })
      continue
    }
    const item = bullet(line) || numbered(line)
    if (item) {
      flush()
      const ordered = !bullet(line)
      const items: AssistantInline[][] = []
      while (i < lines.length) {
        const next = ordered ? numbered(lines[i]) : bullet(lines[i])
        if (!next) break
        items.push(parseAssistantInline(next[1]))
        i += 1
      }
      i -= 1
      blocks.push({ type: "list", ordered, items })
      continue
    }
    paragraph.push(line.trim())
  }
  flush()
  return blocks
}
