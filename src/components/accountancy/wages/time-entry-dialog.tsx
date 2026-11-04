"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { TIME_KIND_LABELS, type StaffTimeKind } from "@/lib/accountancy/wages"
import { FIELD_CLASS, WAGES_API, sendJson } from "./wages-format"

const KINDS: StaffTimeKind[] = ["WORKED", "HOLIDAY", "SICK"]

export function TimeEntryDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  people: Array<{ id: string; name: string }>
  defaultDate: string
  onSaved: () => void
}) {
  const { open, people, defaultDate } = props
  const [profileId, setProfileId] = useState("")
  const [kind, setKind] = useState<StaffTimeKind>("WORKED")
  const [date, setDate] = useState(defaultDate)
  const [hours, setHours] = useState("")
  const [days, setDays] = useState("1")
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setProfileId((current) => (people.some((person) => person.id === current) ? current : people[0]?.id ?? ""))
    setDate(defaultDate)
    setHours("")
    setDays("1")
    setNote("")
    setError(null)
  }, [open, people, defaultDate])

  const save = async () => {
    setSaving(true)
    setError(null)
    const result = await sendJson(`${WAGES_API}/entries`, "POST", { profileId, kind, date, hours, days, note })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    props.onOpenChange(false)
    props.onSaved()
  }

  return (
    <Dialog open={open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add hours, holiday or a sick day</DialogTitle>
          <DialogDescription>Classes they teach are counted from your timetable, so only add other work here.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="entry-person">Person</Label>
            <select id="entry-person" className={FIELD_CLASS} value={profileId} onChange={(event) => setProfileId(event.target.value)}>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {KINDS.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setKind(value)}
                className={`rounded-md border px-2 py-2 text-sm ${kind === value ? "border-violet-500 bg-violet-50 font-medium text-violet-700" : "border-gray-200 text-gray-700"}`}
              >
                {TIME_KIND_LABELS[value]}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="entry-date">{kind === "WORKED" ? "Date" : "First day"}</Label>
              <Input id="entry-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="entry-hours">{kind === "SICK" ? "Hours missed (optional)" : "Hours a day"}</Label>
              <Input id="entry-hours" inputMode="decimal" placeholder={kind === "SICK" ? "0" : "e.g. 3.5"} value={hours} onChange={(event) => setHours(event.target.value)} />
            </div>
          </div>

          {kind !== "WORKED" ? (
            <div className="space-y-1.5">
              <Label htmlFor="entry-days">Days in a row</Label>
              <Input id="entry-days" type="number" min={1} max={31} value={days} onChange={(event) => setDays(event.target.value)} />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="entry-note">Note (optional)</Label>
            <Input id="entry-note" value={note} onChange={(event) => setNote(event.target.value)} />
          </div>

          {kind === "SICK" ? <p className="text-xs text-gray-500">Sick pay isn&apos;t added automatically. The day is recorded so you can see it.</p> : null}
          {error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => props.onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button className="bg-violet-600 hover:bg-violet-700" onClick={save} disabled={saving || !profileId}>
            {saving ? "Saving..." : "Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
