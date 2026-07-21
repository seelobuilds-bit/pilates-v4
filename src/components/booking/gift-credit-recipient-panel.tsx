"use client"

import { Gift, User } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"

export type GiftRecipientDetails = {
  firstName: string
  lastName: string
  email: string
  message: string
}

export function GiftCreditRecipientPanel(props: {
  purchaseFor: "self" | "gift"
  onPurchaseForChange: (value: "self" | "gift") => void
  recipient: GiftRecipientDetails
  onRecipientChange: (value: GiftRecipientDetails) => void
  allowPersonalMessage: boolean
  primaryColor: string
}) {
  return (
    <Card className="border-0 bg-transparent shadow-none">
      <CardContent className="space-y-4 p-4 sm:p-6">
        <div>
          <p className="font-medium text-gray-900">Who are these credits for?</p>
          <p className="text-sm text-gray-500">Gift recipients claim the credits, then choose their own classes.</p>
        </div>
        <div className="grid grid-cols-2 rounded-xl border border-gray-200 bg-white p-1">
          {(["self", "gift"] as const).map((value) => {
            const active = props.purchaseFor === value
            return (
              <button
                key={value}
                type="button"
                onClick={() => props.onPurchaseForChange(value)}
                className="flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium"
                style={active ? { backgroundColor: props.primaryColor, color: "white" } : { color: "#52525b" }}
              >
                {value === "self" ? <User className="h-4 w-4" /> : <Gift className="h-4 w-4" />}
                {value === "self" ? "Myself" : "Someone else"}
              </button>
            )
          })}
        </div>
        {props.purchaseFor === "gift" ? (
          <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div><Label>Recipient first name</Label><Input required value={props.recipient.firstName} onChange={(event) => props.onRecipientChange({ ...props.recipient, firstName: event.target.value })} /></div>
              <div><Label>Recipient last name</Label><Input required value={props.recipient.lastName} onChange={(event) => props.onRecipientChange({ ...props.recipient, lastName: event.target.value })} /></div>
            </div>
            <div><Label>Recipient email</Label><Input type="email" required value={props.recipient.email} onChange={(event) => props.onRecipientChange({ ...props.recipient, email: event.target.value })} /><p className="mt-1 text-xs text-gray-500">They must claim using this email address.</p></div>
            {props.allowPersonalMessage ? <div><Label>Personal message (optional)</Label><Textarea maxLength={500} rows={3} value={props.recipient.message} onChange={(event) => props.onRecipientChange({ ...props.recipient, message: event.target.value })} /><p className="mt-1 text-right text-xs text-gray-400">{props.recipient.message.length}/500</p></div> : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
