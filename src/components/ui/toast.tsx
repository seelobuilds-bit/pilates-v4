"use client"

import * as React from "react"
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { PortalScopeFrame } from "@/components/ui/portal-scope"

/**
 * Small in-page messages ("Saved", "Could not send") that replace the browser's
 * grey alert() box. Call `toast("…")`, `toast.success("…")` or `toast.error("…")`
 * from anywhere; a <Toaster /> in the layout draws them.
 *
 * If no <Toaster /> is on the page the message falls back to the browser alert,
 * so a message can never be silently lost.
 */

export type ToastVariant = "default" | "success" | "error"

export type ToastInput = {
  title?: string
  description?: string
  variant?: ToastVariant
  /** Milliseconds before it hides. Errors stay longer by default. */
  duration?: number
}

type ToastItem = Required<Pick<ToastInput, "variant" | "duration">> & {
  id: number
  title?: string
  description?: string
}

type Listener = (items: ToastItem[]) => void

let items: ToastItem[] = []
let nextId = 1
let mountedToasters = 0
const listeners = new Set<Listener>()

function emit() {
  for (const listener of listeners) listener(items)
}

function dismissToast(id: number) {
  items = items.filter((item) => item.id !== id)
  emit()
}

function push(input: ToastInput | string, variant?: ToastVariant) {
  const normalized: ToastInput = typeof input === "string" ? { title: input } : input
  const resolvedVariant = variant ?? normalized.variant ?? "default"
  const text = [normalized.title, normalized.description].filter(Boolean).join("\n")

  if (typeof window === "undefined") return -1
  if (mountedToasters === 0) {
    // No toaster on this page: keep the old behaviour so the message is still seen.
    if (text) window.alert(text)
    return -1
  }

  const item: ToastItem = {
    id: nextId++,
    title: normalized.title,
    description: normalized.description,
    variant: resolvedVariant,
    duration: normalized.duration ?? (resolvedVariant === "error" ? 8000 : 4500),
  }
  items = [...items.slice(-3), item]
  emit()
  return item.id
}

type ToastFn = ((input: ToastInput | string) => number) & {
  success: (input: ToastInput | string) => number
  error: (input: ToastInput | string) => number
  dismiss: (id: number) => void
}

export const toast: ToastFn = Object.assign((input: ToastInput | string) => push(input), {
  success: (input: ToastInput | string) => push(input, "success"),
  error: (input: ToastInput | string) => push(input, "error"),
  dismiss: dismissToast,
})

const variantClass: Record<ToastVariant, string> = {
  default: "border-gray-200 bg-white text-gray-900",
  success: "border-emerald-200 bg-white text-gray-900",
  error: "border-red-200 bg-white text-gray-900",
}

const variantIcon: Record<ToastVariant, React.ReactNode> = {
  default: <Info className="h-5 w-5 text-gray-500" aria-hidden="true" />,
  success: <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />,
  error: <AlertTriangle className="h-5 w-5 text-red-600" aria-hidden="true" />,
}

function ToastCard({ item }: { item: ToastItem }) {
  const [paused, setPaused] = React.useState(false)

  React.useEffect(() => {
    if (paused) return
    const timer = window.setTimeout(() => dismissToast(item.id), item.duration)
    return () => window.clearTimeout(timer)
  }, [item.duration, item.id, paused])

  return (
    <div
      role={item.variant === "error" ? "alert" : "status"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={cn(
        "pointer-events-auto flex w-full items-start gap-3 rounded-xl border p-3.5 shadow-lg animate-in fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none",
        variantClass[item.variant]
      )}
    >
      <span className="mt-0.5 shrink-0">{variantIcon[item.variant]}</span>
      <div className="min-w-0 flex-1">
        {item.title ? <p className="whitespace-pre-line break-words text-sm font-medium">{item.title}</p> : null}
        {item.description ? (
          <p className="mt-0.5 whitespace-pre-line break-words text-sm text-gray-600">{item.description}</p>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => dismissToast(item.id)}
        className="-m-1.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-4 w-4" aria-hidden="true" />
        <span className="sr-only">Dismiss message</span>
      </button>
    </div>
  )
}

/** Mount once per layout. Sits above dialogs, bottom-centre on phones and bottom-right on desktop. */
export function Toaster() {
  const [visible, setVisible] = React.useState<ToastItem[]>([])

  React.useEffect(() => {
    mountedToasters += 1
    const listener: Listener = (next) => setVisible(next)
    listeners.add(listener)
    setVisible(items)
    return () => {
      mountedToasters -= 1
      listeners.delete(listener)
    }
  }, [])

  return (
    <PortalScopeFrame>
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-[120] flex flex-col items-center gap-2 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:inset-x-auto sm:right-0 sm:w-full sm:max-w-sm sm:items-end sm:px-5 sm:pb-5"
      >
        {visible.map((item) => (
          <ToastCard key={item.id} item={item} />
        ))}
      </div>
    </PortalScopeFrame>
  )
}
