"use client"

// "Copy booking link" and, for events, "Copy website code" for one scheduled class.
// The link itself is made by the server (the class page API's bookingLinkPath, which carries the
// signed code), so this only copies it. Used after "Add pop-up / event" saves; the classes and
// events pages may swap in their own shared button later.

import { useState } from "react"
import { Code2, Link2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { buildEventsEmbedCode } from "@/lib/events-embed-code"

export function CopyEventLinkButtons({
  bookingLinkPath,
  subdomain,
  classSessionId,
  isEvent,
  className = "",
}: {
  bookingLinkPath: string | null
  subdomain: string | null
  classSessionId: string
  isEvent: boolean
  className?: string
}) {
  const [notice, setNotice] = useState<string | null>(null)

  const bookingUrl = () => {
    const path =
      bookingLinkPath ||
      (subdomain ? `/${encodeURIComponent(subdomain)}/book?classSessionId=${encodeURIComponent(classSessionId)}` : null)
    return path ? `${window.location.origin}${path}` : null
  }

  const copy = async (text: string, done: string, fallback: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setNotice(done)
    } catch {
      setNotice(fallback)
    }
  }

  return (
    <div className={className}>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button
          type="button"
          className="bg-violet-600 hover:bg-violet-700"
          onClick={() => {
            const url = bookingUrl()
            if (!url) {
              setNotice("The booking link isn't available right now. Open the event and copy it from there.")
              return
            }
            void copy(url, `Booking link copied: ${url}`, `Copy this booking link: ${url}`)
          }}
        >
          <Link2 className="mr-2 h-4 w-4" />
          Copy booking link
        </Button>
        {isEvent && subdomain ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const code = buildEventsEmbedCode({ baseUrl: window.location.origin, subdomain, classSessionId })
              void copy(code, "Website code copied. Paste it onto the event's page on your website.", `Copy this website code: ${code}`)
            }}
          >
            <Code2 className="mr-2 h-4 w-4" />
            Copy website code
          </Button>
        ) : null}
      </div>
      {notice ? (
        <p role="status" className="mt-3 break-all rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      ) : null}
    </div>
  )
}
