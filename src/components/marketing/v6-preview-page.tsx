"use client"

import { useEffect, useRef } from "react"
import { SupportWidget } from "@/components/support/support-widget"

type V6PreviewPageProps = {
  className: string
  styles: string
  mainContent: string
}

function reportHomepageIssue(payload: Record<string, unknown>) {
  try {
    void fetch("/api/monitoring/frontend-error", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...payload,
        page: typeof window !== "undefined" ? window.location.pathname : "/",
      }),
      keepalive: true,
    }).catch(() => {})
  } catch {
    // Never let monitoring become the page failure.
  }
}

export default function V6PreviewPage({ className, styles, mainContent }: V6PreviewPageProps) {
  const widgetRef = useRef<HTMLDivElement>(null)

  // Position the widget overlay to match .support-cta
  useEffect(() => {
    try {
      const target = document.querySelector(".support-cta") as HTMLElement | null
      const wrapper = widgetRef.current
      if (!target || !wrapper) return

      const sync = () => {
        const parent = wrapper.offsetParent as HTMLElement | null
        if (!parent) return
        const tRect = target.getBoundingClientRect()
        const pRect = parent.getBoundingClientRect()
        wrapper.style.top = `${tRect.top - pRect.top}px`
        wrapper.style.left = `${tRect.left - pRect.left}px`
        wrapper.style.width = `${tRect.width}px`
        wrapper.style.height = `${tRect.height}px`
      }

      sync()

      if (typeof ResizeObserver === "undefined") {
        window.addEventListener("resize", sync, { passive: true })
        return () => window.removeEventListener("resize", sync)
      }

      const ro = new ResizeObserver(sync)
      ro.observe(target)
      ro.observe(document.body)
      return () => ro.disconnect()
    } catch (error) {
      reportHomepageIssue({
        type: "homepage-widget-position",
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : null,
      })
    }
  }, [])

  useEffect(() => {
    try {
      const root = document.querySelector(".v6-preview-main")
      if (!root) return

      // Scroll reveal
      const revealTargets = Array.from(root.querySelectorAll(".r"))
      const observer =
        typeof IntersectionObserver === "undefined"
          ? null
          : new IntersectionObserver(
              (entries) => {
                entries.forEach((e) => {
                  if (e.isIntersecting) e.target.classList.add("v")
                })
              },
              { threshold: 0.06, rootMargin: "0px 0px -4% 0px" }
            )

      if (observer) {
        revealTargets.forEach((el) => observer.observe(el))
      } else {
        revealTargets.forEach((el) => el.classList.add("v"))
      }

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
      let lastBookingEmbedHeight = 0
      const onMessage = (event: MessageEvent) => {
        const data = event.data
        if (!data || data.type !== "sf-booking-embed-resize") return
        const iframe = root.querySelector<HTMLIFrameElement>("#v6-booking-embed")
        if (!iframe) return
        const frame = iframe.closest<HTMLElement>(".compare-embed-booking")
        const requestedHeight = Math.ceil(Number(data.height) || 0)
        if (!Number.isFinite(requestedHeight) || requestedHeight <= 0) return

        const height = Math.min(4200, Math.max(640, requestedHeight))
        if (Math.abs(height - lastBookingEmbedHeight) < 4) return

        lastBookingEmbedHeight = height
        iframe.style.setProperty("height", height + "px", "important")
        frame?.style.setProperty("height", height + "px")
      }
      window.addEventListener("message", onMessage)

      // Inject subtle depth styles into homepage embed iframes only
      const bookingIframe = root.querySelector<HTMLIFrameElement>("#v6-booking-embed")
      const automationIframe = root.querySelector<HTMLIFrameElement>("#v6-automation-embed")

      const injectHomepageIframeStyles = (iframe: HTMLIFrameElement | null, mode: "booking" | "marketing") => {
        try {
          const doc = iframe?.contentDocument
          if (!doc) return
          doc.head.querySelector('style[data-v6-homepage="true"]')?.remove()
          const style = doc.createElement("style")
          style.setAttribute("data-v6-homepage", "true")
          style.textContent =
            mode === "booking"
              ? `
                button.rounded-2xl, button.rounded-xl {
                  box-shadow: 0 1px 4px rgba(0,0,0,0.06), 0 3px 10px rgba(0,0,0,0.04) !important;
                  transition: box-shadow 0.2s ease, border-color 0.2s ease !important;
                }
                button.rounded-2xl:hover, button.rounded-xl:hover {
                  box-shadow: 0 2px 8px rgba(0,0,0,0.1), 0 6px 20px rgba(0,0,0,0.06) !important;
                }
              `
            : `
                .shadow-sm,
                .shadow,
                .shadow-md {
                  box-shadow: 0 12px 28px rgba(12,12,12,0.10), 0 3px 10px rgba(12,12,12,0.05) !important;
                }
                .rounded-xl,
                .rounded-2xl {
                  box-shadow: 0 10px 26px rgba(12,12,12,0.08) !important;
                }
                textarea,
                input,
                [data-slot="select-trigger"] {
                  box-shadow: inset 0 1px 2px rgba(12,12,12,0.04), 0 1px 0 rgba(255,255,255,0.9) !important;
                }
              `
          doc.head.appendChild(style)
        } catch {
          // iframe not ready or cross-origin
        }
      }
      const injectBookingStyles = () => injectHomepageIframeStyles(bookingIframe, "booking")
      const injectAutomationStyles = () => injectHomepageIframeStyles(automationIframe, "marketing")
      bookingIframe?.addEventListener("load", injectBookingStyles)
      automationIframe?.addEventListener("load", injectAutomationStyles)

      return () => {
        observer?.disconnect()
        faqTriggers.forEach((button, i) => button.removeEventListener("click", faqHandlers[i]))
        demoLinks.forEach((a) => a.removeEventListener("click", openModal))
        closeBtn?.removeEventListener("click", closeModal)
        backdrop?.removeEventListener("click", closeModal)
        document.removeEventListener("keydown", onEscape)
        form?.removeEventListener("submit", onSubmit)
        window.removeEventListener("message", onMessage)
        bookingIframe?.removeEventListener("load", injectBookingStyles)
        automationIframe?.removeEventListener("load", injectAutomationStyles)
      }
    } catch (error) {
      reportHomepageIssue({
        type: "homepage-enhancement",
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : null,
      })
    }
  }, [])

  useEffect(() => {
    try {
      if (typeof window === "undefined") return
      if (window.location.hostname !== "www.thecurrent.app") return
      if ((window as typeof window & { clarity?: unknown }).clarity) return
      if (document.querySelector('script[data-current-clarity="true"]')) return

      const script = document.createElement("script")
      script.async = true
      script.src = "https://www.clarity.ms/tag/w4af4j7le3"
      script.setAttribute("data-current-clarity", "true")
      document.head.appendChild(script)

      ;(window as typeof window & { clarity?: (...args: unknown[]) => void }).clarity =
        (window as typeof window & { clarity?: (...args: unknown[]) => void }).clarity ||
        function (...args: unknown[]) {
          ;(
            (window as typeof window & { clarity?: ((...args: unknown[]) => void) & { q?: unknown[][] } }).clarity!.q ||
            ((window as typeof window & { clarity?: ((...args: unknown[]) => void) & { q?: unknown[][] } }).clarity!.q = [])
          ).push(args)
        }
    } catch (error) {
      reportHomepageIssue({
        type: "homepage-clarity",
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : null,
      })
    }
  }, [])

  return (
    <div className={className} style={{ position: "relative" }}>
      <style>{styles}</style>
      <main className="v6-preview-main" dangerouslySetInnerHTML={{ __html: mainContent }} />
      <div
        ref={widgetRef}
        style={{ position: "absolute", pointerEvents: "none", zIndex: 20 }}
      >
        <div style={{ pointerEvents: "auto", position: "relative", width: "100%", height: "100%" }}>
          <SupportWidget contained />
        </div>
      </div>
    </div>
  )
}
