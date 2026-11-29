"use client"

// The studio's logo across the top of its customer web pages, shown only while the studio's full
// look is switched on (`booking.studioBranding`). Not shown inside website embeds (the studio's own
// site already has its header) or on full-screen story pages.

import Link from "next/link"
import { usePathname } from "next/navigation"

const HIDDEN_SEGMENTS = new Set(["embed", "story", "q"])

/**
 * Logo height in pixels for the studio's logo size setting (100% = 48px), kept between 28 and 96.
 * Many logo files carry empty space around the mark, which is why studios raise the size.
 */
export function studioHeaderLogoHeight(logoScale: number | null | undefined) {
  const scale = Number.isFinite(logoScale) ? Number(logoScale) : 100
  return Math.round(Math.max(28, Math.min(96, (48 * scale) / 100)))
}

export function StudioBrandHeader({
  subdomain,
  studioName,
  logoUrl,
  logoScale,
}: {
  subdomain: string
  studioName: string
  logoUrl: string | null
  logoScale: number
}) {
  const pathname = usePathname() || ""
  const segments = pathname.split("/").filter(Boolean)
  const afterStudio = segments[0]?.toLowerCase() === subdomain.toLowerCase() ? segments[1] : segments[0]
  if (afterStudio && HIDDEN_SEGMENTS.has(afterStudio.toLowerCase())) return null

  const base = `/${subdomain}`
  const onAccount = afterStudio === "account"
  const logoHeight = studioHeaderLogoHeight(logoScale)

  return (
    <header className="studio-brand-header border-b" style={{ borderColor: "var(--studio-surface-muted)", backgroundColor: "var(--studio-surface)" }}>
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link href={`${base}/book`} className="flex min-w-0 items-center" aria-label={`${studioName}: book a class`}>
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- studio logos live on their own hosts
            <img
              src={logoUrl}
              alt={studioName}
              className="block max-h-16 w-auto max-w-[60vw] object-contain sm:max-h-none sm:max-w-[320px]"
              style={{ height: `${logoHeight}px` }}
            />
          ) : (
            <span className="studio-brand-header-name truncate text-xl font-semibold text-gray-900">{studioName}</span>
          )}
        </Link>
        <nav className="flex shrink-0 items-center gap-4 text-sm font-semibold">
          {onAccount ? (
            <Link href={`${base}/book`} className="hover:underline" style={{ color: "var(--studio-ink)" }}>
              Book a class
            </Link>
          ) : (
            <Link href={`${base}/account`} className="hover:underline" style={{ color: "var(--studio-ink)" }}>
              My account
            </Link>
          )}
        </nav>
      </div>
    </header>
  )
}
