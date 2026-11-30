"use client"

// "Copy booking link" and, for events, "Copy website code" for one scheduled class.
// The link itself is made by the server (the class page API's bookingLinkPath, which carries the
// signed code), so this only copies it. Used after "Add pop-up / event" saves; the classes and
// events pages may swap in their own shared button later.

import { useState } from "react"
import { Code2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CopyEventLinkButton } from "@/components/studio/copy-event-link-button"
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

  // The signed link when the server gave one; else the plain link to this date.
  const bookingPath =
    bookingLinkPath ||
    (subdomain ? `/${encodeURIComponent(subdomain)}/book?classSessionId=${encodeURIComponent(classSessionId)}` : null)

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
        {/* The same "Copy booking link" button as the Classes page (one shared button). */}
        <CopyEventLinkButton
          path={bookingPath}
          variant="default"
          size="default"
          className="bg-violet-600 text-white hover:bg-violet-700"
          onCopied={(url) => setNotice(`Booking link copied: ${url}`)}
        />
        {!bookingPath ? (
          <p className="text-sm text-gray-600">The booking link isn&apos;t available right now. Open the event and copy it from there.</p>
        ) : null}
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
