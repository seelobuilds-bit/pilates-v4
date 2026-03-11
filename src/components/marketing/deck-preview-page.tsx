"use client"

import { useEffect, useState } from "react"
import MarketingHeader from "@/components/marketing/marketing-header"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ArrowRight, Check, Loader2, X } from "lucide-react"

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

  const handleDemoSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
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
          referralSource: "website-preview",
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
      <MarketingHeader heroVariant="preview" onBookDemoClick={() => setDemoModalOpen(true)} />
      <main className="deck-preview-main" dangerouslySetInnerHTML={{ __html: mainContent }} />

      {demoModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => {
              setDemoModalOpen(false)
              setDemoSubmitted(false)
            }}
          />
          <div
            className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-label="Book demo request form"
          >
            <button
              className="absolute top-4 right-4 p-1 text-gray-400 hover:text-gray-600 transition-colors z-10"
              onClick={() => {
                setDemoModalOpen(false)
                setDemoSubmitted(false)
              }}
            >
              <X className="w-5 h-5" />
            </button>

            {!demoSubmitted ? (
              <>
                <div className="bg-gradient-to-r from-pink-500 to-violet-600 px-6 py-8 text-white">
                  <h3 className="text-2xl font-bold mb-2">Book Your Demo</h3>
                  <p className="text-white/80">
                    See how CURRENT can transform your studio in a free 30-minute call.
                  </p>
                </div>

                <form onSubmit={handleDemoSubmit} className="p-6 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="preview-demo-first-name">First Name</Label>
                      <Input id="preview-demo-first-name" name="firstName" required placeholder="Sarah" />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="preview-demo-last-name">Last Name</Label>
                      <Input id="preview-demo-last-name" name="lastName" required placeholder="Chen" />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="preview-demo-email">Work Email</Label>
                    <Input id="preview-demo-email" name="email" type="email" required placeholder="sarah@yourstudio.com" />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="preview-demo-studio">Studio Name</Label>
                    <Input id="preview-demo-studio" name="studioName" required placeholder="Align Pilates" />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="preview-demo-message">What&apos;s your biggest challenge right now? (Optional)</Label>
                    <Textarea
                      id="preview-demo-message"
                      name="message"
                      placeholder="Managing schedules, retaining clients, too much admin..."
                      rows={3}
                    />
                  </div>

                  <Button
                    type="submit"
                    className="w-full bg-gradient-to-r from-pink-500 to-violet-600 hover:from-pink-600 hover:to-violet-700 h-12 text-lg"
                    disabled={demoLoading}
                  >
                    {demoLoading ? (
                      <>
                        <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                        Submitting...
                      </>
                    ) : (
                      <>
                        Request Demo
                        <ArrowRight className="w-5 h-5 ml-2" />
                      </>
                    )}
                  </Button>

                  <p className="text-xs text-gray-500 text-center">
                    We&apos;ll reach out within 24 hours to schedule your call.
                  </p>
                </form>
              </>
            ) : (
              <div className="p-8 text-center">
                <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-6">
                  <Check className="w-8 h-8 text-emerald-600" />
                </div>
                <h3 className="text-2xl font-bold text-gray-900 mb-2">You&apos;re all set!</h3>
                <p className="text-gray-600 mb-6">
                  Thanks for your interest in CURRENT. We&apos;ll reach out within 24 hours to schedule your personalized demo.
                </p>
                <Button
                  className="bg-gradient-to-r from-pink-500 to-violet-600"
                  onClick={() => {
                    setDemoModalOpen(false)
                    setDemoSubmitted(false)
                  }}
                >
                  Close
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
