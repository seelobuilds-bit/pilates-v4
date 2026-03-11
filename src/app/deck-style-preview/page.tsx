import { readFile } from "node:fs/promises"
import path from "node:path"
import Link from "next/link"
import { DM_Sans, Instrument_Serif } from "next/font/google"
import DeckPreviewEnhancements from "@/components/marketing/deck-preview-enhancements"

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
    background:
      radial-gradient(circle at 12% 18%, rgba(212, 206, 196, 0.4), transparent 26%),
      radial-gradient(circle at 88% 12%, rgba(255, 255, 255, 0.1), transparent 22%),
      linear-gradient(180deg, #f9f9f9 0%, #f2f2f2 44%, #ebebeb 100%);
    color: #1a1a1a;
    font-family: var(--font-live-home-body), sans-serif;
    min-height: 100vh;
  }
  .deck-preview-fixed-header {
    position: fixed;
    top: 1rem;
    left: 0;
    right: 0;
    z-index: 50;
    pointer-events: none;
  }
  .deck-preview-fixed-header > * {
    pointer-events: auto;
  }
  .deck-preview-header-shell {
    width: min(950px, calc(100% - 1.5rem));
    height: 64px;
    margin: 0 auto;
    padding: 0 28px;
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    border-radius: 1.1rem;
    background: linear-gradient(145deg, rgba(242, 242, 242, 0.78), rgba(235, 235, 235, 0.72));
    border: 1px solid rgba(212, 206, 196, 0.72);
    backdrop-filter: blur(14px) saturate(130%);
    -webkit-backdrop-filter: blur(14px) saturate(130%);
    box-shadow:
      0 14px 34px rgba(0, 0, 0, 0.12),
      inset 0 1px 0 rgba(255, 255, 255, 0.5);
  }
  .deck-preview-header-link {
    text-decoration: none;
    color: rgba(26, 26, 26, 0.74);
    font-family: var(--font-live-home-body), sans-serif;
    font-size: 0.875rem;
    line-height: 1;
    font-weight: 400;
    padding: 8px 12px;
    border-radius: 999px;
    transition: color 0.2s ease, background 0.2s ease;
    justify-self: start;
  }
  .deck-preview-header-link:last-child {
    justify-self: end;
  }
  .deck-preview-header-link:hover {
    color: #0d0d0d;
    background: rgba(26, 26, 26, 0.06);
  }
  .deck-preview-wordmark {
    font-family: var(--font-live-home-display), serif;
    font-style: italic;
    font-weight: 400;
    font-size: 2rem;
    line-height: 1;
    letter-spacing: -0.045em;
    color: #0d0d0d;
    justify-self: center;
    text-decoration: none;
  }
  .deck-preview-main {
    position: relative;
    z-index: 1;
  }
  .deck-preview-main .fade-up {
    opacity: 1 !important;
    transform: none !important;
  }
  @media (max-width: 720px) {
    .deck-preview-fixed-header {
      width: calc(100% - 18px);
      left: 9px;
      right: 9px;
    }
    .deck-preview-header-shell {
      width: 100%;
      height: 54px;
      padding: 0 16px;
    }
    .deck-preview-wordmark {
      font-size: 1.55rem;
    }
    .deck-preview-header-link {
      font-size: 0.9rem;
      padding: 4px 0;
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
      <div className="deck-preview-fixed-header">
        <div className="deck-preview-header-shell">
          <Link href="/login" className="deck-preview-header-link">
            Sign In
          </Link>
          <Link href="/" className="deck-preview-wordmark">
            CURRENT
          </Link>
          <Link href="/book-demo" className="deck-preview-header-link">
            Book a Demo
          </Link>
        </div>
      </div>
      <DeckPreviewEnhancements />
      <main className="deck-preview-main" dangerouslySetInnerHTML={{ __html: mainContent }} />
    </div>
  )
}
