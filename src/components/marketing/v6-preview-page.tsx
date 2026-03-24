"use client"

import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { SupportWidget } from "@/components/support/support-widget"

type V6PreviewPageProps = {
  className: string
  styles: string
  mainContent: string
}

export default function V6PreviewPage({ className, styles, mainContent }: V6PreviewPageProps) {
  const [widgetMount, setWidgetMount] = useState<Element | null>(null)

  useEffect(() => {
    const mount = document.getElementById("v6-support-widget-mount")
    if (mount) setWidgetMount(mount)
  }, [])

  useEffect(() => {
    const root = document.querySelector(".v6-preview-main")
    if (!root) return

    // Scroll reveal
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) e.target.classList.add("v")
        })
      },
      { threshold: 0.06, rootMargin: "0px 0px -4% 0px" }
    )
    root.querySelectorAll(".r").forEach((el) => observer.observe(el))

    // FAQ
    const faqTriggers = Array.from(root.querySelectorAll<HTMLButtonElement>(".faq-trigger"))
    const faqHandlers: Array<() => void> = []

    faqTriggers.forEach((button) => {
      const handler = () => {
        const item = button.closest(".faq-item")
        if (!item) return
        const isOpen = item.classList.contains("open")
        root.querySelectorAll(".faq-item").forEach((node) => node.classList.remove("open"))
        if (!isOpen) item.classList.add("open")
      }
      button.addEventListener("click", handler)
      faqHandlers.push(handler)
    })

    // Demo modal
    const overlay = root.querySelector<HTMLElement>("#demoOverlay")
    const closeBtn = root.querySelector<HTMLElement>("#demoClose")
    const backdrop = root.querySelector<HTMLElement>("#demoBackdrop")
    const form = root.querySelector<HTMLFormElement>("#demoForm")

    const openModal = (e: Event) => {
      e.preventDefault()
      overlay?.classList.add("open")
    }
    const closeModal = () => {
      overlay?.classList.remove("open")
    }

    const demoLinks = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href="/book-demo"]'))
    demoLinks.forEach((a) => a.addEventListener("click", openModal))
    closeBtn?.addEventListener("click", closeModal)
    backdrop?.addEventListener("click", closeModal)

    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeModal()
    }
    document.addEventListener("keydown", onEscape)

    const onSubmit = async (e: Event) => {
      e.preventDefault()
      if (!form) return

      const submitBtn = form.querySelector<HTMLElement>(".demo-submit span")
      if (submitBtn) submitBtn.textContent = "Sending..."

      const formData = new FormData(form)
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
            referralSource: "homepage-v6",
          }),
        })

        if (res.ok) {
          if (submitBtn) submitBtn.textContent = "Thank you!"
          setTimeout(closeModal, 1500)
          setTimeout(() => {
            if (submitBtn) submitBtn.textContent = "Book My Demo"
            form.reset()
          }, 2000)
        } else {
          const data = await res.json()
          alert(data.error || "Failed to submit. Please try again.")
          if (submitBtn) submitBtn.textContent = "Book My Demo"
        }
      } catch {
        alert("Failed to submit. Please try again.")
        if (submitBtn) submitBtn.textContent = "Book My Demo"
      }
    }
    form?.addEventListener("submit", onSubmit)

    // Embed iframe auto-resize
    const onMessage = (event: MessageEvent) => {
      const data = event.data
      if (!data || data.type !== "sf-booking-embed-resize") return
      const iframe = root.querySelector<HTMLIFrameElement>("#v6-booking-embed")
      if (!iframe) return
      const height = Math.max(400, Number(data.height) || 0)
      iframe.style.setProperty("height", height + "px", "important")
    }
    window.addEventListener("message", onMessage)

    return () => {
      observer.disconnect()
      faqTriggers.forEach((button, i) => button.removeEventListener("click", faqHandlers[i]))
      demoLinks.forEach((a) => a.removeEventListener("click", openModal))
      closeBtn?.removeEventListener("click", closeModal)
      backdrop?.removeEventListener("click", closeModal)
      document.removeEventListener("keydown", onEscape)
      form?.removeEventListener("submit", onSubmit)
      window.removeEventListener("message", onMessage)
    }
  }, [])

  return (
    <div className={className}>
      <style>{styles}</style>
      <main className="v6-preview-main" dangerouslySetInnerHTML={{ __html: mainContent }} />
      {widgetMount && createPortal(<SupportWidget contained />, widgetMount)}
    </div>
  )
}
