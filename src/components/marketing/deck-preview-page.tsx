"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowRight, Check, Play, Sparkles } from "lucide-react"
import DemoRequestModal from "@/components/marketing/demo-request-modal"
import MarketingHeader from "@/components/marketing/marketing-header"
import { Button } from "@/components/ui/button"
import { liveHomeShellStyles } from "@/components/marketing/live-home-shell-styles"

type DeckPreviewPageProps = {
  className: string
  styles: string
  mainContent: string
}

export default function DeckPreviewPage({ className, styles, mainContent }: DeckPreviewPageProps) {
  const [demoModalOpen, setDemoModalOpen] = useState(false)
  const [demoSubmitted, setDemoSubmitted] = useState(false)
  const [demoLoading, setDemoLoading] = useState(false)

  useEffect(() => {
    const triggers = Array.from(document.querySelectorAll<HTMLButtonElement>(".faq-trigger"))

    const onClick = (button: HTMLButtonElement) => {
      const item = button.closest(".faq-item")
      if (!item) return
      const isOpen = item.classList.contains("open")
      document.querySelectorAll(".faq-item").forEach((node) => node.classList.remove("open"))
      if (!isOpen) item.classList.add("open")
    }

    triggers.forEach((button) => {
      const handler = () => onClick(button)
      button.addEventListener("click", handler)
      ;(button as HTMLButtonElement & { __previewHandler?: () => void }).__previewHandler = handler
    })

    return () => {
      triggers.forEach((button) => {
        const handler = (button as HTMLButtonElement & { __previewHandler?: () => void }).__previewHandler
        if (handler) button.removeEventListener("click", handler)
      })
    }
  }, [])

  const handleBodyClickCapture = (event: React.MouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement | null
    const anchor = target?.closest<HTMLAnchorElement>('a[href="/book-demo"]')
    if (!anchor) return
    event.preventDefault()
    setDemoModalOpen(true)
  }

  const handleDemoSubmit = async (e: React.FormEvent<HTMLFormElement>, referralSource = "website-preview") => {
    e.preventDefault()
    setDemoLoading(true)

    const formData = new FormData(e.currentTarget)
    const firstName = formData.get("firstName") as string
    const lastName = formData.get("lastName") as string

    try {
      const res = await fetch("/api/demo-booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studioName: formData.get("studioName"),
          contactName: `${firstName} ${lastName}`,
          contactEmail: formData.get("email"),
          interests: formData.get("message"),
          referralSource,
        }),
      })

      if (res.ok) {
        setDemoSubmitted(true)
      } else {
        const data = await res.json()
        alert(data.error || "Failed to submit. Please try again.")
      }
    } catch {
      alert("Failed to submit. Please try again.")
    } finally {
      setDemoLoading(false)
    }
  }

  return (
    <div className={className} onClickCapture={handleBodyClickCapture}>
      <style>{styles}</style>
      <div className="live-home-shell">
        <style>{liveHomeShellStyles}</style>
        <div className="marketing-motion-shell min-h-screen bg-white">
          <MarketingHeader onBookDemoClick={() => setDemoModalOpen(true)} />

          <section className="pt-24 pb-8 sm:pt-32 sm:pb-12 px-4 sm:px-6 lg:px-8 relative">
            <div className="absolute inset-0 pointer-events-none overflow-hidden">
              <div className="hero-blob-fast absolute -top-40 -right-40 w-[600px] h-[600px] bg-gradient-to-br from-slate-200/35 via-slate-100/20 to-transparent rounded-full blur-3xl" />
              <div className="hero-blob-soft absolute -top-20 -left-40 w-[500px] h-[500px] bg-gradient-to-br from-zinc-200/24 via-zinc-100/14 to-transparent rounded-full blur-3xl" />
            </div>

            <div className="max-w-4xl mx-auto text-center relative z-10">
              <div className="inline-flex items-center gap-2 bg-gradient-to-r from-pink-50 to-violet-50 border border-pink-100/50 px-4 py-2 rounded-full mb-6 text-sm font-medium">
                <Sparkles className="w-4 h-4 text-pink-500" />
                <span className="bg-gradient-to-r from-pink-600 to-violet-600 bg-clip-text text-transparent">
                  The studio platform built for growth
                </span>
              </div>

              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold text-gray-900 mb-6 leading-[1.1] tracking-tight">
                Stop managing software.
                <br />
                <span className="hero-gradient-accent bg-gradient-to-r from-pink-500 via-rose-500 to-violet-600 bg-clip-text text-transparent">
                  Start growing your studio.
                </span>
              </h1>

              <p className="text-lg sm:text-xl text-gray-600 mb-8 max-w-2xl mx-auto leading-relaxed">
                Bookings, payments, marketing, and reporting — all handled.
                <span className="text-gray-900 font-medium"> You focus on teaching. We focus on everything else.</span>
              </p>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-4 mb-10">
                <Button
                  size="lg"
                  className="motion-shine bg-gradient-to-r from-pink-500 to-violet-600 hover:from-pink-600 hover:to-violet-700 px-8 h-14 text-lg shadow-xl shadow-violet-500/25 w-full sm:w-auto"
                  onClick={() => setDemoModalOpen(true)}
                >
                  Book a Demo
                  <ArrowRight className="ml-2 h-5 w-5" />
                </Button>
                <Link href="/demo/access?next=/studio" className="w-full sm:w-auto">
                  <Button
                    size="lg"
                    variant="outline"
                    className="px-8 h-14 text-lg border-gray-200 hover:bg-gray-50 group w-full sm:w-auto"
                  >
                    <Play className="mr-2 h-5 w-5 text-pink-500 group-hover:scale-110 transition-transform" />
                    See It in Action
                  </Button>
                </Link>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3 text-sm text-gray-500">
                {[
                  "Set up in 48 hours",
                  "Free migration from Mindbody",
                  "No credit card required",
                ].map((item) => (
                  <div key={item} className="flex items-center gap-2">
                    <div className="w-5 h-5 rounded-full bg-emerald-100 flex items-center justify-center">
                      <Check className="w-3 h-3 text-emerald-600" />
                    </div>
                    {item}
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
        </div>
      <main className="deck-preview-main" dangerouslySetInnerHTML={{ __html: mainContent }} />
      <div className="live-home-shell">
        <style>{liveHomeShellStyles}</style>
        <DemoRequestModal
          open={demoModalOpen}
          submitted={demoSubmitted}
          loading={demoLoading}
          fieldPrefix="preview-demo"
          referralSource="website-preview"
          onClose={() => {
            setDemoModalOpen(false)
            setDemoSubmitted(false)
          }}
          onSubmit={handleDemoSubmit}
        />
      </div>
    </div>
  )
}
