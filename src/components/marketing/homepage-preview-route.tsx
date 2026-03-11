import { readFile } from "node:fs/promises"
import path from "node:path"
import { DM_Sans, Instrument_Serif } from "next/font/google"
import postcss from "postcss"
import DeckPreviewPage from "@/components/marketing/deck-preview-page"

const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["300", "400", "500"],
  style: ["normal", "italic"],
  variable: "--font-live-home-body",
})

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
  variable: "--font-live-home-display",
})

function extractTag(source: string, tag: string) {
  const match = source.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"))
  return match?.[1] ?? ""
}

function stripPreviewHeroSection(source: string) {
  return source.replace(/<section\b[^>]*class="[^"]*\bhero\b[^"]*"[^>]*>[\s\S]*?<\/section>/i, "").trim()
}

async function scopePreviewStyles(source: string, scope: string) {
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

const previewFrameStyles = `
  .deck-preview-shell {
    --brand-accent: #e3120b;
    --brand-accent-strong: #b10e08;
    --brand-accent-soft: #f2e5e5;
    --brand-accent-rgb: 227, 18, 11;
    --brand-accent-strong-rgb: 177, 14, 8;
    --brand-accent-soft-rgb: 242, 229, 229;
    background:
      radial-gradient(circle at 12% 18%, rgba(212, 206, 196, 0.4), transparent 26%),
      radial-gradient(circle at 88% 12%, rgba(255, 255, 255, 0.1), transparent 22%),
      linear-gradient(180deg, #f9f9f9 0%, #f2f2f2 44%, #ebebeb 100%);
    color: #1a1a1a;
    font-family: var(--font-live-home-body), sans-serif;
    min-height: 100vh;
  }
  .deck-preview-main {
    position: relative;
    z-index: 1;
    padding-top: 0;
  }
  .deck-preview-main .fade-up {
    opacity: 1 !important;
    transform: none !important;
  }
  .deck-preview-main section {
    scroll-snap-align: none !important;
    scroll-snap-stop: normal !important;
  }
`

export default async function HomepagePreviewRoute() {
  const filePath = path.join(process.cwd(), "public", "homepage-preview.html")
  const html = await readFile(filePath, "utf8")
  const extractedStyles = await scopePreviewStyles(extractTag(html, "style"), ".deck-preview-main")
  const mainContent = stripPreviewHeroSection(extractTag(html, "main"))

  return (
    <DeckPreviewPage
      className={`${dmSans.variable} ${instrumentSerif.variable} deck-preview-shell`}
      styles={`${previewFrameStyles}\n${extractedStyles}`}
      mainContent={mainContent}
    />
  )
}
