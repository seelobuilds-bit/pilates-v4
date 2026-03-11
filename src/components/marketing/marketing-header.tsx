"use client"

import { useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Menu, X } from "lucide-react"

type MarketingHeaderProps = {
  heroVariant?: "default" | "preview"
  onBookDemoClick?: () => void
}

export default function MarketingHeader({
  heroVariant = "default",
  onBookDemoClick,
}: MarketingHeaderProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  const handleBookDemo = () => {
    if (onBookDemoClick) {
      onBookDemoClick()
      return
    }
    window.location.href = "/book-demo"
  }

  return (
    <header className="fixed top-0 left-0 right-0 z-50 bg-white/80 backdrop-blur-xl border-b border-gray-100/50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          <Link href="/" className="flex items-center select-none" style={{ WebkitTapHighlightColor: "transparent" }}>
            {heroVariant === "preview" ? (
              <div
                className="text-[2rem] leading-none tracking-[-0.045em] text-[#111111]"
                style={{
                  fontFamily: "var(--font-live-home-display), serif",
                  fontWeight: 400,
                  fontStyle: "italic",
                }}
              >
                CURRENT
              </div>
            ) : (
              <span className="text-2xl font-bold tracking-tight">
                <span className="bg-gradient-to-r from-[#e3120b] to-[#b10e08] bg-clip-text text-transparent">CURRENT</span>
              </span>
            )}
          </Link>

          <nav className="hidden md:flex items-center gap-8">
            <a href="#why" className="text-sm text-gray-600 hover:text-gray-900 transition-colors">Why CURRENT</a>
            <a href="#features" className="text-sm text-gray-600 hover:text-gray-900 transition-colors">Features</a>
            <a href="#testimonials" className="text-sm text-gray-600 hover:text-gray-900 transition-colors">Stories</a>
            <a href="#faq" className="text-sm text-gray-600 hover:text-gray-900 transition-colors">FAQ</a>
          </nav>

          <div className="hidden md:flex items-center gap-3">
            <Link href="/login">
              <Button variant="ghost" size="sm" className="text-gray-600">Sign In</Button>
            </Link>
            <Button
              size="sm"
              className="motion-shine bg-gradient-to-r from-[#e3120b] to-[#b10e08] hover:from-[#d4100a] hover:to-[#9f0d07] shadow-lg shadow-[#b10e08]/25"
              onClick={handleBookDemo}
            >
              Book a Demo
            </Button>
          </div>

          <button
            type="button"
            className="md:hidden p-2"
            aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileMenuOpen}
            aria-controls="marketing-mobile-menu"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          >
            {mobileMenuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
      </div>

      {mobileMenuOpen && (
        <div id="marketing-mobile-menu" className="md:hidden bg-white border-t border-gray-100 py-4 px-4 shadow-xl">
          <nav className="flex flex-col gap-3">
            <Link href="/login" className="text-gray-600 py-2" onClick={() => setMobileMenuOpen(false)}>Sign In</Link>
            <Button
              className="motion-shine bg-gradient-to-r from-[#e3120b] to-[#b10e08] hover:from-[#d4100a] hover:to-[#9f0d07] w-full"
              onClick={() => {
                handleBookDemo()
                setMobileMenuOpen(false)
              }}
            >
              Book a Demo
            </Button>
          </nav>
        </div>
      )}
    </header>
  )
}
