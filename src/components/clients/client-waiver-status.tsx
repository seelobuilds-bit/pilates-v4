"use client"

import { Card, CardContent } from "@/components/ui/card"
import { CheckCircle, FileSignature } from "lucide-react"

export type ClientWaiverStatus = {
  mode: "off" | "signup" | "firstBooking"
  title: string
  accepted: boolean
  acceptedAt: string | null
  signatureName: string | null
  acceptedCurrentWording: boolean
}

// Staff view of the booking-page waiver on a client's profile: accepted (and when) or not yet.
export function ClientWaiverStatusCard({
  status,
  className,
}: {
  status: ClientWaiverStatus | null | undefined
  className?: string
}) {
  if (!status) return null
  const acceptedOn = status.acceptedAt
    ? new Date(status.acceptedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })
    : null
  return (
    <Card className={`border-0 shadow-sm ${className || ""}`}>
      <CardContent className="flex items-start gap-3 p-4">
        {status.accepted ? (
          <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
        ) : (
          <FileSignature className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
        )}
        <div className="min-w-0">
          <p className="font-medium text-gray-900">
            {status.title}:{" "}
            {status.accepted ? `accepted ${acceptedOn}` : "not yet accepted"}
          </p>
          <p className="text-sm text-gray-500">
            {status.accepted
              ? `${status.signatureName ? `Signed as "${status.signatureName}". ` : ""}${
                  status.acceptedCurrentWording ? "This is the current wording." : "They agreed to earlier wording."
                } The agreement can't be changed.`
              : status.mode === "off"
                ? "Customers aren't asked to agree on the booking page."
                : "New customers agree on the booking page. Customers who booked before aren't asked."}
          </p>
        </div>
      </CardContent>
    </Card>
  )
}
