import { readFile } from "node:fs/promises"
import path from "node:path"
import { DM_Sans, Instrument_Serif } from "next/font/google"
import MarketingHeader from "@/components/marketing/marketing-header"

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

const liveHeaderStyles = `
  html {
    overflow-y: auto !important;
  }

  html:has(.live-home-shell) {
    font-size: 100% !important;
  }

  body {
    overflow-x: clip !important;
    overflow-y: visible !important;
    height: auto !important;
    max-height: none !important;
  }

  .live-home-shell {
    --brand-accent: #e3120b;
    --brand-accent-strong: #b10e08;
    --brand-accent-soft: #f2e5e5;
    --brand-accent-rgb: 227, 18, 11;
    --brand-accent-strong-rgb: 177, 14, 8;
    --brand-accent-soft-rgb: 242, 229, 229;
    --brand-ink: #1a1a1a;
    --brand-cream: #f9f9f9;
    background:
      radial-gradient(circle at 12% 18%, rgba(212, 206, 196, 0.4), transparent 26%),
      radial-gradient(circle at 88% 12%, rgba(255, 255, 255, 0.1), transparent 22%),
      linear-gradient(180deg, #f9f9f9 0%, #f2f2f2 44%, #ebebeb 100%);
    color: #1a1a1a;
    font-family: var(--font-live-home-body), sans-serif;
    overflow: visible !important;
  }

  .live-home-shell header {
    top: 1rem !important;
    left: 0 !important;
    right: 0 !important;
    background: transparent !important;
    border-bottom: none !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    box-shadow: none !important;
  }

  .live-home-shell header.bg-white\\/80 {
    background: transparent !important;
  }

  .live-home-shell header .max-w-7xl {
    max-width: min(950px, calc(100% - 1.5rem)) !important;
    background: linear-gradient(145deg, rgba(242, 242, 242, 0.78), rgba(235, 235, 235, 0.72)) !important;
    border: 1px solid rgba(212, 206, 196, 0.72) !important;
    border-radius: 1.1rem !important;
    backdrop-filter: blur(14px) saturate(130%);
    -webkit-backdrop-filter: blur(14px) saturate(130%);
    box-shadow:
      0 14px 34px rgba(0, 0, 0, 0.12),
      inset 0 1px 0 rgba(255, 255, 255, 0.5) !important;
  }

  .live-home-shell header nav.hidden.md\\:flex.items-center.gap-8 {
    display: none !important;
  }

  .live-home-shell header .text-gray-600 {
    color: rgba(26, 26, 26, 0.74) !important;
  }

  .live-home-shell header .hover\\:text-gray-900:hover {
    color: #0d0d0d !important;
  }

  .live-home-shell header .md\\:hidden.p-2 {
    color: #1a1a1a !important;
  }

  .live-home-shell header .md\\:hidden.bg-white {
    background: rgba(249, 249, 249, 0.96) !important;
    border-color: rgba(26, 26, 26, 0.12) !important;
    border-radius: 0 0 1rem 1rem;
    margin-top: 0.5rem;
  }

  .live-home-shell header .hidden.md\\:flex.items-center.gap-3 > a button {
    background: transparent !important;
    color: rgba(26, 26, 26, 0.82) !important;
  }

  .live-home-shell header .hidden.md\\:flex.items-center.gap-3 > a button:hover {
    background: rgba(26, 26, 26, 0.06) !important;
    color: #0d0d0d !important;
  }

  .live-home-shell header .hidden.md\\:flex.items-center.gap-3 > button {
    background: transparent !important;
    background-image: none !important;
    color: rgba(26, 26, 26, 0.82) !important;
    border: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
  }

  .live-home-shell header .hidden.md\\:flex.items-center.gap-3 > button:hover {
    background: rgba(26, 26, 26, 0.06) !important;
    color: #0d0d0d !important;
  }

  .live-home-shell header .md\\:hidden.bg-white .text-gray-600 {
    color: rgba(26, 26, 26, 0.8) !important;
  }

  .live-home-shell header .md\\:hidden.bg-white hr {
    border-color: rgba(26, 26, 26, 0.12) !important;
  }

  .live-home-shell header .md\\:hidden.bg-white button {
    background: transparent !important;
    background-image: none !important;
    color: rgba(26, 26, 26, 0.82) !important;
    border: none !important;
    justify-content: flex-start !important;
    padding-left: 0 !important;
  }

  .live-home-shell header .md\\:hidden.bg-white button:hover {
    background: rgba(26, 26, 26, 0.06) !important;
    color: #0d0d0d !important;
  }

  .live-home-shell header .flex.items-center.justify-between.h-16 {
    position: relative;
  }

  .live-home-shell header .md\\:hidden.p-2 {
    margin-left: auto;
  }

  .live-home-shell header .hidden.md\\:flex.items-center.gap-3 {
    display: none !important;
  }
`

export default async function DeckStylePreviewPage() {
  const filePath = path.join(process.cwd(), "public", "homepage-preview.html")
  const html = await readFile(filePath, "utf8")
  const extractedStyles = extractTag(html, "style")
  const mainContent = extractTag(html, "main")

  return (
    <div className={`${dmSans.variable} ${instrumentSerif.variable} live-home-shell`}>
      <style>{`${liveHeaderStyles}\n${extractedStyles}`}</style>
      <MarketingHeader heroVariant="preview" />
      <div dangerouslySetInnerHTML={{ __html: mainContent }} />
    </div>
  )
}
