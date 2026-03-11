import { readFile } from "node:fs/promises"
import path from "node:path"
import { DM_Sans, Instrument_Serif } from "next/font/google"
import DeckPreviewEnhancements from "@/components/marketing/deck-preview-enhancements"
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

const previewFrameStyles = `
  html { overflow-y: auto !important; }
  body {
    overflow-x: clip !important;
    overflow-y: visible !important;
    height: auto !important;
    max-height: none !important;
  }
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
  .deck-preview-shell header {
    top: 1rem !important;
    left: 0 !important;
    right: 0 !important;
    background: transparent !important;
    border-bottom: none !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    box-shadow: none !important;
  }
  .deck-preview-shell header.bg-white\\/80 {
    background: transparent !important;
  }
  .deck-preview-shell header .max-w-7xl {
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
  .deck-preview-shell header nav.hidden.md\\:flex.items-center.gap-8 {
    display: none !important;
  }
  .deck-preview-shell header .text-gray-600 {
    color: rgba(26, 26, 26, 0.74) !important;
  }
  .deck-preview-shell header .hover\\:text-gray-900:hover {
    color: #0d0d0d !important;
  }
  .deck-preview-shell header .md\\:hidden.p-2 {
    color: #1a1a1a !important;
  }
  .deck-preview-shell header .md\\:hidden.bg-white {
    background: rgba(249, 249, 249, 0.96) !important;
    border-color: rgba(26, 26, 26, 0.12) !important;
    border-radius: 0 0 1rem 1rem;
    margin-top: 0.5rem;
  }
  .deck-preview-shell header .hidden.md\\:flex.items-center.gap-3 > a button {
    background: transparent !important;
    color: rgba(26, 26, 26, 0.82) !important;
  }
  .deck-preview-shell header .hidden.md\\:flex.items-center.gap-3 > a button:hover {
    background: rgba(26, 26, 26, 0.06) !important;
    color: #0d0d0d !important;
  }
  .deck-preview-shell header .hidden.md\\:flex.items-center.gap-3 > button {
    background: transparent !important;
    background-image: none !important;
    color: rgba(26, 26, 26, 0.82) !important;
    border: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
  }
  .deck-preview-shell header .hidden.md\\:flex.items-center.gap-3 > button:hover {
    background: rgba(26, 26, 26, 0.06) !important;
    color: #0d0d0d !important;
  }
  .deck-preview-shell header .md\\:hidden.bg-white .text-gray-600 {
    color: rgba(26, 26, 26, 0.8) !important;
  }
  .deck-preview-shell header .md\\:hidden.bg-white hr {
    border-color: rgba(26, 26, 26, 0.12) !important;
  }
  .deck-preview-shell header .md\\:hidden.bg-white button {
    background: transparent !important;
    background-image: none !important;
    color: rgba(26, 26, 26, 0.82) !important;
    border: none !important;
    justify-content: flex-start !important;
    padding-left: 0 !important;
  }
  .deck-preview-shell header .md\\:hidden.bg-white button:hover {
    background: rgba(26, 26, 26, 0.06) !important;
    color: #0d0d0d !important;
  }
  .deck-preview-shell header .flex.items-center.justify-between.h-16 {
    position: relative;
  }
  .deck-preview-shell header .md\\:hidden.p-2 {
    margin-left: auto;
  }
  .deck-preview-shell header .hidden.md\\:flex.items-center.gap-3 {
    display: none !important;
  }
  .deck-preview-shell header .text-2xl.font-bold,
  .deck-preview-shell header .text-2xl.font-bold span {
    font-family: var(--font-live-home-display), serif !important;
    font-style: italic !important;
    font-weight: 400 !important;
    letter-spacing: -0.05em !important;
    color: #1a1a1a !important;
    -webkit-text-fill-color: #1a1a1a !important;
  }
  .deck-preview-main {
    position: relative;
    z-index: 1;
  }
  .deck-preview-main .fade-up {
    opacity: 1 !important;
    transform: none !important;
  }
  @media (min-width: 768px) {
    .deck-preview-shell header .hidden.md\\:flex.items-center.gap-3 {
      display: flex !important;
    }
  }
  @media (min-width: 1024px) {
    .deck-preview-shell header .flex.items-center.select-none {
      position: absolute !important;
      left: 50% !important;
      transform: translateX(-50%) !important;
      z-index: 2;
    }
    .deck-preview-shell header .hidden.md\\:flex.items-center.gap-3 {
      display: flex !important;
      width: 100% !important;
      justify-content: space-between !important;
      align-items: center !important;
      gap: 0 !important;
    }
    .deck-preview-shell header .hidden.md\\:flex.items-center.gap-3 > a:first-child {
      margin-left: 0 !important;
    }
    .deck-preview-shell header .hidden.md\\:flex.items-center.gap-3 > button:last-child {
      margin-right: 0 !important;
    }
  }
  @media (max-width: 720px) {
    .deck-preview-shell header .max-w-7xl {
      max-width: calc(100% - 1rem) !important;
      border-radius: 1rem !important;
      padding-left: 1rem !important;
      padding-right: 1rem !important;
    }
    .deck-preview-shell header .flex.items-center.justify-between.h-16 {
      height: 3.75rem !important;
    }
    .deck-preview-shell header .hidden.md\\:flex.items-center.gap-3 {
      display: none !important;
    }
    .deck-preview-shell header nav.hidden.md\:flex.items-center.gap-8 {
      display: none !important;
    }
    .deck-preview-shell header .flex.items-center.select-none {
      position: static !important;
      left: auto !important;
      transform: none !important;
      margin-right: auto !important;
      padding-left: 0.55rem !important;
    }
    .deck-preview-shell header .md\:hidden.p-2 {
      margin-left: 0 !important;
    }
  }
`

export default async function DeckStylePreviewPage() {
  const filePath = path.join(process.cwd(), "public", "homepage-preview.html")
  const html = await readFile(filePath, "utf8")
  const extractedStyles = extractTag(html, "style")
  const mainContent = extractTag(html, "main")

  return (
    <div className={`${dmSans.variable} ${instrumentSerif.variable} deck-preview-shell`}>
      <style>{`${previewFrameStyles}\n${extractedStyles}`}</style>
      <MarketingHeader heroVariant="preview" />
      <DeckPreviewEnhancements />
      <main className="deck-preview-main" dangerouslySetInnerHTML={{ __html: mainContent }} />
    </div>
  )
}
