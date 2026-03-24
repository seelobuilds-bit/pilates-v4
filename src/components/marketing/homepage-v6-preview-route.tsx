import { readFile } from "node:fs/promises"
import path from "node:path"
import { Instrument_Serif } from "next/font/google"
import { Urbanist } from "next/font/google"
import postcss from "postcss"
import V6PreviewPage from "@/components/marketing/v6-preview-page"

const urbanist = Urbanist({
  subsets: ["latin"],
  weight: ["200", "300", "400", "500", "600", "700"],
  variable: "--font-v6-body",
})

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
  variable: "--font-v6-display",
})

function extractTag(source: string, tag: string) {
  const match = source.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"))
  return match?.[1] ?? ""
}

async function scopeStyles(source: string, scope: string) {
  const root = postcss.parse(source)

  root.walkRules((rule) => {
    const parentType = rule.parent?.type
    if (parentType === "atrule" && (rule.parent as { name?: string }).name?.includes("keyframes")) {
      return
    }

    rule.selectors = rule.selectors.map((selector) => {
      const trimmed = selector.trim()
      if (!trimmed) return selector

      if (trimmed === ":root") return `${scope}`
      if (trimmed === "html" || trimmed === "body" || trimmed === "html, body") return `${scope}`
      return `${scope} ${trimmed}`
    })
  })

  return root.toString()
}

const shellStyles = `
  .v6-preview-shell {
    --brand-accent: #e3120b;
    --brand-accent-strong: #b10e08;
    font-family: var(--font-v6-body), system-ui, sans-serif;
    min-height: 100vh;
  }
  .v6-preview-main {
    position: relative;
    z-index: 1;
  }
  .v6-preview-main .r {
    opacity: 1 !important;
    transform: none !important;
  }
`

export default async function HomepageV6PreviewRoute() {
  const filePath = path.join(process.cwd(), "public", "homepage-v6-preview.html")
  const html = await readFile(filePath, "utf8")
  const extractedStyles = await scopeStyles(extractTag(html, "style"), ".v6-preview-main")
  const mainContent = extractTag(html, "main")

  return (
    <V6PreviewPage
      className={`${urbanist.variable} ${instrumentSerif.variable} v6-preview-shell`}
      styles={`${shellStyles}\n${extractedStyles}`}
      mainContent={mainContent}
    />
  )
}
