"use client"

import type React from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { UserPlus } from "lucide-react"

// "Add another person to an existing booking" (switch booking.addPersonLater): shown at checkout
// when the signed-in customer already has a place in this class.
export function BookingExtraPlacePanel({
  bookedPlaces,
  guestName,
  onGuestNameChange,
  accentTextStyle,
}: {
  bookedPlaces: number
  guestName: string
  onGuestNameChange: (value: string) => void
  accentTextStyle: React.CSSProperties
}) {
  return (
    <Card className="border border-gray-200 bg-white shadow-none">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start gap-3">
          <UserPlus className="mt-0.5 h-5 w-5 shrink-0" style={accentTextStyle} />
          <div>
            <p className="text-sm font-semibold text-gray-900">
              You&apos;re already booked in this class{bookedPlaces > 1 ? ` (${bookedPlaces} places)` : ""}
            </p>
            <p className="text-xs text-gray-500">
              This adds one more place for someone else. It can be cancelled on its own.
            </p>
          </div>
        </div>
        <div>
          <Label htmlFor="extra-place-guest-name">Their name (optional)</Label>
          <Input
            id="extra-place-guest-name"
            value={guestName}
            maxLength={60}
            onChange={(event) => onGuestNameChange(event.target.value)}
            placeholder="So the studio knows who is coming"
          />
        </div>
      </CardContent>
    </Card>
  )
}
