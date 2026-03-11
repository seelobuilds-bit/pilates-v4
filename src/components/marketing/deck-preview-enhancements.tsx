"use client"

import { useEffect } from "react"

export default function DeckPreviewEnhancements() {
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
      button.dataset.previewBound = "1"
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

  return null
}
