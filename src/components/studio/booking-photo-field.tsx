"use client"

// "Photo for your booking pages": one optional photo for a class type or a studio location.
// Shown only while CURRENT has switched on the studio's own look on booking pages
// (`booking.studioBranding`); otherwise it renders nothing. The photo is uploaded through the
// studio's normal storage (/api/upload) and saved straight away, so it needs no Save button.

import { useEffect, useState } from "react"
import { ImageIcon, Loader2, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"

let lookEnabledRequest: Promise<boolean> | null = null

/** Whether the studio's own look is switched on (asked once per page load). */
export function useStudioBookingLookEnabled() {
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    let active = true
    lookEnabledRequest ??= fetch("/api/studio/settings/booking-look", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => data?.enabled === true)
      .catch(() => false)
    void lookEnabledRequest.then((value) => {
      if (active) setEnabled(value)
    })
    return () => {
      active = false
    }
  }, [])
  return enabled
}

export function BookingPhotoField({
  kind,
  id,
  initialUrl,
  label,
  help,
}: {
  kind: "classType" | "location"
  id: string
  initialUrl: string | null | undefined
  label?: string
  help?: string
}) {
  const enabled = useStudioBookingLookEnabled()
  const [url, setUrl] = useState<string | null>(initialUrl || null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)

  useEffect(() => {
    setUrl(initialUrl || null)
  }, [initialUrl])

  if (!enabled) return null

  const save = async (next: string | null) => {
    const response = await fetch("/api/studio/booking-photos", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, id, imageUrl: next }),
    })
    const data = await response.json().catch(() => null)
    if (!response.ok) throw new Error(data?.error || "The photo couldn't be saved.")
    setUrl(data?.imageUrl ?? null)
  }

  const upload = async (file: File | null) => {
    if (!file) return
    if (!file.type.startsWith("image/")) {
      setMessage({ type: "error", text: "Please choose a photo (JPG, PNG or WebP)." })
      return
    }
    setBusy(true)
    setMessage(null)
    try {
      const formData = new FormData()
      formData.append("file", file)
      formData.append("folder", "booking-photos")
      const response = await fetch("/api/upload", { method: "POST", body: formData })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data?.url) throw new Error(data?.error || "The photo couldn't be uploaded.")
      await save(data.url)
      setMessage({ type: "success", text: "Photo saved. It now shows on your booking pages." })
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "The photo couldn't be saved." })
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    setBusy(true)
    setMessage(null)
    try {
      await save(null)
      setMessage({ type: "success", text: "Photo removed." })
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "The photo couldn't be removed." })
    } finally {
      setBusy(false)
    }
  }

  const inputId = `booking-photo-${kind}-${id}`
  return (
    <div className="space-y-2" data-testid="booking-photo-field">
      <p className="text-sm font-medium text-gray-900">{label || "Photo for your booking pages"}</p>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- photos can live on the studio's own site
          <img src={url} alt="" className="h-24 w-full rounded-xl object-cover sm:w-40" />
        ) : (
          <div className="flex h-24 w-full items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 text-gray-400 sm:w-40">
            <ImageIcon className="h-6 w-6" aria-hidden />
          </div>
        )}
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <label
              htmlFor={inputId}
              className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 ${busy ? "pointer-events-none opacity-60" : ""}`}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {url ? "Change photo" : "Add a photo"}
            </label>
            <input
              id={inputId}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0] ?? null
                event.target.value = ""
                void upload(file)
              }}
            />
            {url ? (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void remove()}>
                <Trash2 className="mr-1.5 h-4 w-4" />
                Remove
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-gray-500">
            {help || "Optional. A wide photo works best (at least 1200 pixels across). Saved as soon as you pick it."}
          </p>
          {message ? (
            <p className={`text-xs ${message.type === "success" ? "text-emerald-700" : "text-red-600"}`}>{message.text}</p>
          ) : null}
        </div>
      </div>
    </div>
  )
}
