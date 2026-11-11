"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { STAFF_TIME_KINDS, TIME_KIND_LABELS, type StaffTimeKind } from "@/lib/accountancy/wages"
import type { WageEntryView } from "@/lib/accountancy/wages-views"
import { FIELD_CLASS, WAGES_API, sendJson } from "./wages-format"

const KIND_HELP: Record<StaffTimeKind, string> = {
  WORKED: "Work outside their classes, e.g. front desk, cleaning or training. Classes are counted from your timetable.",
  HOLIDAY: "Paid holiday. Add the hours they would have worked that day.",
  SICK: "Recorded so you can see it. Sick pay isn't added automatically.",
  UNPAID_LEAVE: "Time off without pay. For a salary, it's taken off at their hourly rate if one is set.",
}

export type TimeEntryDialogPerson = { id: string; name: string }

export function TimeEntryDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  people: TimeEntryDialogPerson[]
  defaultDate: string
  /** Set when changing an entry already added. */
  entry: WageEntryView | null
  onSaved: () => void
}) {
  const { open, people, defaultDate, entry } = props
  const [profileId, setProfileId] = useState("")
  const [kind, setKind] = useState<StaffTimeKind>("WORKED")
  const [date, setDate] = useState(defaultDate)
  const [hours, setHours] = useState("")
  const [days, setDays] = useState("1")
  const [skipWeekends, setSkipWeekends] = useState(false)
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Start fresh each time the dialog opens (keep the last person picked when adding several).
  useEffect(() => {
    if (!open) return
    if (entry) {
      setProfileId(entry.profileId)
      setKind(entry.kind)
      setDate(entry.date)
      setHours(entry.hours > 0 ? String(entry.hours) : "")
      setNote(entry.note ?? "")
    } else {
      setProfileId((current) => (people.some((person) => person.id === current) ? current : people[0]?.id ?? ""))
      setKind("WORKED")
      setDate(defaultDate)
      setHours("")
      setNote("")
    }
    setDays("1")
    setSkipWeekends(false)
    setError(null)
  }, [open, entry, people, defaultDate])

  const save = async () => {
    setSaving(true)
    setError(null)
    const body = { profileId, kind, date, hours, note, days, skipWeekends }
    const result = entry
      ? await sendJson(`${WAGES_API}/entries/${encodeURIComponent(entry.id)}`, "PATCH", body)
      : await sendJson(`${WAGES_API}/entries`, "POST", body)
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    props.onOpenChange(false)
    props.onSaved()
  }

  const manyDays = !entry && kind !== "WORKED"
  // An entry for someone no longer listed (stopped) still shows their name.
  const choices = entry && !people.some((person) => person.id === entry.profileId) ? [{ id: entry.profileId, name: entry.personName }, ...people] : people

  return (
    <Dialog open={open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{entry ? "Change this entry" : "Add hours, holiday or time off"}</DialogTitle>
          <DialogDescription>{KIND_HELP[kind]}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="entry-person">Person</Label>
            <select id="entry-person" className={FIELD_CLASS} value={profileId} onChange={(event) => setProfileId(event.target.value)}>
              {choices.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {STAFF_TIME_KINDS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={kind === value}
                onClick={() => setKind(value)}
                className={`rounded-md border px-2 py-2 text-sm ${kind === value ? "border-violet-500 bg-violet-50 font-medium text-violet-700" : "border-gray-200 text-gray-700"}`}
              >
                {TIME_KIND_LABELS[value]}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="entry-date">{manyDays ? "First day" : "Date"}</Label>
              <Input id="entry-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="entry-hours">{kind === "SICK" ? "Hours missed (optional)" : manyDays ? "Hours each day" : "Hours"}</Label>
              <Input
                id="entry-hours"
                inputMode="decimal"
                placeholder={kind === "SICK" ? "0" : "e.g. 3.5"}
                value={hours}
                onChange={(event) => setHours(event.target.value)}
              />
            </div>
          </div>

          {manyDays ? (
            <div className="grid grid-cols-2 items-end gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="entry-days">How many days</Label>
                <Input id="entry-days" type="number" inputMode="numeric" min={1} max={31} value={days} onChange={(event) => setDays(event.target.value)} />
              </div>
              <label className="flex h-10 items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" className="h-4 w-4 accent-violet-600" checked={skipWeekends} onChange={(event) => setSkipWeekends(event.target.checked)} />
                Skip weekends
              </label>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="entry-note">Note (optional)</Label>
            <Input id="entry-note" value={note} placeholder="e.g. Covered reception" onChange={(event) => setNote(event.target.value)} />
          </div>

          {error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => props.onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button className="bg-violet-600 hover:bg-violet-700" onClick={save} disabled={saving || !profileId}>
            {saving ? "Saving..." : entry ? "Save" : "Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
