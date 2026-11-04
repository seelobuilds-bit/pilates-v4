"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { WAGES_API, sendJson } from "./wages-format"

// "Stop" someone who has left: their last day ends their pay, and past months keep their wages.
export function StopDialog(props: {
  person: { id: string; displayName: string } | null
  today: string
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const { person, today } = props
  const [endDate, setEndDate] = useState(today)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!person) return
    setEndDate(today)
    setError(null)
  }, [person, today])

  const save = async () => {
    if (!person) return
    setSaving(true)
    setError(null)
    const result = await sendJson(`${WAGES_API}/staff/${encodeURIComponent(person.id)}`, "PATCH", { action: "stop", endDate })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    props.onOpenChange(false)
    props.onSaved()
  }

  return (
    <Dialog open={person !== null} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Stop paying {person?.displayName}</DialogTitle>
          <DialogDescription>Their pay ends on their last day. Months before that keep their wages. You can start them again later.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="stop-date">Last day they worked</Label>
          <Input id="stop-date" type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
        </div>
        {error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => props.onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button className="bg-violet-600 hover:bg-violet-700" onClick={save} disabled={saving || !endDate}>
            {saving ? "Saving..." : "Stop"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
