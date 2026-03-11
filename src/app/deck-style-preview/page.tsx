import { readFile } from "node:fs/promises"
import path from "node:path"
import { DM_Sans, Instrument_Serif } from "next/font/google"
import DeckPreviewPage from "@/components/marketing/deck-preview-page"
import { liveHomeShellStyles } from "@/components/marketing/live-home-shell-styles"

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
  html { overflow-y: auto !important; scroll-snap-type: none !important; }
  .deck-preview-main {
    position: relative;
    z-index: 1;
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

export default async function DeckStylePreviewPage() {
  const filePath = path.join(process.cwd(), "public", "homepage-preview.html")
  const html = await readFile(filePath, "utf8")
  const extractedStyles = extractTag(html, "style")
  const mainContent = extractTag(html, "main").replace(/<header[\s\S]*?<\/header>/i, "")

  return (
    <DeckPreviewPage
      className={`${dmSans.variable} ${instrumentSerif.variable} live-home-shell deck-preview-shell`}
      styles={`${liveHomeShellStyles}\n${previewFrameStyles}\n${extractedStyles}`}
      mainContent={mainContent}
    />
  )
}
