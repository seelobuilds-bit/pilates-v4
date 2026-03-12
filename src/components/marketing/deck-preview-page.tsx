"use client"

import { useEffect, useState } from "react"
import DemoRequestModal from "@/components/marketing/demo-request-modal"
import MarketingHeader from "@/components/marketing/marketing-header"
import { liveMarketingHeaderShellStyles } from "@/components/marketing/live-home-shell-styles"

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
      <div className="live-home-header-shell">
        <style>{liveMarketingHeaderShellStyles}</style>
        <MarketingHeader onBookDemoClick={() => setDemoModalOpen(true)} />
      </div>
      <main className="deck-preview-main" dangerouslySetInnerHTML={{ __html: mainContent }} />
      <DemoRequestModal
        open={demoModalOpen}
        submitted={demoSubmitted}
        loading={demoLoading}
        fieldPrefix="preview-demo"
        referralSource="website-preview"
        variant="blackHeader"
        onClose={() => {
          setDemoModalOpen(false)
          setDemoSubmitted(false)
        }}
        onSubmit={handleDemoSubmit}
      />
    </div>
  )
}
