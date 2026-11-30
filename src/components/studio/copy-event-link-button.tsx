"use client"

import { useEffect, useRef, useState } from "react"
import { Check, Link2 } from "lucide-react"
import { Button, type ButtonProps } from "@/components/ui/button"
import { cn } from "@/lib/utils"

// "Copy booking link" for one class or event date (shared: Classes page, schedule entry).
// `path` is the signed booking link path the server makes with buildClassBookingLinkPath()
// (/{subdomain}/book?classSessionId=...&link=...). The copied link opens that date's checkout
// straight away, signed in or not, even beyond the normal booking window.
export function CopyEventLinkButton({
  path,
  label = "Copy booking link",
  copiedLabel = "Link copied",
  compact = false,
  className,
  variant = "outline",
  size = "sm",
  onCopied,
}: {
  path: string | null | undefined
  label?: string
  copiedLabel?: string
  /** Icon-only on small screens (the label stays for screen readers). */
  compact?: boolean
  className?: string
  variant?: ButtonProps["variant"]
  size?: ButtonProps["size"]
  onCopied?: (url: string) => void
}) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  async function copy() {
    if (!path) return
    const url = `${window.location.origin}${path}`
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      // Some browsers block the clipboard: show the link so it can be copied by hand.
      window.prompt("Copy this booking link:", url)
    }
    setCopied(true)
    onCopied?.(url)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 2500)
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      disabled={!path}
      title={path ? "Copy a link that opens this date's checkout straight away" : "The booking link isn't available right now"}
      aria-label={copied ? copiedLabel : label}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        void copy()
      }}
      className={cn("shrink-0", copied && "border-emerald-300 text-emerald-700", className)}
    >
      {copied ? <Check className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
      <span className={cn("ml-1.5", compact && "sr-only sm:not-sr-only sm:ml-1.5")} aria-live="polite">
        {copied ? copiedLabel : label}
      </span>
    </Button>
  )
}
